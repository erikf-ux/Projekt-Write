/**
 * The code of an answer. Assistants explain in sentences and put the code
 * between fences (``` or ~~~); in a code file only the code has a place.
 */

const OPENING = /^([ \t]*)(`{3,}(?=[^`]*$)|~{3,})/;

/**
 * What of `answer` belongs into a code file: the contents of the fenced
 * blocks, a blank line between them. Without a fence the answer is taken as
 * it is, it may be nothing but code.
 */
export function codeOfAnswer(answer: string): string {
  const blocks: string[] = [];
  let block: { fence: string; indent: string; lines: string[] } | null = null;
  for (const line of answer.split(/\r\n?|\n/)) {
    if (block === null) {
      const [, indent = '', fence] = OPENING.exec(line) ?? [];
      block = fence === undefined ? null : { fence, indent, lines: [] };
      continue;
    }
    const { fence, indent, lines } = block;
    const rest = line.trim();
    // Closed by the same characters, at least as many and nothing else.
    if (rest.length >= fence.length && rest === (fence[0] ?? '').repeat(rest.length)) {
      blocks.push(lines.join('\n'));
      block = null;
    } else {
      // A block inside a list item is indented as a whole.
      lines.push(line.startsWith(indent) ? line.slice(indent.length) : line.trimStart());
    }
  }
  // An answer cut off at its length limit ends inside the block.
  if (block !== null) {
    blocks.push(block.lines.join('\n'));
  }
  const code = blocks.filter((text) => text.trim() !== '');
  return code.length === 0 ? answer : code.join('\n\n');
}
