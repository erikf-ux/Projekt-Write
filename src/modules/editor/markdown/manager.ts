/**
 * The Markdown manager of `@tiptap/markdown` with readable text encoding.
 *
 * The original escapes every `&`, `<` and `>` as an HTML entity, so
 * "Müller & Söhne" would be saved as "Müller &amp; Söhne", and every `_` and
 * `[`, also inside words and wiki links. Here a character is escaped only
 * where it would change the meaning when the file is read again (ADR 0014).
 *
 * Four internal methods are replaced (pinned to Tiptap 3.32.2, covered by
 * the round-trip tests):
 *
 * * `encodeTextForMarkdown`: the readable escaping of `escape.ts`.
 * * `parseTokens`: blank lines never become empty paragraphs.
 * * `parseFallbackToken`: a token no extension handles is recorded in
 *   `unsupported`, so the round-trip probe can name it. A link definition no
 *   link uses (a comment like `[//]: # (Notiz)`, or a list of addresses to
 *   use later) is kept as a raw block.
 * * `parseListToken`: a list with tasks becomes task lists and bullet lists
 *   of marked's own items, with everything in them.
 *
 * The manager has its own marked instance with quick checks in front of
 * five block rules (`blockRules` below).
 */
import type { JSONContent, MarkdownToken } from '@tiptap/core';
import { MarkdownManager } from '@tiptap/markdown';
import { Marked, type TokenizerObject } from 'marked';
import { escapeText } from './escape';

/** The first lines of `src` up to its first empty line (a paragraph ends there). */
function firstParagraph(src: string): string {
  const end = src.indexOf('\n\n');
  return end < 0 ? src : src.slice(0, end + 1);
}

/**
 * marked tries every block rule at every block, each time on the whole rest
 * of the document. JavaScriptCore (WebKit, the webview on Linux) cannot
 * compile some of these expressions, such as `(?:-[\t ]*){3,}` of the
 * thematic break, and its interpreter tries every start position despite
 * the `^`: each failed attempt costs the length of the rest. Reading 50,000
 * words took 7 s instead of 30 ms (section 6: "Dokument mit 50.000 Wörtern
 * öffnen ≤ 500 ms").
 *
 * Each of these rules can only match where its first or second line, or a
 * line of its paragraph, has a certain form. Where it has not, the check
 * answers "no token" (`undefined`) at once; otherwise `false` lets marked
 * run its own rule, so every token stays exactly as marked reads it.
 */
const blockRules: TokenizerObject = {
  // ` {0,3}>`.
  blockquote: (src) => (/^ {0,3}>/.test(src) ? false : undefined),
  // Every kind of HTML block starts with ` {0,3}<`.
  html: (src) => (/^ {0,3}</.test(src) ? false : undefined),
  // The second line is the delimiter row: `|`, `:`, `-` and spaces, with a `-`.
  table: (src) => {
    const first = src.indexOf('\n');
    return first >= 0 && /^[ |:-]*-[ |:-]*(?:\n|$)/.test(src.slice(first + 1)) ? false : undefined;
  },
  // A setext underline (`===`, `---`) before the paragraph ends.
  lheading: (src) => (/\n {0,3}(?:=+|-+) *(?:\n|$)/.test(firstParagraph(src)) ? false : undefined),
};

/**
 * marked's thematic break (`hr`), unrolled: `(?:-[\t ]*){3,}` is three
 * dashes with spaces or tabs after each, then any of them. Same matches
 * (`manager.test.ts`), but JavaScriptCore compiles it. The list tokenizer
 * tests it against the rest of the document at every list item.
 */
export const THEMATIC_BREAK =
  /^ {0,3}(-[\t ]*-[\t ]*-[-\t ]*|_[ \t]*_[ \t]*_[_ \t]*|\*[ \t]*\*[ \t]*\*[*\t ]*)(?:\n+|$)/;

/** A code span, in which a backslash means nothing, or an escaped character. */
const CODE_OR_ESCAPE = /(?<!`)(`+)(?!`)(?:[^`]|[^`][\s\S]*?[^`])\1(?!`)|\\[\p{P}\p{S}]/gu;

/**
 * marked's rule for escaped characters, which it also uses to hide them
 * while it looks for the end of `**` and `*`. There it hid the last backtick
 * of `` `C:\` `` too, took the text up to the next code span for code, and
 * bold and italic in between stayed asterisks. This one steps over code.
 */
class EscapeOutsideCode extends RegExp {
  constructor(private readonly original: RegExp) {
    super(original.source, original.flags);
  }

  override exec(text: string): RegExpExecArray | null {
    CODE_OR_ESCAPE.lastIndex = this.lastIndex;
    let match = CODE_OR_ESCAPE.exec(text);
    while (match?.[1] !== undefined) {
      match = CODE_OR_ESCAPE.exec(text);
    }
    this.lastIndex = match === null ? 0 : CODE_OR_ESCAPE.lastIndex;
    return match;
  }

  /** Addresses and titles are unescaped as marked does it. */
  override [Symbol.replace](
    text: string,
    replacement: string | ((substring: string, ...args: string[]) => string),
  ): string {
    return this.original[Symbol.replace](text, replacement as string);
  }
}

interface TokenizerRules {
  block: Record<string, RegExp>;
  inline: Record<string, RegExp>;
}

interface DefinitionToken {
  tag: string;
}

/**
 * marked drops a definition whose label the file has already defined. That
 * is right for links, but `[//]: # (Notiz)` is the usual way to write a
 * comment, and a file has several: each gets a label of its own.
 */
function keepRepeatedDefinitions(tokenizer: {
  lexer: { tokens: { links: Record<string, unknown> } };
  def: (src: string) => DefinitionToken | undefined;
}): void {
  const read = tokenizer.def.bind(tokenizer);
  // Counted for each text on its own (its links are a new object).
  const repeated = new WeakMap<object, number>();
  tokenizer.def = (src) => {
    const token = read(src);
    if (token) {
      const { links } = tokenizer.lexer.tokens;
      if (token.tag in links) {
        const count = (repeated.get(links) ?? 0) + 1;
        repeated.set(links, count);
        token.tag += REPEATED + String(count);
      }
    }
    return token;
  };
}

/** Marks a label a file defines again; no label can hold it. */
const REPEATED = '\n]';

/** A marked instance of its own, with the checks of `blockRules` and the rules above. */
function createMarked(): Marked {
  const instance = new Marked();
  instance.use({ tokenizer: blockRules });
  const tokenizer = instance.defaults.tokenizer;
  if (tokenizer) {
    // Every lexer hands the tokenizer marked's shared rules; it keeps a copy
    // with the rules above, so marked's own objects stay unchanged.
    let rules: TokenizerRules | undefined;
    Object.defineProperty(tokenizer, 'rules', {
      configurable: true,
      get: () => rules,
      set: (value: TokenizerRules) => {
        const { anyPunctuation } = value.inline;
        rules = {
          ...value,
          block: { ...value.block, hr: THEMATIC_BREAK },
          inline: anyPunctuation
            ? { ...value.inline, anyPunctuation: new EscapeOutsideCode(anyPunctuation) }
            : value.inline,
        };
      },
    });
    keepRepeatedDefinitions(tokenizer);
  }
  return instance;
}

/** Token types the fallback turns into content without losing anything. */
const PLAIN_TOKENS = new Set(['paragraph', 'heading', 'text', 'html', 'escape', 'space', 'def']);

/** Token types that hold nothing of their own (blank lines, link definitions in use). */
const EMPTY_TOKENS = new Set(['space', 'def']);

type MarkdownMarked = NonNullable<NonNullable<ConstructorParameters<typeof MarkdownManager>[0]>['marked']>;

interface Internals {
  parseTokens: (tokens: MarkdownToken[], implicitEmptyParagraphs?: boolean) => JSONContent[];
  parseFallbackToken: (token: MarkdownToken, implicitEmptyParagraphs?: boolean) => unknown;
  parseListToken: (token: MarkdownToken) => JSONContent | JSONContent[] | null;
  parseToken: (token: MarkdownToken) => JSONContent | JSONContent[] | null;
  parseInlineTokens: (tokens: MarkdownToken[]) => JSONContent[];
  encodeTextForMarkdown: (text: string, node: JSONContent, parent?: JSONContent | null) => string;
}

/** `[label]` anywhere but in a definition or as the text of `[text](address)`. */
const LABEL = /(?<!^[ \t]*(?=\[(?:[^[\]\\]|\\.)+\]:))\[((?:[^[\]\\]|\\.)+)\](?!\()/gm;

function labelKey(label: string): string {
  return label.trim().replace(/\s+/g, ' ').toLowerCase();
}

/** The labels a text the editor keeps as it is uses. */
function labelsIn(markdown: string): string[] {
  return Array.from(markdown.matchAll(LABEL), (match) => labelKey(match[1] ?? ''));
}

/** The label a link or picture gets its address by; null if it has its own. */
function referenceLabel(raw: string): string | null {
  // An address of its own ends with `)` or `>`, or is the bare address.
  if (!/^!?\[/.test(raw) || !raw.endsWith(']')) {
    return null;
  }
  const inner = raw.replace(/^!?\[/, '').replace(/(?:\]\[)?\]$/, '');
  const label = inner.lastIndexOf('][');
  return labelKey(label < 0 ? inner : inner.slice(label + 2));
}

/** The label of a link definition kept as a raw block. */
function definitionLabel(node: JSONContent): string | null {
  const attrs = (node.attrs ?? {}) as Record<string, unknown>;
  if (node.type !== 'rawBlock' || attrs['kind'] !== 'definition') {
    return null;
  }
  const match = /^\[((?:[^[\]\\]|\\.)+)\]:/.exec(String(attrs['raw']));
  return match ? labelKey(match[1] ?? '') : null;
}

/** Consecutive items of the same kind: tasks, or items without a checkbox. */
function taskGroups(items: MarkdownToken[]): { task: boolean; items: MarkdownToken[] }[] {
  const groups: { task: boolean; items: MarkdownToken[] }[] = [];
  for (const item of items) {
    const task = item['task'] === true;
    const last = groups[groups.length - 1];
    if (last?.task === task) {
      last.items.push(item);
    } else {
      groups.push({ task, items: [item] });
    }
  }
  return groups;
}

function encodeText(text: string, node: JSONContent, parent?: JSONContent | null): string {
  if (parent?.type === 'codeBlock') {
    return text;
  }
  if ((node.marks ?? []).some((mark) => mark.type === 'code')) {
    // A code span has no line breaks (CommonMark reads them as spaces).
    return text.replace(/\n/g, ' ');
  }
  const inLink = (node.marks ?? []).some((mark) => mark.type === 'link');
  // Spaces before a line break would turn it into a hard break.
  return escapeText(text.replace(/[ \t]+\n/g, '\n'), inLink);
}

export class ProjectWriteMarkdownManager extends MarkdownManager {
  /** Token types of the last `parse` that no extension could hold. */
  readonly unsupported = new Set<string>();
  /** The labels links and pictures of the text being read use. */
  private readonly usedLabels = new Set<string>();
  /** The labels of the definitions the text being written holds. */
  private readonly writtenLabels = new Set<string>();

  constructor(options: Omit<NonNullable<ConstructorParameters<typeof MarkdownManager>[0]>, 'marked'>) {
    // Tiptap only uses what an instance has: `Lexer`, `lexer`, `use`, `defaults`.
    super({ ...options, marked: createMarked() as unknown as MarkdownMarked });
    const internals = this as unknown as Internals;
    const parseTokens = internals.parseTokens.bind(this);
    const parseFallbackToken = internals.parseFallbackToken.bind(this);
    internals.parseTokens = (tokens) => parseTokens(tokens, false);
    const parseListToken = internals.parseListToken.bind(this);
    internals.parseListToken = (token) => {
      const items = token.items ?? [];
      if (token['ordered'] === true || !items.some((item) => item['task'] === true)) {
        return parseListToken(token);
      }
      return taskGroups(items)
        .flatMap((group): JSONContent | JSONContent[] | null =>
          group.task
            ? internals.parseToken({
                type: 'taskList',
                raw: token.raw ?? '',
                items: group.items.map((item) => ({ ...item, type: 'taskItem' })),
              })
            : parseListToken({ ...token, items: group.items }),
        )
        .filter((node): node is JSONContent => node !== null);
    };
    internals.parseFallbackToken = (token, implicitEmptyParagraphs) => {
      if (token.type === 'def') {
        // Whether a link uses it is known at the end (`withoutUsedDefinitions`).
        const label = labelKey(String(token['tag'] ?? ''));
        return { type: 'rawBlock', attrs: { raw: (token.raw ?? '').trim(), kind: 'definition', label } };
      }
      const result = parseFallbackToken(token, implicitEmptyParagraphs);
      const type = token.type ?? '';
      if (!PLAIN_TOKENS.has(type) || (result === null && !EMPTY_TOKENS.has(type))) {
        this.unsupported.add(type);
      }
      return result;
    };
    const parseInlineTokens = internals.parseInlineTokens.bind(this);
    internals.parseInlineTokens = (tokens) => {
      for (const token of tokens) {
        const label =
          token.type === 'link' || token.type === 'image' ? referenceLabel(token.raw ?? '') : null;
        if (label !== null) {
          this.usedLabels.add(label);
        }
      }
      return parseInlineTokens(tokens);
    };
    internals.encodeTextForMarkdown = (text, node, parent) => {
      const encoded = encodeText(text, node, parent);
      const plain = parent?.type !== 'codeBlock' && !(node.marks ?? []).some((mark) => mark.type === 'code');
      return plain && this.writtenLabels.size > 0 ? this.withoutReferences(encoded) : encoded;
    };
  }

  override serialize(document: JSONContent): string {
    this.writtenLabels.clear();
    const collect = (node: JSONContent): void => {
      const label = definitionLabel(node);
      if (label !== null) {
        this.writtenLabels.add(label);
      }
      node.content?.forEach(collect);
    };
    collect(document);
    return super.serialize(document);
  }

  /** `[label]` in the text would be a link if the file defines the label. */
  private withoutReferences(encoded: string): string {
    return encoded.replace(
      /(\\.)|\[((?:[^[\]\\]|\\.)+)\]/gs,
      (match, escaped: string | undefined, label: string) =>
        escaped === undefined && this.writtenLabels.has(labelKey(label)) ? `\\${match}` : match,
    );
  }

  override parse(markdown: string): JSONContent {
    this.unsupported.clear();
    this.usedLabels.clear();
    return this.withoutUsedDefinitions(super.parse(markdown));
  }

  /**
   * The definitions of links go: the links have their addresses now. The
   * others stay as raw blocks: what no link uses, and what is used in text
   * the editor keeps as it is (a footnote, an HTML block).
   */
  private withoutUsedDefinitions(document: JSONContent): JSONContent {
    const inRaw = new Set<string>();
    let definitions = 0;
    const collect = (node: JSONContent): void => {
      const attrs = (node.attrs ?? {}) as Record<string, unknown>;
      if (node.type === 'rawBlock' && attrs['kind'] === 'definition') {
        definitions += 1;
      } else if (node.type === 'rawBlock') {
        labelsIn(String(attrs['raw'])).forEach((label) => inRaw.add(label));
      }
      node.content?.forEach(collect);
    };
    collect(document);
    if (definitions === 0) {
      return document;
    }
    const kept = (node: JSONContent): JSONContent[] => {
      const { label, ...attrs } = (node.attrs ?? {}) as Record<string, unknown>;
      if (node.type === 'rawBlock' && attrs['kind'] === 'definition') {
        const used = this.usedLabels.has(String(label)) && !inRaw.has(String(label));
        return used ? [] : [{ ...node, attrs }];
      }
      return [node.content === undefined ? node : { ...node, content: node.content.flatMap(kept) }];
    };
    return { ...document, content: (document.content ?? []).flatMap(kept) };
  }
}
