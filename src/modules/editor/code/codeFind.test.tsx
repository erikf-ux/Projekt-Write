/** The find bar in code: the same rule as in documents (`../find/findNavigation.test.tsx`). */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FindBar } from '../find/FindBar';
import { useFind } from '../find/findStore';
import { closeAllSessions } from '../session';
import { openCodeSession, type CodeSession } from './codeSession';

const ID = 'ext:code';

function open(text: string): CodeSession {
  const session = openCodeSession({
    id: ID,
    text,
    language: 'python',
    fileName: 'rechner.py',
    label: 'Code rechner.py',
    editable: true,
    onChange: vi.fn(),
    onBlur: vi.fn(),
  });
  document.body.append(session.root);
  return session;
}

function Bar() {
  const state = useFind((store) => store.bars[ID]);
  return state ? <FindBar id={ID} state={state} view="plain" readOnly={false} /> : null;
}

const setField = (testId: string, value: string) => {
  fireEvent.change(screen.getByTestId(testId), { target: { value } });
};
const enter = (testId: string) => {
  fireEvent.keyDown(screen.getByTestId(testId), { key: 'Enter' });
};

const FOUR = 'x = 1\ny = x\nz = x\nprint(x)\n';

describe('find and replace in code', () => {
  afterEach(() => {
    cleanup();
    closeAllSessions();
    useFind.setState({ bars: {} });
    document.body.innerHTML = '';
  });

  it('typing the replacement keeps the result the user stepped to', () => {
    const session = open(FOUR);
    render(<Bar />);
    act(() => {
      useFind.getState().open(ID, true);
    });
    setField('find-term', 'x');
    enter('find-term');
    enter('find-term');
    enter('find-term');
    // The third result: the x in "z = x".
    expect(screen.getByTestId('find-count').textContent).toContain('3');
    setField('find-replacement', 'wert');
    expect(session.searchResults().current).toBe(2);
    fireEvent.click(screen.getByTestId('find-replace'));
    expect(session.text()).toBe('x = 1\ny = x\nz = wert\nprint(x)\n');
  });

  it('the search starts at the cursor, not at the start of the file', () => {
    const session = open(FOUR);
    // The cursor stands in the last line.
    session.goToLine(4);
    render(<Bar />);
    act(() => {
      useFind.getState().open(ID, false);
    });
    setField('find-term', 'x');
    enter('find-term');
    // VS Code: the first result after the cursor is "print(x)".
    expect(session.selection().anchor).toBe(FOUR.indexOf('x)'));
  });

  it('the selected word that became the term is the current result', () => {
    const session = open(FOUR);
    const last = FOUR.indexOf('x)');
    session.restoreSelection(last, last + 1);
    render(<Bar />);
    act(() => {
      useFind.getState().open(ID, false, session.selectedText());
    });
    expect(session.searchResults()).toEqual({ count: 4, current: 3 });
  });

  it('the first Enter shows the first result', () => {
    const session = open(FOUR);
    render(<Bar />);
    act(() => {
      useFind.getState().open(ID, false);
    });
    setField('find-term', 'x');
    enter('find-term');
    expect(session.selection()).toEqual({ anchor: 0, head: 1 });
  });

  it('a regular expression puts its groups into the replacement', () => {
    const session = open('print(a)\nprint(b)\n');
    render(<Bar />);
    act(() => {
      useFind.getState().open(ID, true);
    });
    setField('find-term', 'print\\((\\w+)\\)');
    fireEvent.click(screen.getByTestId('find-regex'));
    setField('find-replacement', 'log($1)');
    fireEvent.click(screen.getByTestId('find-replace-all'));
    expect(session.text()).toBe('log(a)\nlog(b)\n');
  });

  it('closing and opening again keeps the results where the user is', () => {
    const session = open(FOUR);
    render(<Bar />);
    act(() => {
      useFind.getState().open(ID, false);
    });
    setField('find-term', 'x');
    enter('find-term');
    enter('find-term');
    enter('find-term');
    fireEvent.keyDown(screen.getByTestId('find-term'), { key: 'Escape' });
    act(() => {
      useFind.getState().open(ID, false, 'x');
    });
    expect(session.searchResults().current).toBe(2);
  });

  it('replacing by a text that contains the term goes on to the next result', () => {
    const session = open('total = 0\ntotal += x\nprint(total)\n');
    render(<Bar />);
    act(() => {
      useFind.getState().open(ID, true);
    });
    setField('find-term', 'total');
    setField('find-replacement', 'total_sum');
    fireEvent.click(screen.getByTestId('find-replace'));
    fireEvent.click(screen.getByTestId('find-replace'));
    fireEvent.click(screen.getByTestId('find-replace'));
    expect(session.text()).toBe('total_sum = 0\ntotal_sum += x\nprint(total_sum)\n');
  });

  it('the anchors ^ and $ of a regular expression mean lines', () => {
    const session = open('import os\nimport sys\nx = 1;\ny = 2;\n');
    session.search({ term: '^import', replacement: '', caseSensitive: false, wholeWord: false, regex: true });
    expect(session.searchResults().count).toBe(2);
    session.search({ term: ';$', replacement: '', caseSensitive: false, wholeWord: false, regex: true });
    expect(session.searchResults().count).toBe(2);
  });

  it('\\n and \\t in the replacement of a regular expression are a line break and a tab', () => {
    const session = open('a, b\n');
    render(<Bar />);
    act(() => {
      useFind.getState().open(ID, true);
    });
    setField('find-term', ', ');
    fireEvent.click(screen.getByTestId('find-regex'));
    setField('find-replacement', ',\\n');
    fireEvent.click(screen.getByTestId('find-replace-all'));
    expect(session.text()).toBe('a,\nb\n');
  });

  it('goes on from the place the cursor was put to', () => {
    const session = open(FOUR);
    session.search({ term: 'x', replacement: '', caseSensitive: false, wholeWord: false, regex: false });
    session.findNext();
    session.goToLine(3);
    expect(session.searchResults()).toEqual({ count: 4, current: 2 });
    session.findNext();
    expect(session.selection().anchor).toBe(FOUR.indexOf('x\nprint'));
    session.findPrevious();
    expect(session.selection().anchor).toBe(FOUR.indexOf('x\nz'));
  });
});
