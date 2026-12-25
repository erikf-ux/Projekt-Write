/**
 * Setting, changing and removing a link (section 12), for the link dialog,
 * the context menu and an address pasted over selected text.
 *
 * A link in the text is a mark. A picture has its link itself (`href`,
 * section 10: "Bild in einem Link … Eigene Regel"), so the picture that is
 * selected or beside the cursor is handled here as well.
 *
 * Afterwards the cursor stands where it was, or behind the text that was
 * selected: whoever writes on does not overwrite the link.
 */
import type { Mark, Node as ProseMirrorNode } from '@tiptap/pm/model';
import { NodeSelection, Plugin, Selection, type EditorState, type Transaction } from '@tiptap/pm/state';
import { selectedRanges } from '../selection';
import { isWebAddress, webAddressHref } from './typingRules';

/** The address of what a person writes: `www.…` and e-mail addresses are completed. */
export function linkAddress(text: string): string {
  const value = text.trim();
  return isWebAddress(value) ? webAddressHref(value) : value;
}

function linkMark(node: ProseMirrorNode | null | undefined): Mark | undefined {
  return node?.marks.find((mark) => mark.type.name === 'link');
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null;
}

/** The address of a node: of its link mark, or that of a linked picture. */
export function linkOf(node: ProseMirrorNode | null | undefined): string | null {
  return (
    text(linkMark(node)?.attrs['href']) ?? (node?.type.name === 'image' ? text(node.attrs['href']) : null)
  );
}

interface FoundLink {
  from: number;
  to: number;
  href: string;
  /** The mark of a link in the text; a picture has none. */
  mark: Mark | null;
}

/** The link at the cursor (on either side), of the selected picture, or around the selection. */
function linkHere(state: EditorState): FoundLink | null {
  const { $from, from, to } = state.selection;
  const { parent, parentOffset } = $from;
  for (const near of [parent.childAfter(parentOffset), parent.childBefore(parentOffset)]) {
    const href = linkOf(near.node);
    const mark = linkMark(near.node);
    if (near.node === null || href === null) {
      continue;
    }
    let start = near.index;
    let end = near.index + 1;
    // A link can be several nodes, one for each formatting.
    while (mark && start > 0 && mark.isInSet(parent.child(start - 1).marks)) {
      start -= 1;
    }
    while (mark && end < parent.childCount && mark.isInSet(parent.child(end).marks)) {
      end += 1;
    }
    const found = { from: $from.start(), to: $from.start(), href, mark: mark ?? null };
    parent.forEach((child, offset, index) => {
      found.from = index === start ? $from.start() + offset : found.from;
      found.to = index === end - 1 ? $from.start() + offset + child.nodeSize : found.to;
    });
    if (found.from <= from && to <= found.to) {
      return found;
    }
  }
  return null;
}

/** The address to show for the selection: the link there or the first one in it, else ''. */
export function selectedLink(state: EditorState): string {
  let href = linkHere(state)?.href ?? null;
  for (const { from, to } of selectedRanges(state.selection)) {
    state.doc.nodesBetween(from, to, (node) => {
      href ??= linkOf(node);
    });
  }
  return href ?? '';
}

/** The pictures between two positions. */
function pictures(doc: ProseMirrorNode, from: number, to: number): number[] {
  const found: number[] = [];
  doc.nodesBetween(from, to, (node, position) => {
    if (node.type.name === 'image') {
      found.push(position);
    }
  });
  return found;
}

/** Selected text is left with the cursor behind it; a selected picture stays selected. */
function leave(tr: Transaction, { selection }: EditorState): Transaction {
  const end = selectedRanges(selection).at(-1)?.to ?? selection.to;
  return selection.empty || selection instanceof NodeSelection
    ? tr
    : tr.setSelection(Selection.near(tr.doc.resolve(end), -1));
}

/**
 * Links what is selected, or changes the link at the cursor as a whole.
 * With the cursor in ordinary text the address itself is written there.
 */
export function setLink(state: EditorState, address: string): Transaction {
  const { tr, selection, schema } = state;
  const href = linkAddress(address);
  const link = schema.marks['link'];
  const found = linkHere(state);
  if (!found && selection.empty) {
    const marks = state.storedMarks ?? selection.$from.marks();
    const allowed = link !== undefined && selection.$from.parent.type.allowsMarkType(link);
    const written = schema.text(address.trim(), allowed ? link.create({ href }).addToSet(marks) : marks);
    return tr.replaceSelectionWith(written, false);
  }
  for (const { from, to } of found ? [found] : selectedRanges(selection)) {
    for (const position of pictures(state.doc, from, to)) {
      tr.setNodeAttribute(position, 'href', href);
    }
    // Only a picture: its own address says it all.
    if (link && (found ? found.mark !== null : !isPicture(selection))) {
      tr.addMark(from, to, link.create({ ...found?.mark?.attrs, href }));
    }
  }
  return leave(tr, state);
}

function isPicture(selection: Selection): boolean {
  return selection instanceof NodeSelection && selection.node.type.name === 'image';
}

/** Removes the link at the cursor, or every link in the selection. */
export function removeLink(state: EditorState): Transaction {
  const { tr, selection, schema } = state;
  const found = linkHere(state);
  for (const { from, to } of found ? [found] : selectedRanges(selection)) {
    for (const position of pictures(state.doc, from, to)) {
      tr.setNodeAttribute(position, 'href', null).setNodeAttribute(position, 'linkTitle', null);
    }
    const link = schema.marks['link'];
    if (link) {
      tr.removeMark(from, to, link);
    }
  }
  return leave(tr, state);
}

/** An address pasted over selected text (or a picture) becomes its link. */
export function linkOnPaste(): Plugin {
  return new Plugin({
    props: {
      handlePaste: (view, _event, slice) => {
        const { selection } = view.state;
        const pasted = slice.content.textBetween(0, slice.content.size, '\n', '\n').trim();
        if (
          selection.empty ||
          selection.$from.parent.type.spec.code === true ||
          /\s/.test(pasted) ||
          !isWebAddress(pasted)
        ) {
          return false;
        }
        view.dispatch(setLink(view.state, pasted).scrollIntoView());
        return true;
      },
    },
  });
}
