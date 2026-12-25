/**
 * Block tokenizers that stay linear in the length of the document (section
 * 6: "Dokument mit 50.000 Wörtern öffnen ≤ 500 ms").
 *
 * marked asks every block tokenizer at every block, and every `start`
 * before every paragraph, each time with the whole rest of the document.
 * A tokenizer that splits or searches that rest makes reading quadratic:
 * Tiptap's table tokenizer splits it into lines, a multiline search runs to
 * the end of the document.
 */
import type { MarkdownTokenizer } from '@tiptap/core';

/**
 * Where a block could begin inside the paragraph at the start of `src`.
 * marked only cuts that paragraph with the answer, and a paragraph ends at
 * the first empty line, so a match after it changes nothing.
 */
export function startInParagraph(src: string, pattern: RegExp): number {
  const end = src.indexOf('\n\n');
  return (end < 0 ? src : src.slice(0, end)).search(pattern);
}

/**
 * Tiptap's table tokenizer without its `start`: marked itself ends a
 * paragraph where a table begins. `start` also answered in the middle of a
 * line, so rows with a delimiter row that does not fit them (which are no
 * table) were cut into single letters.
 */
export function tableTokenizer(tokenizer: MarkdownTokenizer): MarkdownTokenizer {
  return { ...tokenizer, start: () => -1 };
}
