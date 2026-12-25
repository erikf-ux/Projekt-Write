/**
 * Where a search starts, what "Ersetzen" changes, and which editor the find
 * bar talks to. The same rule in code: `../code/codeFind.test.tsx`.
 */
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { useLocale } from '@/i18n';
import { useWorkspace, type OpenDocument } from '@/modules/documents/workspaceStore';
import { DocumentEditor } from '../DocumentEditor';
import { closeAllSessions, getSession } from '../session';
import { useFind } from './findStore';

const TEXT = 'Haus eins\n\nHaus zwei\n\nHaus drei\n\nHaus vier\n';

function document(text: string, extra: Partial<OpenDocument> = {}): OpenDocument {
  return {
    id: 'a',
    title: 'a',
    format: 'md',
    loadedText: text,
    savedText: text,
    revision: 0,
    state: 'saved',
    error: null,
    losses: [],
    view: 'rich',
    viewIssues: [],
    loaded: true,
    readOnly: false,
    generation: 0,
    external: null,
    ...extra,
  };
}

function Harness() {
  const tabs = useWorkspace((state) => state.tabs);
  const open = useWorkspace((state) => state.open);
  const active = useWorkspace((state) => state.active);
  return (
    <DocumentEditor
      tabs={tabs}
      open={open}
      active={active}
      tabElementId={(id) => `tab-${id}`}
      limitLineWidth={false}
      focusMode={false}
      readOnly={false}
      onNewDocument={null}
    />
  );
}

function setup(text = TEXT, extra: Partial<OpenDocument> = {}) {
  useWorkspace.setState({ tabs: ['a'], active: 'a', open: { a: document(text, extra) } });
  render(<Harness />);
}

function editor() {
  const session = getSession('a');
  if (!session) {
    throw new Error('no session');
  }
  return session.editor;
}

/** Selects the first text `needle` of the document. */
function select(needle: string, length = needle.length) {
  let from = -1;
  editor().state.doc.descendants((node, position) => {
    if (from === -1 && node.isText && node.text?.includes(needle)) {
      from = position + node.text.indexOf(needle);
    }
    return from === -1;
  });
  act(() => {
    editor().commands.setTextSelection({ from, to: from + length });
  });
}

describe('where a search starts', () => {
  beforeEach(() => {
    useLocale.setState({ locale: 'de' });
  });

  afterEach(() => {
    closeAllSessions();
    useFind.setState({ bars: {} });
    useWorkspace.setState({ tabs: [], active: null, open: {} });
  });

  it('starts at the cursor, not at the top of the document', () => {
    setup();
    select('drei', 0);
    act(() => {
      useFind.getState().open('a', false);
    });
    fireEvent.change(screen.getByTestId('find-term'), { target: { value: 'Haus' } });
    // The cursor stands behind the third hit: the next one is the fourth.
    expect(screen.getByTestId('find-count')).toHaveTextContent('4 von 4');
  });

  it('goes to the first hit with Enter, not past it', () => {
    setup();
    act(() => {
      useFind.getState().open('a', false);
    });
    const field = screen.getByTestId('find-term');
    fireEvent.change(field, { target: { value: 'Haus' } });
    fireEvent.keyDown(field, { key: 'Enter' });
    const { from, to } = editor().state.selection;
    expect(editor().state.doc.textBetween(from, to + 5)).toBe('Haus eins');
  });

  it('replaces the selected word, not the first hit of the document', () => {
    setup();
    select('Haus drei', 4);
    act(() => {
      // Ctrl+H with a selected word: the word becomes the term.
      useFind.getState().open('a', true, 'Haus');
    });
    const field = screen.getByTestId('find-replacement');
    fireEvent.change(field, { target: { value: 'Hof' } });
    fireEvent.keyDown(field, { key: 'Enter' });
    expect(getSession('a')?.text()).toBe('Haus eins\n\nHaus zwei\n\nHof drei\n\nHaus vier\n');
  });

  it('keeps the chosen hit while the replacement is typed', () => {
    setup();
    act(() => {
      useFind.getState().open('a', true);
    });
    const field = screen.getByTestId('find-term');
    fireEvent.change(field, { target: { value: 'Haus' } });
    // "Weiter" until the third hit is selected, then the replacement is written.
    while (!screen.getByTestId('find-count').textContent.startsWith('3 ')) {
      fireEvent.click(screen.getByTestId('find-next'));
    }
    fireEvent.change(screen.getByTestId('find-replacement'), { target: { value: 'Hof' } });
    expect.soft(screen.getByTestId('find-count')).toHaveTextContent('3 von 4');
    fireEvent.click(screen.getByTestId('find-replace'));
    expect(getSession('a')?.text()).toBe('Haus eins\n\nHaus zwei\n\nHof drei\n\nHaus vier\n');
  });

  it('goes on from the place the cursor was put to', () => {
    setup();
    act(() => {
      useFind.getState().open('a', false);
    });
    const field = screen.getByTestId('find-term');
    fireEvent.change(field, { target: { value: 'Haus' } });
    fireEvent.keyDown(field, { key: 'Enter' });
    select('drei', 0);
    expect(screen.getByTestId('find-count')).toHaveTextContent('4 von 4');
    fireEvent.keyDown(field, { key: 'Enter' });
    const { from, to } = editor().state.selection;
    expect(editor().state.doc.textBetween(from, to + 5)).toBe('Haus vier');
  });

  it('leaves the paragraph when its only word is replaced by nothing', () => {
    setup('Haus\n\nEnde\n');
    act(() => {
      useFind.getState().open('a', true, 'Haus');
    });
    fireEvent.click(screen.getByTestId('find-replace-all'));
    expect(editor().state.doc.childCount).toBe(2);
  });

  it('replaces every hit across formatting and line breaks in one step', () => {
    setup('eins **eins** eins  \neins\n\neins\n');
    act(() => {
      useFind.getState().open('a', true, 'eins');
    });
    fireEvent.change(screen.getByTestId('find-replacement'), { target: { value: 'zwei' } });
    fireEvent.click(screen.getByTestId('find-replace-all'));
    expect(editor().getText()).toBe('zwei zwei zwei\nzwei\n\nzwei');
    expect(getSession('a')?.text()).toContain('**zwei**');
    act(() => {
      editor().commands.undo();
    });
    expect(editor().getText()).toBe('eins eins eins\neins\n\neins');
  });

  it('still finds after the tab was loaded again', () => {
    setup();
    act(() => {
      useFind.getState().open('a', false);
    });
    fireEvent.change(screen.getByTestId('find-term'), { target: { value: 'Haus' } });
    expect(screen.getByTestId('find-count')).toHaveTextContent('von 4');
    // "Neu laden", a restored version or a conversion starts the editor anew.
    act(() => {
      closeAllSessions();
      useWorkspace.setState({ open: { a: document('Haus neu\n', { generation: 1, revision: 1 }) } });
    });
    expect(getSession('a')?.text()).toBe('Haus neu\n');
    expect(screen.getByTestId('find-count')).toHaveTextContent('von 1');
    expect(getSession('a')?.searchResults().count).toBe(1);
  });

  it('does not change a read-only document with Enter in the replacement field', () => {
    setup(TEXT, { readOnly: true });
    act(() => {
      useFind.getState().open('a', true, 'Haus');
    });
    const field = screen.getByTestId('find-replacement');
    fireEvent.change(field, { target: { value: 'Hof' } });
    expect(screen.getByTestId('find-replace')).toBeDisabled();
    fireEvent.keyDown(field, { key: 'Enter' });
    expect(getSession('a')?.text()).toBe(TEXT);
  });

  it('puts the groups of a regular expression into the replacement', () => {
    setup('Müller, Anna und Meier, Ben\n');
    act(() => {
      useFind.getState().open('a', true);
    });
    fireEvent.click(screen.getByTestId('find-regex'));
    fireEvent.change(screen.getByTestId('find-term'), { target: { value: '(\\p{L}+), (\\p{L}+)' } });
    fireEvent.change(screen.getByTestId('find-replacement'), { target: { value: '$2 $1' } });
    fireEvent.click(screen.getByTestId('find-replace-all'));
    expect(getSession('a')?.text()).toBe('Anna Müller und Ben Meier\n');
  });

  it.each([
    ['$$1 $&', '$1 ab'],
    ['$2$9', 'b$9'],
    ['$12', 'a2'],
    ['\\n', '\\n'],
  ])('writes the replacement %s as %s', (replacement, expected) => {
    setup('ab\n');
    act(() => {
      useFind.getState().open('a', true);
    });
    fireEvent.click(screen.getByTestId('find-regex'));
    fireEvent.change(screen.getByTestId('find-term'), { target: { value: '(a)(b)' } });
    fireEvent.change(screen.getByTestId('find-replacement'), { target: { value: replacement } });
    fireEvent.click(screen.getByTestId('find-replace'));
    expect(editor().getText()).toBe(expected);
  });
});
