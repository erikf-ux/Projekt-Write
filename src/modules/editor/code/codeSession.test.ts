import { afterEach, describe, expect, it, vi } from 'vitest';
import { closeAllSessions, getSession, getTextSession } from '../session';
import { getCodeSession, useCodeStatus } from './codeSurface';
import { openCodeSession, type CodeSession } from './codeSession';

function open(text: string, options: Partial<Parameters<typeof openCodeSession>[0]> = {}): CodeSession {
  const session = openCodeSession({
    id: 'ext:code',
    text,
    language: 'python',
    fileName: 'rechner.py',
    label: 'Code rechner.py',
    editable: true,
    onChange: vi.fn(),
    onBlur: vi.fn(),
    ...options,
  });
  document.body.append(session.root);
  return session;
}

const search = (term: string) => ({
  term,
  replacement: 'summe',
  caseSensitive: false,
  wholeWord: false,
  regex: false,
});

describe('CodeSession', () => {
  afterEach(() => {
    closeAllSessions();
    document.body.innerHTML = '';
  });

  it('is a text session of its tab, not a Tiptap session', () => {
    const session = open('x = 1\n');
    expect(getTextSession('ext:code')).toBe(session);
    expect(getCodeSession('ext:code')).toBe(session);
    expect(getSession('ext:code')).toBeUndefined();
    expect(session.text()).toBe('x = 1\n');
    expect(session.saveRequest()).toEqual({ kind: 'text', text: 'x = 1\n' });
  });

  it('labels the editor and keeps spelling out of it', () => {
    const session = open('x = 1\n');
    const content = session.root.querySelector('[data-testid="code-editor"]');
    expect(content?.getAttribute('aria-label')).toBe('Code rechner.py');
    expect(content?.getAttribute('spellcheck')).toBe('false');
    session.setLabel('Code neu.py');
    expect(content?.getAttribute('aria-label')).toBe('Code neu.py');
  });

  it('reports changes, the cursor and the indentation', () => {
    const onChange = vi.fn();
    const session = open('def f():\n    return 1\n', { onChange });
    expect(useCodeStatus.getState().byTab['ext:code']).toMatchObject({
      line: 1,
      column: 1,
      indentation: { unit: 'spaces', size: 4 },
      wrap: false,
    });
    session.goToLine(2, 5);
    session.updateStatus();
    expect(useCodeStatus.getState().byTab['ext:code']).toMatchObject({ line: 2, column: 5 });
    session.insertText('# ');
    expect(onChange).toHaveBeenCalled();
    expect(session.text()).toBe('def f():\n    # return 1\n');
    expect(session.toggleWrap()).toBe(true);
    expect(useCodeStatus.getState().byTab['ext:code']?.wrap).toBe(true);
  });

  it('finds, steps through and replaces like the find bar of other documents', () => {
    const session = open('total = 0\nfor x in xs:\n    total += x\nprint(total)\n');
    session.search(search('total'));
    expect(session.searchResults()).toEqual({ count: 3, current: 0 });
    // The first "next" shows the hit the search started at.
    session.findNext();
    expect(session.searchResults().current).toBe(0);
    session.findNext();
    expect(session.searchResults().current).toBe(1);
    expect(session.selectedText()).toBe('total');
    session.findPrevious();
    session.findPrevious();
    expect(session.searchResults().current).toBe(2);
    session.replaceCurrent();
    expect(session.text()).toBe('total = 0\nfor x in xs:\n    total += x\nprint(summe)\n');
    expect(session.searchResults()).toEqual({ count: 2, current: 0 });
    session.replaceAll();
    expect(session.text()).toBe('summe = 0\nfor x in xs:\n    summe += x\nprint(summe)\n');
    expect(session.searchResults().count).toBe(0);
    session.clearSearch();
    expect(session.searchResults()).toEqual({ count: 0, current: null });
  });

  it('keeps read-only files unchanged', () => {
    const session = open('a = 1\n', { editable: false });
    session.search(search('a'));
    session.replaceAll();
    session.insertText('b');
    expect(session.text()).toBe('a = 1\n');
    session.setEditable(true);
    session.insertText('b');
    expect(session.text()).toBe('ba = 1\n');
  });

  it('restores a selection and clamps it to the text', () => {
    const session = open('abc\ndef\n');
    session.restoreSelection(4, 7);
    expect(session.selection()).toEqual({ anchor: 4, head: 7 });
    expect(session.selectedText()).toBe('def');
    session.restoreSelection(2, 500);
    expect(session.selection()).toEqual({ anchor: 2, head: 8 });
  });

  it('goes to a line within the text', () => {
    const session = open('a\nb\nc\n');
    expect(session.lineCount()).toBe(4);
    session.goToLine(99);
    expect(session.selection().head).toBe(6);
    session.goToLine(2, 50);
    expect(session.selection().head).toBe(3);
  });

  it('comments lines in the syntax of the language once it is loaded', async () => {
    const session = open('x = 1\ny = 2\n');
    await vi.waitFor(() => {
      session.restoreSelection(0, 0);
      session.toggleComment();
      expect(session.text()).toBe('# x = 1\ny = 2\n');
    });
  });

  it('closes and opens every fold', () => {
    const session = open('eins\n', { language: 'csharp', fileName: 'a.cs' });
    session.replaceText('class A\n{\n    int x;\n}\nclass B\n{\n    int y;\n}\n');
    const folds = () => session.root.querySelectorAll('.cm-foldPlaceholder').length;
    return vi.waitFor(() => {
      session.foldAll();
      expect(folds()).toBe(2);
      session.unfoldAll();
      expect(folds()).toBe(0);
    });
  });

  it('ends with its tab', () => {
    const session = open('x\n');
    session.destroy();
    expect(useCodeStatus.getState().byTab['ext:code']).toBeUndefined();
  });
});
