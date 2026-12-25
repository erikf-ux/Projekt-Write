/**
 * One open document in the writing surface (section 12).
 *
 * * `.md`: rich text with the Markdown schema, and a source view (`Ctrl+/`)
 *   in the minimal schema. If the round-trip probe finds something the rich
 *   view cannot hold, the document opens in the source view and the reason
 *   is shown (section 10).
 * * `.txt`: the minimal schema only.
 * * `.pwrite`: rich text only.
 *
 * How a format is read and written comes from the document format
 * registry (`formats.ts`), the extensions of the editors from the editor
 * features (`features.ts`), ADR 0027.
 *
 * A session lives as long as its tab, so the undo history does too; both
 * views keep their own history, and switching the view is one undo step.
 * Saving asks the session for the text. In the rich view the loss check
 * runs first, block by block, for changed blocks only (ADR 0014).
 */
import { Editor, type JSONContent } from '@tiptap/core';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import type { DocumentFormat } from '@/types/generated/DocumentFormat';
import { parseMarkdown, serializeMarkdown } from './markdown/adapter';
import { excerpt, findLosses, type Loss } from './markdown/losses';
import type { ConversionSource } from './convert';
import { firstDifference, markdownSchema, type ProbeIssue } from './markdown/probe';
import { plainClipboardText, plainDocument, plainPastedLines, plainText } from './plain/schema';
import { isDocumentFile } from '@/modules/documents/importFiles';
import { mediaReference } from '@/modules/media/mediaUrl';
import { handleRichPaste, isPictureOnly } from './paste';
import * as find from './find/documentSearch';
import { linkOf } from './schema/linkEditing';
import { PDF_REFERENCE } from './schema/pdfReference';
import { editorExtensions, type EditorSchema } from './features';
import { formatAdapter, type DocumentFormatAdapter, type OpenedText } from './formats';
import { selectedRanges, selectedText } from './selection';
import { plainStatistics, richStatistics, selectionStatistics, type TextStatistics } from './statistics';
import { useStatistics } from './statisticsStore';
import { MarkdownTables, noteTableCursor } from './tables';
import { wordLists } from './wordHtml';

/** Search options of the find bar (`find/findStore.ts`). */
export interface SearchRequest {
  term: string;
  replacement: string;
  caseSensitive: boolean;
  wholeWord: boolean;
  regex: boolean;
}

export interface SearchResults {
  count: number;
  /** 0-based index of the current result, or null. */
  current: number | null;
}

/** Statistics follow the text after this pause (counting is per block). */
const STATISTICS_DELAY_MS = 150;

export type EditorView = 'rich' | 'source';

/** What saving would write, or why it must ask first. */
export type SaveRequest = { kind: 'text'; text: string } | { kind: 'blocked'; losses: Loss[] };

/**
 * What every writing surface of a tab offers the rest of the app: saving,
 * drafts, the find bar, the session file and the focus. Rich and plain text
 * are an `EditorSession` (Tiptap), code files a code session (CodeMirror,
 * `code/codeSession.ts`, ADR 0044).
 */
export interface TextSession {
  readonly kind: 'editor' | 'code';
  readonly id: string;
  /** The element the panel of the tab shows. */
  readonly root: HTMLDivElement;
  /** The text as it would be saved. */
  text(): string;
  saveRequest(): SaveRequest;
  acceptLosses(losses: readonly Loss[]): void;
  selection(): { anchor: number; head: number };
  restoreSelection(anchor: number, head: number): void;
  /** The selected text ('' if nothing is selected). */
  selectedText(): string;
  /**
   * The document as readable text (what the AI assistant sends along,
   * ADR 0045): the file text of Markdown, plain text and code, `.pwrite` as
   * Markdown, so that lists, tables and code can be told from sentences.
   */
  readableText(): string;
  /** Puts `text` in place of the selection, as pasting it would. */
  insertText(text: string): void;
  search(request: SearchRequest): void;
  clearSearch(): void;
  searchResults(): SearchResults;
  findNext(): void;
  findPrevious(): void;
  replaceCurrent(): void;
  replaceAll(): void;
  /** Take back the last change, or do it again (menu, palette). */
  undo(): void;
  redo(): void;
  /** Calls `listener` after each change of text, selection or results; returns the unsubscribe. */
  subscribe(listener: () => void): () => void;
  isEditable(): boolean;
  setEditable(editable: boolean): void;
  focus(): void;
  setLabel(label: string): void;
  destroy(): void;
}

export interface SessionOptions {
  id: string;
  format: DocumentFormat;
  text: string;
  /** Accessible name of the writing surface. */
  label: string;
  editable: boolean;
  /** The document changed (not on a view switch that keeps the text). */
  onChange: () => void;
  /** The writing surface lost the focus. */
  onBlur: () => void;
  /** Ctrl+click on a link: web links open in the system browser, internal ones in the app. */
  onOpenLink?: (href: string) => void;
  /** `[[` was typed in rich text: ask which document to link (ADR 0015). */
  onInternalLinkRequest?: () => void;
  /**
   * Files other than text documents were pasted or dropped into rich text:
   * they are imported into the library and inserted (ADR 0019, decision 10).
   * `position` is where they were dropped, null for the cursor.
   */
  onMediaFiles?: (files: File[], position: number | null) => void;
}

/**
 * A medium to insert: an image, or a reference to a medium with its text
 * (a PDF with its page and the pages it shows, or an attachment).
 */
export type InsertedMedium =
  | { kind: 'image'; id: string; alt: string }
  | {
      kind: 'link';
      id: string;
      text: string;
      page: number | null;
      /** Pages shown in the document (`all`, `1-3,5`), ADR 0031. */
      pages?: string | null;
      width?: string | null;
    };

/** The node of an inserted reference. */
function referenceNode(item: Extract<InsertedMedium, { kind: 'link' }>, text: string): JSONContent {
  const pages = item.pages ?? null;
  return {
    type: PDF_REFERENCE,
    attrs: {
      href: mediaReference(item.id, item.page),
      text,
      pages,
      width: pages === null ? null : (item.width ?? null),
    },
  };
}

export interface ViewSwitch {
  ok: boolean;
  /** Why the rich view is not possible (empty if `ok`). */
  issues: ProbeIssue[];
  /** What Markdown would lose and nobody has agreed to yet: the rich view stays. */
  losses?: Loss[];
}

const SURFACE_CLASS = 'pw-surface';

export class EditorSession implements TextSession {
  readonly kind = 'editor';
  readonly id: string;
  readonly format: DocumentFormat;
  /** How the format is read and written (the document format registry). */
  private readonly adapter: DocumentFormatAdapter;
  /** Holds both views; the panel of the tab shows it. */
  readonly root: HTMLDivElement;
  view: EditorView;
  /** Why the document opened in the source view instead of rich text. */
  readonly openIssues: ProbeIssue[];
  private readonly options: SessionOptions;
  /**
   * The text of a `.pwrite` document the editor cannot show. The surface is
   * empty and takes no input, and saving would write this text back.
   */
  readonly unreadable: string | null;
  private rich: Editor | null = null;
  private plain: Editor | null = null;
  private frontMatter = '';
  /** Loss kinds the user saved anyway ("Trotzdem speichern"). */
  private readonly accepted = new Set<Loss['kind']>();
  /** Loss check of top-level blocks; blocks keep their identity until changed. */
  private readonly checked = new WeakMap<ProseMirrorNode, Loss[]>();
  private silent = false;
  /** Counts of blocks and lines; nodes keep their identity until they change. */
  private readonly counted = new WeakMap<ProseMirrorNode, TextStatistics>();
  private statisticsTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(options: SessionOptions) {
    this.options = { ...options };
    this.id = options.id;
    this.format = options.format;
    this.root = document.createElement('div');
    this.root.className = 'pw-session h-full';
    this.adapter = formatAdapter(options.format);
    const opened: OpenedText = this.adapter.open(options.text);
    this.openIssues = opened.issues;
    this.unreadable = opened.view === 'rich' && opened.issues.length > 0 ? options.text : null;
    if (this.unreadable !== null) {
      this.options.editable = false;
    }
    if (opened.view === 'rich') {
      this.frontMatter = opened.frontMatter;
      this.view = 'rich';
      this.rich = this.createRich(opened.content);
    } else {
      this.view = 'source';
      this.plain = this.createPlain(opened.text);
    }
    // Counted after the text is shown: a long document opens sooner
    // (section 6: 50,000 words in ≤ 500 ms).
    this.scheduleStatistics();
  }

  /** Writes the statistics of the current view and selection to the store. */
  updateStatistics(): void {
    if (this.statisticsTimer !== null) {
      clearTimeout(this.statisticsTimer);
      this.statisticsTimer = null;
    }
    const editor = this.editor;
    const plain = editor === this.plain;
    const { doc, selection } = editor.state;
    const document = plain ? plainStatistics(doc, this.counted) : richStatistics(doc, this.counted);
    const selected = selection.empty ? null : selectionStatistics(doc, selectedRanges(selection), plain);
    useStatistics.getState().set(this.id, { document, selection: selected });
  }

  private scheduleStatistics(): void {
    if (this.statisticsTimer !== null) {
      clearTimeout(this.statisticsTimer);
    }
    this.statisticsTimer = setTimeout(() => {
      this.statisticsTimer = null;
      this.updateStatistics();
    }, STATISTICS_DELAY_MS);
  }

  /** Rich text with a source view (Markdown). */
  get isMarkdown(): boolean {
    return this.adapter.sourceView;
  }

  /** The editor of the current view. */
  get editor(): Editor {
    const editor = this.view === 'rich' ? this.rich : this.plain;
    if (!editor) {
      throw new Error('editor session without editor');
    }
    return editor;
  }

  /** The selection of the current view (stage 1 keeps it across a restart). */
  selection(): { anchor: number; head: number } {
    const { anchor, head } = this.editor.state.selection;
    return { anchor, head };
  }

  selectedText(): string {
    return selectedText(this.editor.state);
  }

  /** Follows the editor of the current view (the find bar subscribes again after a view switch). */
  subscribe(listener: () => void): () => void {
    const editor = this.editor;
    editor.on('transaction', listener);
    return () => {
      editor.off('transaction', listener);
    };
  }

  /** Puts the selection back where it was; positions beyond the end go to the end. */
  restoreSelection(anchor: number, head: number): void {
    const editor = this.editor;
    const end = editor.state.doc.content.size;
    const clamp = (position: number) => Math.max(1, Math.min(position, Math.max(1, end - 1)));
    editor
      .chain()
      .setTextSelection({ from: clamp(anchor), to: clamp(head) })
      .scrollIntoView()
      .run();
  }

  readableText(): string {
    if (this.format === 'pwrite') {
      return serializeMarkdown({ frontMatter: '', body: this.editor.getJSON() });
    }
    return this.text();
  }

  /**
   * Pastes `text` at the selection through the paste handling of the view,
   * as `Ctrl+V` would: Markdown becomes formatting in rich text.
   */
  insertText(text: string): void {
    const editor = this.editor;
    if (!editor.isEditable) {
      return;
    }
    const view = editor.view;
    view.focus();
    const plain = text.replace(/\r\n?/g, '\n');
    if (typeof DataTransfer === 'function' && typeof ClipboardEvent === 'function') {
      const data = new DataTransfer();
      data.setData('text/plain', plain);
      const event = new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true });
      if (event.clipboardData) {
        view.dom.dispatchEvent(event);
        return;
      }
    }
    view.pasteText(plain);
  }

  /** The text of the current view, as it would be saved (`.pwrite`: the content as JSON). */
  text(): string {
    if (this.unreadable !== null) {
      return this.unreadable;
    }
    if (this.view === 'rich' && this.rich) {
      return this.adapter.serialize(this.rich.getJSON(), this.frontMatter);
    }
    return this.plain ? plainText(this.plain.state.doc) : '';
  }

  /**
   * Inserts a link to a document with its title as text, in place of the
   * `[[` before the cursor (rich text only).
   */
  insertInternalLink(id: string, title: string): void {
    const editor = this.rich;
    if (!editor || (this.isMarkdown && this.view !== 'rich')) {
      return;
    }
    const { from } = editor.state.selection;
    const start = from >= 2 && editor.state.doc.textBetween(from - 2, from) === '[[' ? from - 2 : from;
    editor
      .chain()
      .focus()
      .deleteRange({ from: start, to: from })
      .insertContent({
        type: 'text',
        text: title,
        marks: [{ type: 'link', attrs: { href: `pwrite://${id}` } }],
      })
      .unsetMark('link')
      .run();
  }

  /**
   * Inserts media at the cursor or at `position`: images as image nodes,
   * PDF references and attachments as reference cards (ADR 0031). A single
   * reference over selected text takes that text. False if rich text is not
   * shown or not editable. The position comes from before an import and is
   * kept inside the text.
   */
  insertMedia(items: readonly InsertedMedium[], position: number | null = null): boolean {
    const editor = this.rich;
    if (!editor || !editor.isEditable || (this.isMarkdown && this.view !== 'rich') || items.length === 0) {
      return false;
    }
    const [only] = items;
    const { selection } = editor.state;
    if (items.length === 1 && only?.kind === 'link' && position === null && !selection.empty) {
      const selected = editor.state.doc.textBetween(selection.from, selection.to, ' ').trim();
      return editor
        .chain()
        .focus()
        .insertContent(referenceNode(only, selected === '' ? only.text : selected))
        .run();
    }
    const content: JSONContent[] = [];
    items.forEach((item, index) => {
      if (index > 0) {
        content.push({ type: 'text', text: ' ' });
      }
      content.push(
        item.kind === 'image'
          ? // New images float left, text beside them (ADR 0034).
            {
              type: 'image',
              attrs: { src: mediaReference(item.id), alt: item.alt, title: null, align: 'left' },
            }
          : referenceNode(item, item.text),
      );
    });
    const chain = editor.chain().focus();
    const at = position === null ? null : Math.max(0, Math.min(position, editor.state.doc.content.size));
    (at === null ? chain.insertContent(content) : chain.insertContentAt(at, content)).unsetMark('link').run();
    return true;
  }

  /** What a conversion starts from: the rich text if it is shown, else the text. */
  conversionSource(): ConversionSource {
    if (this.rich && this.view === 'rich' && this.unreadable === null) {
      return { kind: 'rich', content: this.rich.getJSON(), frontMatter: this.frontMatter };
    }
    return { kind: 'text', text: this.text() };
  }

  /** The text to save, or the losses the user has not accepted yet. */
  saveRequest(): SaveRequest {
    if (this.isMarkdown && this.view === 'rich' && this.rich) {
      const losses = this.losses().filter((loss) => !this.accepted.has(loss.kind));
      if (losses.length > 0) {
        return { kind: 'blocked', losses };
      }
    }
    return { kind: 'text', text: this.text() };
  }

  /** "Trotzdem speichern": these kinds no longer stop saving in this tab. */
  acceptLosses(losses: readonly Loss[]): void {
    for (const loss of losses) {
      this.accepted.add(loss.kind);
    }
  }

  /** Everything Markdown would lose, block by block (section 10). */
  losses(): Loss[] {
    const losses: Loss[] = [];
    if (!this.rich || !this.isMarkdown) {
      return losses;
    }
    this.rich.state.doc.forEach((block, _offset, index) => {
      let found = this.checked.get(block);
      if (!found) {
        found = checkBlock(block.toJSON() as JSONContent);
        this.checked.set(block, found);
      }
      losses.push(...found.map((loss) => ({ ...loss, block: index })));
    });
    return losses;
  }

  /**
   * Switches between rich text and source view (Markdown only). The text
   * goes over unchanged; to rich text only if the probe finds nothing, to
   * the source only if saving would not have to ask: the source is the
   * Markdown text, so what that cannot hold would be gone without a word.
   */
  toggleView(): ViewSwitch {
    if (!this.isMarkdown) {
      return { ok: false, issues: [] };
    }
    if (this.view === 'rich') {
      const request = this.saveRequest();
      if (request.kind === 'blocked') {
        return { ok: false, issues: [], losses: request.losses };
      }
      const { text } = request;
      if (this.plain) {
        this.replace(this.plain, plainDocument(text));
      } else {
        this.plain = this.createPlain(text);
      }
      this.show('source');
      return { ok: true, issues: [] };
    }
    const opened = this.adapter.open(this.text());
    if (opened.view !== 'rich') {
      return { ok: false, issues: opened.issues };
    }
    this.frontMatter = opened.frontMatter;
    if (this.rich) {
      this.replace(this.rich, opened.content);
      this.trust(this.rich);
    } else {
      this.rich = this.createRich(opened.content);
    }
    this.show('rich');
    return { ok: true, issues: [] };
  }

  /** Runs a search in the current view (highlights all results). */
  search(request: SearchRequest): void {
    find.search(this.editor, request);
  }

  clearSearch(): void {
    for (const editor of [this.rich, this.plain]) {
      editor?.commands.clearSearch();
    }
  }

  searchResults(): SearchResults {
    const storage = this.editor.storage.findAndReplace;
    return { count: storage.results.length, current: storage.currentIndex };
  }

  findNext(): void {
    find.findNext(this.editor);
  }

  /** Selects the first result and scrolls it into view (global search, Phase 9). */
  revealFirstResult(): void {
    find.selectFirst(this.editor);
  }

  findPrevious(): void {
    find.findPrevious(this.editor);
  }

  replaceCurrent(): void {
    find.replaceCurrent(this.editor);
  }

  replaceAll(): void {
    find.replaceAll(this.editor);
  }

  undo(): void {
    this.editor.chain().focus().undo().run();
  }

  redo(): void {
    this.editor.chain().focus().redo().run();
  }

  isEditable(): boolean {
    return this.options.editable;
  }

  setEditable(value: boolean): void {
    const editable = value && this.unreadable === null;
    this.options.editable = editable;
    this.rich?.setEditable(editable, false);
    this.plain?.setEditable(editable, false);
  }

  focus(): void {
    this.editor.commands.focus();
  }

  /** The accessible name follows the title of the document. */
  setLabel(label: string): void {
    this.options.label = label;
    for (const editor of [this.rich, this.plain]) {
      editor?.view.dom.setAttribute('aria-label', label);
    }
  }

  destroy(): void {
    if (this.statisticsTimer !== null) {
      clearTimeout(this.statisticsTimer);
    }
    useStatistics.getState().remove(this.id);
    this.rich?.destroy();
    this.plain?.destroy();
    this.root.remove();
  }

  private show(view: EditorView): void {
    this.view = view;
    for (const editor of [this.rich, this.plain]) {
      const host = editor?.view.dom.parentElement;
      if (host) {
        host.hidden = editor !== this.editor;
      }
    }
    this.updateStatistics();
  }

  /** New content as one undo step, without counting as a change. */
  private replace(editor: Editor, content: JSONContent): void {
    this.silent = true;
    try {
      editor.commands.setContent(content, { emitUpdate: true });
    } finally {
      this.silent = false;
    }
  }

  private host(): HTMLDivElement {
    const host = document.createElement('div');
    host.className = 'h-full';
    this.root.append(host);
    return host;
  }

  /** A rich editor for content the probe has checked: its blocks need no check. */
  private createRich(content: JSONContent): Editor {
    const editor = this.createEditor(this.extensions('markdown', false), content, 'pw-rich');
    this.trust(editor);
    return editor;
  }

  /**
   * The editor features of a schema (find, language check and the rest);
   * external files have no library id.
   */
  private extensions(schema: EditorSchema, source: boolean) {
    const documentId = this.options.id.startsWith('ext:') ? null : this.options.id;
    const extensions = editorExtensions(schema, { documentId, source });
    // `.pwrite` has the same schema, but holds every table.
    return schema === 'markdown' && this.isMarkdown ? [...extensions, MarkdownTables] : extensions;
  }

  private trust(editor: Editor): void {
    editor.state.doc.forEach((block) => {
      this.checked.set(block, []);
    });
  }

  private createPlain(text: string): Editor {
    return this.createEditor(
      // The Markdown source view is syntax, not text: no language check.
      this.extensions('plain', this.isMarkdown),
      plainDocument(text),
      this.isMarkdown ? 'pw-source' : 'pw-plain',
    );
  }

  private createEditor(
    extensions: Editor['options']['extensions'],
    content: JSONContent,
    variant: string,
  ): Editor {
    const isPlain = variant !== 'pw-rich';
    return new Editor({
      element: this.host(),
      extensions,
      content,
      editable: this.options.editable,
      injectCSS: false,
      enableInputRules: !isPlain,
      enablePasteRules: !isPlain,
      editorProps: {
        attributes: {
          'data-testid': 'editor',
          'data-view': variant.slice(3),
          role: 'textbox',
          'aria-multiline': 'true',
          'aria-label': this.options.label,
          spellcheck: 'false',
          class: `${SURFACE_CLASS} ${variant}`,
        },
        ...(isPlain
          ? {
              clipboardTextSerializer: plainClipboardText,
              clipboardTextParser: (text, _context, _plain, view) =>
                plainPastedLines(text, view.state.schema),
              // Pasted HTML becomes its text: the minimal schema has no formatting.
              handlePaste: (view, event) => {
                const text = event.clipboardData?.getData('text/plain');
                if (text === undefined) {
                  return false;
                }
                view.pasteText(text.replace(/\r\n?/g, '\n'));
                return true;
              },
            }
          : {
              // The second `[` of `[[` is typed, then the picker asks for the document.
              handleTextInput: (view, from, _to, text) => {
                const { $from } = view.state.selection;
                const inCode =
                  $from.parent.type.spec.code === true ||
                  $from.marks().some((mark) => mark.type.name === 'code');
                if (
                  text === '[' &&
                  from > 0 &&
                  !inCode &&
                  view.state.doc.textBetween(from - 1, from) === '['
                ) {
                  setTimeout(() => {
                    this.options.onInternalLinkRequest?.();
                  }, 0);
                }
                return false;
              },
              // Ctrl+click opens a link; a plain click only places the cursor.
              handleClick: (view, position, event) => {
                if (!(event.ctrlKey || event.metaKey)) {
                  return false;
                }
                const href = linkAt(view.state.doc, position);
                if (href === null) {
                  return false;
                }
                this.options.onOpenLink?.(href);
                return true;
              },
              // The webview never follows a link in the text itself.
              handleDOMEvents: {
                click: (_view, event) => {
                  if (event.target instanceof Element && event.target.closest('a') !== null) {
                    event.preventDefault();
                  }
                  return false;
                },
                auxclick: (_view, event) => {
                  if (event.target instanceof Element && event.target.closest('a') !== null) {
                    event.preventDefault();
                  }
                  return false;
                },
              },
              transformPastedHTML: wordLists,
              handlePaste: (view, event) => {
                const files = mediaFiles(event.clipboardData);
                if (
                  files.length > 0 &&
                  this.options.onMediaFiles &&
                  isPictureOnly(event.clipboardData?.getData('text/html') ?? '')
                ) {
                  this.options.onMediaFiles(files, null);
                  return true;
                }
                return handleRichPaste(view, event, (content) => {
                  this.rich?.commands.insertContent(content);
                });
              },
              // Dropped media files land where they were dropped; text
              // documents are left to the window (document import).
              handleDrop: (view, event, _slice, moved) => {
                const files = moved ? [] : mediaFiles(event.dataTransfer);
                if (files.length === 0 || !this.options.onMediaFiles || !view.editable) {
                  return false;
                }
                const position = view.posAtCoords({ left: event.clientX, top: event.clientY })?.pos ?? null;
                this.options.onMediaFiles(files, position);
                return true;
              },
            }),
      },
      onUpdate: () => {
        if (!this.silent) {
          this.options.onChange();
        }
      },
      onTransaction: ({ editor, transaction }) => {
        if (transaction.docChanged || transaction.selectionSet) {
          this.scheduleStatistics();
          noteTableCursor(editor);
          find.followSelection(editor);
        }
      },
      onBlur: () => {
        this.options.onBlur();
      },
    });
  }
}

/** Files of a paste or drop that are no text documents. */
function mediaFiles(data: DataTransfer | null): File[] {
  // Not every clipboard (or test double) carries a file list.
  const files: FileList | undefined = data?.files;
  return files ? [...files].filter((file) => !isDocumentFile(file.name)) : [];
}

/** The address of the link (or linked picture) at a position, if there is one. */
export function linkAt(document: ProseMirrorNode, position: number): string | null {
  for (const at of [position, position - 1]) {
    if (at < 0 || at >= document.content.size) {
      continue;
    }
    const href = linkOf(document.nodeAt(at));
    if (href !== null) {
      return href;
    }
  }
  return null;
}

/**
 * Losses of one top-level block. The round trip decides; the named rules
 * of `findLosses` only explain a block that comes back different.
 */
export function checkBlock(block: JSONContent): Loss[] {
  const document: JSONContent = { type: 'doc', content: [block] };
  const again = markdownSchema()
    .nodeFromJSON(parseMarkdown(serializeMarkdown({ frontMatter: '', body: document })).body)
    .toJSON() as JSONContent;
  if (firstDifference(document, again) === null) {
    return [];
  }
  const named = findLosses(document);
  return named.length > 0 ? named : [{ kind: 'changed', block: 0, excerpt: excerpt(block) }];
}

/** The writing surfaces of the open tabs: editor sessions and code sessions. */
const sessions = new Map<string, TextSession>();
const sessionListeners = new Set<() => void>();

function register(id: string, session: TextSession): void {
  sessions.set(id, session);
  for (const listener of sessionListeners) {
    listener();
  }
}

/**
 * Calls `listener` when a tab gets a writing surface: when it is first
 * shown, and again after "Neu laden", a restored version or a conversion.
 */
export function onSessionOpened(listener: () => void): () => void {
  sessionListeners.add(listener);
  return () => {
    sessionListeners.delete(listener);
  };
}

/** The Tiptap session of a tab; `undefined` for code files and tabs without one. */
export function getSession(id: string): EditorSession | undefined {
  const session = sessions.get(id);
  return session instanceof EditorSession ? session : undefined;
}

/** The writing surface of a tab, whatever its editor. */
export function getTextSession(id: string): TextSession | undefined {
  return sessions.get(id);
}

/** The session of an open document, created on first use. */
export function openSession(options: SessionOptions): EditorSession {
  const existing = sessions.get(options.id);
  if (existing instanceof EditorSession) {
    return existing;
  }
  existing?.destroy();
  const session = new EditorSession(options);
  register(options.id, session);
  return session;
}

/** A tab whose writing surface was asked for the focus before it existed. */
let focusRequest: string | null = null;

/**
 * Puts the focus into the writing surface of a tab. A surface that is
 * not there yet (CodeMirror is loading, a conversion replaces it) takes the
 * focus when it is ready.
 */
export function focusTextSession(id: string): void {
  const session = sessions.get(id);
  focusRequest = session ? null : id;
  session?.focus();
}

/** Whether the focus was asked for while the surface of `id` was loading (asked once). */
export function takeFocusRequest(id: string): boolean {
  if (focusRequest !== id) {
    return false;
  }
  focusRequest = null;
  return true;
}

/** Registers the writing surface of a code file (`code/codeSession.ts`). */
export function addTextSession(session: TextSession): void {
  const existing = sessions.get(session.id);
  if (existing && existing !== session) {
    existing.destroy();
  }
  register(session.id, session);
}

interface KeptPlace {
  anchor: number;
  head: number;
  view: EditorView;
}

const keptPlaces = new Map<string, KeptPlace>();

/** Closes a session whose text is loaded again; the new one starts at the same place. */
export function closeForReload(id: string): void {
  const session = sessions.get(id);
  if (session instanceof EditorSession) {
    keptPlaces.set(id, { ...session.selection(), view: session.view });
  }
  closeSession(id);
}

/** Where the cursor of the last session of `id` was, if its text is loaded again (asked once). */
export function takeKeptPlace(id: string): KeptPlace | undefined {
  const place = keptPlaces.get(id);
  keptPlaces.delete(id);
  return place;
}

export function closeSession(id: string): void {
  sessions.get(id)?.destroy();
  sessions.delete(id);
}

export function closeAllSessions(): void {
  for (const id of [...sessions.keys()]) {
    closeSession(id);
  }
}

export function setSessionsEditable(editable: boolean): void {
  for (const session of sessions.values()) {
    session.setEditable(editable);
  }
}
