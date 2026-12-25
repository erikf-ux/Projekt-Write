/**
 * What the language packages leave out and VS Code has (ADR 0044, decision
 * 4): folding by indentation, comments and indentation for some languages,
 * keywords as suggestions, and no suggestions while a comment or a string
 * is written.
 */
import {
  completeAnyWord,
  completeFromList,
  type CompletionContext,
  type CompletionResult,
} from '@codemirror/autocomplete';
import { foldService, indentService, LanguageSupport, syntaxTree } from '@codemirror/language';
import { countColumn, EditorState, type Extension, type Text } from '@codemirror/state';
import type { CodeLanguage } from '@/types/generated/CodeLanguage';

/** Whether prose is written at the cursor: a comment, or a string outside of its `${…}`. */
function inProse(context: CompletionContext): boolean {
  const tree = syntaxTree(context.state);
  if (tree.type.name === 'JsonText') {
    return false; // JSON is nothing but strings.
  }
  for (let node = tree.resolveInner(context.pos, -1); ;) {
    if (/interpolation|replacement/i.test(node.name)) {
      return false;
    }
    if (/comment|string/i.test(node.name)) {
      return true;
    }
    if (!node.parent) {
      return false;
    }
    node = node.parent;
  }
}

/**
 * The words of the file as suggestions. Not by themselves in prose, where
 * Enter would write a word of the code instead of a line break; Ctrl+Space
 * still offers them. Without a type, so that a word the language suggests
 * too is listed once.
 */
async function completeWords(context: CompletionContext): Promise<CompletionResult | null> {
  if (!context.explicit && inProse(context)) {
    return null;
  }
  const result = await completeAnyWord(context);
  return result && { ...result, options: result.options.map(({ label }) => ({ label })) };
}

export const wordCompletion: Extension = EditorState.languageData.of(() => [{ autocomplete: completeWords }]);

const TYPED_KEYWORDS: Partial<Record<CodeLanguage, string>> = {
  swift:
    'actor any as associatedtype async await break case catch class continue default defer deinit do else enum ' +
    'extension fallthrough false fileprivate final for func guard if import in init inout internal is lazy let ' +
    'mutating nil open operator override private protocol public repeat required rethrows return self some static ' +
    'struct subscript super switch throw throws true try typealias unowned var weak where while',
  lua:
    'and break do else elseif end false for function goto if in ipairs local nil not or pairs print repeat require ' +
    'return then true until while',
  powershell:
    'begin break catch class continue data do dynamicparam else elseif end enum exit filter finally for foreach ' +
    'function hidden if in param process return static switch throw trap try until using while',
};

/** Keywords of C++ that C does not have; both use one parser. */
const NOT_IN_C = new Set(
  (
    'alignas alignof and bitand bitor bool catch class compl concept consteval constexpr constinit decltype delete ' +
    'explicit export false final friend import module mutable namespace new noexcept not nullptr operator or override ' +
    'private protected public requires template this throw true try typename using virtual xor co_await co_return ' +
    'co_yield'
  ).split(' '),
);

/** Languages whose package suggests no keywords; the parser names a node after each. */
const PARSER_KEYWORDS: ReadonlySet<CodeLanguage> = new Set(['python', 'rust', 'c', 'cpp', 'java', 'php']);

function keywords(language: CodeLanguage, support: Extension): readonly string[] {
  const typed = TYPED_KEYWORDS[language];
  if (typed) {
    return typed.split(' ');
  }
  if (!PARSER_KEYWORDS.has(language) || !(support instanceof LanguageSupport)) {
    return [];
  }
  const { parser } = support.language as unknown as { parser: { nodeSet?: { types: { name: string }[] } } };
  const names = parser.nodeSet?.types.map((type) => type.name) ?? [];
  return [...new Set(names)].filter(
    (name) => /^[a-z_]{2,}$/.test(name) && !(language === 'c' && NOT_IN_C.has(name)),
  );
}

function keywordCompletion(language: CodeLanguage, support: Extension): Extension {
  const words = keywords(language, support);
  if (words.length === 0) {
    return [];
  }
  const complete = completeFromList(words.map((label) => ({ label, type: 'keyword' })));
  const source = (context: CompletionContext) =>
    // After a dot a member of an object follows, not a keyword.
    inProse(context) || context.matchBefore(/\.\w*/) ? null : complete(context);
  return EditorState.languageData.of(() => [{ autocomplete: source }]);
}

function indentationOf(text: string, tabSize: number): number | null {
  const start = text.search(/\S/);
  return start === -1 ? null : countColumn(text, tabSize, start);
}

/** The last line of the block below `number`: everything that is indented further. */
function endOfBlock(doc: Text, number: number, tabSize: number): number {
  const own = indentationOf(doc.line(number).text, tabSize);
  let end = number;
  for (let next = number + 1; own !== null && next <= doc.lines; next += 1) {
    const indentation = indentationOf(doc.line(next).text, tabSize);
    if (indentation !== null) {
      if (indentation <= own) {
        break;
      }
      end = next;
    }
  }
  return end;
}

/** The last written line before the next line that `starts` a section. */
function endOfSection(doc: Text, number: number, starts: RegExp): number {
  let end = number;
  for (let next = number + 1; next <= doc.lines; next += 1) {
    const { text } = doc.line(next);
    if (starts.test(text)) {
      break;
    }
    if (/\S/.test(text)) {
      end = next;
    }
  }
  return end;
}

/** Folding for languages without a syntax tree: blocks by indentation, or sections. */
function folding(section: RegExp | null): Extension {
  return foldService.of((state, from) => {
    const line = state.doc.lineAt(from);
    const last = section?.test(line.text)
      ? endOfSection(state.doc, line.number, section)
      : endOfBlock(state.doc, line.number, state.tabSize);
    return last > line.number ? { from: line.to, to: state.doc.line(last).to } : null;
  });
}

const FOLDING: Partial<Record<CodeLanguage, RegExp | null>> = {
  toml: /^\s*\[/,
  ini: /^\s*\[/,
  diff: /^(@@|diff |Index: )/,
  csharp: null,
  kotlin: null,
  swift: null,
  ruby: null,
  lua: null,
  shell: null,
  powershell: null,
  sql: null,
};

/** The end of a line after which the next one is indented, where the package does not know it. */
const OPENS_BLOCK: Partial<Record<CodeLanguage, RegExp>> = {
  shell: /(\b(then|do|else|in)|[{(])\s*(#.*)?$/,
  powershell: /[{(]\s*(#.*)?$/,
  yaml: /(:|:\s+[|>][-+]?)\s*(#.*)?$/,
};

function indentAfter(opens: RegExp): Extension {
  return indentService.of((context, position) => {
    // The text before the line break that Enter is about to write.
    const line = context.lineAt(position, -1);
    if (line.from === position || !opens.test(line.text)) {
      return undefined; // As the language says, or like the line before.
    }
    // In YAML the keys of a list entry (`- name:`) stand behind the dash.
    const start = /^\s*(-\s+)*/.exec(line.text)?.[0].length ?? 0;
    return countColumn(line.text, context.state.tabSize, start) + context.unit;
  });
}

function lineComment(language: CodeLanguage, fileName: string): string | null {
  switch (language) {
    case 'json':
      return '//'; // For the kinds of JSON that allow comments (tsconfig.json).
    case 'ini':
      return /\.ini$/i.test(fileName) ? ';' : '#';
    case 'diff':
      return '#';
    default:
      return null;
  }
}

/** The support of a language with what its package leaves out. */
export function withExtras(language: CodeLanguage, fileName: string, support: Extension): Extension {
  const section = FOLDING[language];
  const opens = OPENS_BLOCK[language];
  const comment = lineComment(language, fileName);
  return [
    support,
    keywordCompletion(language, support),
    section === undefined ? [] : folding(section),
    opens ? indentAfter(opens) : [],
    comment === null ? [] : EditorState.languageData.of(() => [{ commentTokens: { line: comment } }]),
  ];
}
