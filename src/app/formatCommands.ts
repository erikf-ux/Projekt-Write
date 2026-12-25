/**
 * Editing and formatting commands of Phase 4 (section 12, ADR 0012): the
 * Edit and Format menus, the command palette and the shortcuts all run
 * them. Formatting works in the rich text of Markdown documents; in the
 * source view and in plain text it is not offered.
 */
import type { Editor } from '@tiptap/core';
import type { CommandDefinition, CommandId } from '@/modules/commands/types';
import { activeDocument, useWorkspace } from '@/modules/documents/workspaceStore';
import { selectedImage, useImageDialog } from '@/modules/editor/ImageDialog';
import { useLinkDialog } from '@/modules/editor/LinkDialog';
import { useMediaPicker } from '@/modules/editor/MediaPicker';
import { selectedPdfReference, usePdfReferenceDialog } from '@/modules/editor/PdfReferenceDialog';
import { getSession, getTextSession, type TextSession } from '@/modules/editor/session';
import { changeTable, isInTable, toggleHeaderRow } from '@/modules/editor/tables';
import { imageAlignAt, setImageAlign, type ImageAlign } from '@/modules/editor/schema/image';
import { selectedLink } from '@/modules/editor/schema/linkEditing';
import { useLibrary } from '@/modules/library/libraryStore';

const libraryOpen = () => useLibrary.getState().status?.state === 'open';

/** The editor of the active tab, if its text can be changed. */
function activeEditor(): Editor | null {
  const id = useWorkspace.getState().active;
  const editor = id ? getSession(id)?.editor : null;
  // A document of a newer version of the app is read-only, for commands too.
  return editor?.isEditable === true && libraryOpen() ? editor : null;
}

/** The writing surface of the active tab, code too, if its text can be changed. */
function editableText(): TextSession | null {
  const id = useWorkspace.getState().active;
  const session = id ? getTextSession(id) : undefined;
  return session?.isEditable() === true && libraryOpen() ? session : null;
}

/** The rich editor of the active tab, if it can be edited. */
function richEditor(): Editor | null {
  const document = activeDocument(useWorkspace.getState());
  if (document?.loaded !== true || document.view !== 'rich') {
    return null;
  }
  return activeEditor();
}

function format(
  id: CommandId,
  titleKey: CommandDefinition['titleKey'],
  apply: (editor: Editor) => void,
): CommandDefinition {
  return {
    id,
    category: 'edit',
    titleKey,
    isAvailable: () => richEditor() !== null,
    run: () => {
      const editor = richEditor();
      if (editor) {
        apply(editor);
      }
    },
  };
}

/** A command on the table at the cursor; offered only while there is one. */
function table(
  id: CommandId,
  titleKey: CommandDefinition['titleKey'],
  apply: (editor: Editor) => void,
  offered: () => boolean = () => true,
): CommandDefinition {
  const here = () => {
    const editor = richEditor();
    return editor !== null && isInTable(editor.state) && offered() ? editor : null;
  };
  return {
    id,
    category: 'table',
    titleKey,
    isAvailable: () => here() !== null,
    run: () => {
      const editor = here();
      if (editor) {
        apply(editor);
      }
    },
  };
}

/** In a Markdown document the first row always is the header row (`tables.ts`). */
function headerRowIsFree(): boolean {
  const id = useWorkspace.getState().active;
  return id !== null && getSession(id)?.isMarkdown === false;
}

/** The selected image of the active tab and its editor, if it can be edited. */
function selectedImageHere(): { editor: Editor; position: number } | null {
  const tab = useWorkspace.getState().active;
  const editor = richEditor();
  const position = tab && editor ? selectedImage(tab) : null;
  return editor && position !== null ? { editor, position } : null;
}

/** Floats the selected image (`left`, `right`) or puts it into the line. */
function imageFlow(
  id: CommandId,
  titleKey: CommandDefinition['titleKey'],
  align: ImageAlign | null,
): CommandDefinition {
  return {
    id,
    category: 'edit',
    titleKey,
    contextMenu: 'object',
    isAvailable: () => {
      const image = selectedImageHere();
      return image !== null && imageAlignAt(image.editor.view, image.position) !== align;
    },
    run: () => {
      const image = selectedImageHere();
      if (image) {
        setImageAlign(image.editor.view, image.position, align);
        image.editor.view.focus();
      }
    },
  };
}

export function createFormatCommands(): CommandDefinition[] {
  return [
    {
      id: 'edit.undo',
      category: 'edit',
      titleKey: 'command.edit.undo',
      isAvailable: () => editableText() !== null,
      run: () => {
        editableText()?.undo();
      },
    },
    {
      id: 'edit.redo',
      category: 'edit',
      titleKey: 'command.edit.redo',
      isAvailable: () => editableText() !== null,
      run: () => {
        editableText()?.redo();
      },
    },
    format('format.bold', 'command.format.bold', (editor) => editor.chain().focus().toggleBold().run()),
    format('format.italic', 'command.format.italic', (editor) => editor.chain().focus().toggleItalic().run()),
    format('format.underline', 'command.format.underline', (editor) =>
      editor.chain().focus().toggleUnderline().run(),
    ),
    format('format.strike', 'command.format.strike', (editor) => editor.chain().focus().toggleStrike().run()),
    format('format.code', 'command.format.code', (editor) => editor.chain().focus().toggleCode().run()),
    format('format.paragraph', 'command.format.paragraph', (editor) =>
      editor.chain().focus().setParagraph().run(),
    ),
    format('format.heading1', 'command.format.heading1', (editor) =>
      editor.chain().focus().toggleHeading({ level: 1 }).run(),
    ),
    format('format.heading2', 'command.format.heading2', (editor) =>
      editor.chain().focus().toggleHeading({ level: 2 }).run(),
    ),
    format('format.heading3', 'command.format.heading3', (editor) =>
      editor.chain().focus().toggleHeading({ level: 3 }).run(),
    ),
    format('format.bulletList', 'command.format.bulletList', (editor) =>
      editor.chain().focus().toggleBulletList().run(),
    ),
    format('format.orderedList', 'command.format.orderedList', (editor) =>
      editor.chain().focus().toggleOrderedList().run(),
    ),
    format('format.taskList', 'command.format.taskList', (editor) =>
      editor.chain().focus().toggleTaskList().run(),
    ),
    format('format.blockquote', 'command.format.blockquote', (editor) =>
      editor.chain().focus().toggleBlockquote().run(),
    ),
    format('format.codeBlock', 'command.format.codeBlock', (editor) =>
      editor.chain().focus().toggleCodeBlock().run(),
    ),
    format('format.link', 'command.format.link', (editor) => {
      useLinkDialog.getState().open(selectedLink(editor.state));
    }),
    // Media of the library (Phase 8): the picker inserts at the cursor.
    format('format.image', 'command.format.image', () => {
      const tab = useWorkspace.getState().active;
      if (tab) {
        useMediaPicker.getState().open(tab, 'image');
      }
    }),
    format('format.pdfReference', 'command.format.pdfReference', () => {
      const tab = useWorkspace.getState().active;
      if (tab) {
        useMediaPicker.getState().open(tab, 'pdf');
      }
    }),
    {
      id: 'format.imageEdit',
      category: 'edit',
      titleKey: 'command.format.imageEdit',
      contextMenu: 'object',
      isAvailable: () => {
        const tab = useWorkspace.getState().active;
        return richEditor() !== null && tab !== null && selectedImage(tab) !== null;
      },
      run: () => {
        const tab = useWorkspace.getState().active;
        const position = tab && richEditor() ? selectedImage(tab) : null;
        if (tab && position !== null) {
          useImageDialog.getState().open(tab, position);
        }
      },
    },
    // Text flow around a selected image (Phase 16, ADR 0034).
    imageFlow('format.imageFloatLeft', 'command.format.imageFloatLeft', 'left'),
    imageFlow('format.imageFloatRight', 'command.format.imageFloatRight', 'right'),
    imageFlow('format.imageInline', 'command.format.imageInline', null),
    // PDF references (ADR 0031): text, page and the pages shown in the document.
    {
      id: 'format.pdfReferenceEdit',
      category: 'edit',
      titleKey: 'editor.pdf.commandEdit',
      contextMenu: 'object',
      isAvailable: () => {
        const tab = useWorkspace.getState().active;
        return richEditor() !== null && tab !== null && selectedPdfReference(tab) !== null;
      },
      run: () => {
        const tab = useWorkspace.getState().active;
        const position = tab && richEditor() ? selectedPdfReference(tab) : null;
        if (tab && position !== null) {
          usePdfReferenceDialog.getState().open(tab, position);
        }
      },
    },
    format('format.horizontalRule', 'command.format.horizontalRule', (editor) =>
      editor.chain().focus().setHorizontalRule().run(),
    ),
    format('format.table', 'command.format.table', (editor) =>
      editor.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run(),
    ),
    table('table.rowAbove', 'command.table.rowAbove', (editor) => {
      changeTable(editor, 'addRowBefore');
    }),
    table('table.rowBelow', 'command.table.rowBelow', (editor) => {
      changeTable(editor, 'addRowAfter');
    }),
    table('table.columnLeft', 'command.table.columnLeft', (editor) => {
      changeTable(editor, 'addColumnBefore');
    }),
    table('table.columnRight', 'command.table.columnRight', (editor) => {
      changeTable(editor, 'addColumnAfter');
    }),
    table('table.rowDelete', 'command.table.rowDelete', (editor) => {
      changeTable(editor, 'deleteRow');
    }),
    table('table.columnDelete', 'command.table.columnDelete', (editor) => {
      changeTable(editor, 'deleteColumn');
    }),
    table('table.headerRow', 'command.table.headerRow', toggleHeaderRow, headerRowIsFree),
    table('table.delete', 'command.table.delete', (editor) => {
      editor.chain().focus().deleteTable().run();
    }),
  ];
}
