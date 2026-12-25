import { CompletionContext, type CompletionResult, type CompletionSource } from '@codemirror/autocomplete';
import { insertNewlineAndIndent, toggleComment } from '@codemirror/commands';
import { ensureSyntaxTree, foldable, indentUnit } from '@codemirror/language';
import { EditorSelection, EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { describe, expect, it } from 'vitest';
import type { CodeLanguage } from '@/types/generated/CodeLanguage';
import { wordCompletion } from './languageExtras';
import { loadLanguage } from './languages';

/** A state with the cursor at `|`. */
async function state(language: CodeLanguage, fileName: string, text: string): Promise<EditorState> {
  const cursor = text.indexOf('|');
  const created = EditorState.create({
    doc: text.replace('|', ''),
    selection: EditorSelection.cursor(Math.max(0, cursor)),
    extensions: [await loadLanguage(language, fileName), wordCompletion, indentUnit.of('    ')],
  });
  ensureSyntaxTree(created, created.doc.length, 5000);
  return created;
}

/** The text after a command, with `|` at the cursor. */
function after(start: EditorState, command: (view: EditorView) => boolean): string {
  const view = new EditorView({ state: start });
  command(view);
  const { head } = view.state.selection.main;
  const text = view.state.doc.toString();
  view.destroy();
  return `${text.slice(0, head)}|${text.slice(head)}`;
}

async function suggestions(start: EditorState, explicit: boolean): Promise<string[]> {
  const { head } = start.selection.main;
  const context = new CompletionContext(start, head, explicit);
  const labels: string[] = [];
  for (const source of start.languageDataAt<CompletionSource>('autocomplete', head)) {
    if (typeof source === 'function') {
      const result: CompletionResult | null = await source(context);
      labels.push(...(result?.options.map(({ label }) => label) ?? []));
    }
  }
  return labels;
}

describe('what the language packages leave out', () => {
  it.each<[CodeLanguage, string, string]>([
    ['ini', 'a.ini', ';'],
    ['ini', 'git.conf', '#'],
    ['json', 'tsconfig.json', '//'],
    ['diff', 'a.diff', '#'],
  ])('comments lines in %s (%s) with %s', async (language, fileName, token) => {
    expect(after(await state(language, fileName, '|a'), toggleComment)).toBe(`${token} |a`);
  });

  it.each<[CodeLanguage, string, string]>([
    ['shell', 'if true; then|', 'if true; then\n    |'],
    ['shell', 'echo a|', 'echo a\n|'],
    ['powershell', 'function F {|', 'function F {\n    |'],
    ['yaml', 'a:|', 'a:\n    |'],
    ['yaml', '  - name:|', '  - name:\n        |'],
    ['yaml', '  b: 1|', '  b: 1\n  |'],
  ])('indents after the start of a block in %s: %s', async (language, text, expected) => {
    expect(after(await state(language, 'a', text), insertNewlineAndIndent)).toBe(expected);
  });

  it.each<[CodeLanguage, string, number]>([
    ['csharp', 'class A\n{\n    int x;\n\n    int y;\n}\n', 2],
    ['ruby', 'def f\n  1\nend\n', 1],
    ['sql', 'SELECT a\n  FROM b\n  WHERE c;\n', 1],
    ['toml', '[a]\nb = 1\n\n[c]\nd = 2\n', 1],
    ['diff', '@@ -1 +1 @@\n-x\n+y\n@@ -9 +9 @@\n', 1],
  ])('folds blocks in %s', async (language, text, line) => {
    const start = await state(language, 'a', text);
    const { from, to } = start.doc.line(line);
    const range = foldable(start, from, to);
    expect(range?.from).toBe(to);
    // The end is the last line of the block, not an empty line behind it.
    expect(start.doc.lineAt(range?.to ?? 0).text).toBe(
      { csharp: '    int y;', ruby: '  1', sql: '  WHERE c;', toml: 'b = 1', diff: '+y' }[language as 'ruby'],
    );
    expect(foldable(start, start.doc.line(line + 1).from, start.doc.line(line + 1).to)).toBeNull();
  });

  it.each<[CodeLanguage, string]>([
    ['python', 'return'],
    ['rust', 'return'],
    ['c', 'return'],
    ['cpp', 'return'],
    ['java', 'return'],
    ['swift', 'return'],
    ['lua', 'return'],
    ['powershell', 'return'],
  ])('suggests the keywords of %s', async (language, keyword) => {
    expect(await suggestions(await state(language, 'a', 're|'), false)).toContain(keyword);
  });

  it('suggests no keywords of C++ in C, and none behind a dot', async () => {
    expect(await suggestions(await state('c', 'a.c', 'na|'), false)).not.toContain('namespace');
    expect(await suggestions(await state('cpp', 'a.cpp', 'na|'), false)).toContain('namespace');
    expect(await suggestions(await state('python', 'a.py', 'x.re|'), false)).not.toContain('return');
  });

  it.each<[CodeLanguage, string]>([
    ['python', 'rechnung = 1\n# eine rech|'],
    ['python', 'rechnung = 1\nx = "eine rech|"'],
    ['shell', 'rechnung=1\n# eine rech|'],
    ['javascript', 'let rechnung = 1;\n// eine rech|'],
  ])('offers words in comments and strings only when asked (%s: %s)', async (language, text) => {
    const start = await state(language, 'a', text);
    expect(await suggestions(start, false)).not.toContain('rechnung');
    expect(await suggestions(start, true)).toContain('rechnung');
  });

  it.each<[CodeLanguage, string]>([
    ['python', 'rechnung = 1\nrech|'],
    ['python', 'rechnung = 1\nx = f"eine {rech|}"'],
    ['javascript', 'let rechnung = 1;\nlet x = `eine ${rech|}`;'],
    ['json', '{ "rechnung": 1, "rech|" }'],
  ])('offers words by itself in code (%s: %s)', async (language, text) => {
    expect(await suggestions(await state(language, 'a', text), false)).toContain('rechnung');
  });

  it('reads JSX in .js files, and generics in .ts files', async () => {
    const errors = (start: EditorState) => {
      let count = 0;
      ensureSyntaxTree(start, start.doc.length, 5000)?.iterate({
        enter: (node) => {
          count += node.type.isError ? 1 : 0;
        },
      });
      return count;
    };
    expect(errors(await state('javascript', 'a.js', 'const a = <div className="b">text</div>;\n'))).toBe(0);
    expect(errors(await state('typescript', 'a.ts', 'const f = <T>(x: T) => x;\n'))).toBe(0);
  });
});
