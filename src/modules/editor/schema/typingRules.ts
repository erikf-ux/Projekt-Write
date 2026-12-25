/**
 * What typing Markdown does in rich text (section 12: "Markdown-Kürzel …
 * direkt wirken"), where Tiptap's own rules read more or less than Markdown:
 *
 * * `5 * 3 * 2` stays as it is: no space stands at the inner edge of `*…*`.
 * * `- [ ] Milch` makes a task, also after `- ` has made a bullet list.
 * * An address with punctuation behind it ("Siehe https://example.org,
 *   dann") is a link, the punctuation is not part of it.
 */
import { InputRule, Mark, markInputRule, markPasteRule, type AnyExtension } from '@tiptap/core';
import { isHistoryTransaction } from '@tiptap/pm/history';
import type { MarkType, Node as ProseMirrorNode, NodeType } from '@tiptap/pm/model';
import { Plugin, Selection, TextSelection, type EditorState } from '@tiptap/pm/state';
import { canJoin } from '@tiptap/pm/transform';
import StarterKit from '@tiptap/starter-kit';

/** The signs around bold, italic and struck text. */
const SIGNS: Record<string, readonly string[]> = {
  bold: ['**', '__'],
  italic: ['*', '_'],
  strike: ['~~'],
};

/** Text between two signs, without white space at its edges (CommonMark 6.2). */
function between(sign: string): string {
  const signs = sign.replace(/\*/g, '\\*');
  const other = sign.charAt(0);
  return `(?:^|\\s)(${signs}(?!\\s)([^${other}]*[^\\s${other}])${signs})`;
}

/** Tiptap's basic marks with the signs read as Markdown reads them. */
export const MarkdownStarterKit = StarterKit.extend({
  addExtensions(): AnyExtension[] {
    return (this.parent?.() ?? []).map((extension: AnyExtension) => {
      const signs = SIGNS[extension.name];
      if (!signs || !(extension instanceof Mark)) {
        return extension;
      }
      return extension.extend({
        addInputRules() {
          return signs.map((sign) =>
            markInputRule({ find: new RegExp(`${between(sign)}$`), type: this.type }),
          );
        },
        addPasteRules() {
          return signs.map((sign) =>
            markPasteRule({ find: new RegExp(between(sign), 'g'), type: this.type }),
          );
        },
      });
    });
  },
});

/**
 * `[ ] ` or `[x] ` at the start of a bullet item makes it a task. The items
 * above and below stay bullets, a task list right beside it takes it in.
 */
export function taskFromBullet(taskItem: NodeType): InputRule {
  return new InputRule({
    find: /^\s*\[([ xX]?)\]\s$/,
    handler: ({ state, range, match }) => {
      const { tr, schema } = state;
      const taskList = schema.nodes['taskList'];
      const $start = tr.doc.resolve(range.from);
      // The paragraph is the first block of an item of the list at this depth.
      const depth = $start.depth - 2;
      if (
        !taskList ||
        depth < 1 ||
        $start.node(depth).type.name !== 'bulletList' ||
        $start.index(depth + 1) !== 0
      ) {
        return null;
      }
      const from = $start.before(depth);
      const index = $start.index(depth);
      tr.delete(range.from, range.to);
      const list = tr.doc.nodeAt(from);
      const item = list?.maybeChild(index);
      if (!list || !item || !taskItem.validContent(item.content)) {
        return null;
      }
      const task = taskItem.create({ checked: match[1]?.toLowerCase() === 'x' }, item.content);
      const tasks = taskList.create(null, task);
      const above = list.content.content.slice(0, index);
      const below = list.content.content.slice(index + 1);
      const bullets = (items: ProseMirrorNode[]) =>
        items.length > 0 ? [list.type.create(list.attrs, items)] : [];
      tr.replaceWith(from, from + list.nodeSize, [...bullets(above), tasks, ...bullets(below)]);
      const start = bullets(above).reduce((position, node) => position + node.nodeSize, from);
      // Into the task list, the task and its paragraph.
      tr.setSelection(TextSelection.create(tr.doc, start + 3));
      for (const seam of [start + tasks.nodeSize, start]) {
        const { nodeBefore, nodeAfter } = tr.doc.resolve(seam);
        if (nodeBefore?.type === taskList && nodeAfter?.type === taskList && canJoin(tr.doc, seam)) {
          tr.join(seam);
        }
      }
    },
  });
}

/**
 * Text that becomes a link by itself, while typing or pasting: addresses
 * with `http://`, `https://`, `mailto:` or `www.`, and e-mail addresses.
 * Not bare domains: in prose a missing space after a full stop ("im.Am",
 * "geht.so") would become a link to a country domain.
 */
export function isWebAddress(text: string): boolean {
  return /^(?:https?:\/\/|mailto:|www\.)\S/i.test(text) || /^[^\s@:/]+@[^\s@:/]+\.[^\s@:/]+$/.test(text);
}

/** What such an address opens: `www.` and e-mail addresses name no protocol. */
export function webAddressHref(text: string): string {
  if (/^www\./i.test(text)) {
    return `http://${text}`;
  }
  return /^(?:https?|mailto):/i.test(text) ? text : `mailto:${text}`;
}

const OPENING = /^["'“”„‘’‚«»([]+/;
const CLOSING = /[.,;:!?…"'“”‘’«»)\]]$/;

/** The address in a word such as `(https://example.org),`; null if it is no other than the word. */
function addressIn(word: string): { from: number; text: string } | null {
  const from = OPENING.exec(word)?.[0].length ?? 0;
  let text = word.slice(from);
  // A bracket that the address opens itself belongs to it.
  const closesOwn = () => text.endsWith(')') && text.split('(').length >= text.split(')').length;
  while (CLOSING.test(text) && !closesOwn()) {
    text = text.slice(0, -1);
  }
  return text !== word && isWebAddress(text) ? { from, text } : null;
}

/** The last word before the white space (or the end of a paragraph) just typed. */
function finishedWord(state: EditorState): { word: string; from: number; parent: ProseMirrorNode } | null {
  const { $from } = state.selection;
  const before = $from.nodeBefore;
  const newBlock = $from.parentOffset === 0;
  if (!newBlock && before?.type.name !== 'hardBreak' && !/\s$/.test(before?.text ?? '')) {
    return null;
  }
  const $end = newBlock ? Selection.findFrom(state.doc.resolve($from.before()), -1, true)?.$head : $from;
  if (!$end) {
    return null;
  }
  const { parent } = $end;
  // One character per position, so an index is a distance in the document.
  const text = parent.textBetween(0, $end.parentOffset - (newBlock ? 0 : 1), undefined, (leaf) =>
    leaf.type.name === 'hardBreak' ? '\n' : '\ufffc',
  );
  let start = text.length;
  while (start > 0 && !/\s/.test(text.charAt(start - 1))) {
    start -= 1;
  }
  return { word: text.slice(start), from: $end.start() + start, parent };
}

/** Tiptap links a finished word only if it is nothing but an address. */
export function linkBeforePunctuation(link: MarkType): Plugin {
  return new Plugin({
    appendTransaction(transactions, previous, state) {
      if (
        !transactions.some((transaction) => transaction.docChanged) ||
        transactions.some(
          (transaction) =>
            transaction.getMeta('preventAutolink') === true || isHistoryTransaction(transaction),
        ) ||
        !state.selection.empty ||
        state.selection.from <= previous.selection.from
      ) {
        return null;
      }
      const finished = finishedWord(state);
      const address = finished ? addressIn(finished.word) : null;
      if (!finished || !address || !finished.parent.type.allowsMarkType(link)) {
        return null;
      }
      const from = finished.from + address.from;
      const to = from + address.text.length;
      const { code } = state.schema.marks;
      if (state.doc.rangeHasMark(from, to, link) || (code && state.doc.rangeHasMark(from, to, code))) {
        return null;
      }
      return state.tr.addMark(from, to, link.create({ href: webAddressHref(address.text) }));
    },
  });
}
