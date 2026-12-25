/**
 * A selection of several table cells is a selection of all of them (AI
 * assistant, search term, statistics, links, context menu), and everything
 * selected counts like the whole document.
 */
import type { Editor } from '@tiptap/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useWorkspace } from '@/modules/documents/workspaceStore';
import { closeEditorMenu, openEditorMenuAt } from './EditorMenu';
import { removeLink, selectedLink, setLink } from './schema/linkEditing';
import { closeAllSessions, openSession, type EditorSession } from './session';
import { useStatistics } from './statisticsStore';

const TABLE = '| Name | Note |\n| --- | --- |\n| Anna Kim | sehr gut |\n| Ben | gut |\n';

function open(text: string): EditorSession {
  const session = openSession({
    id: 'a',
    format: 'md',
    text,
    label: 'a',
    editable: true,
    onChange: () => undefined,
    onBlur: () => undefined,
  });
  document.body.append(session.root);
  return session;
}

function cells(editor: Editor): number[] {
  const found: number[] = [];
  editor.state.doc.descendants((node, position) => {
    if (node.type.name === 'tableCell') {
      found.push(position);
    }
  });
  return found;
}

/** Selects the four body cells, as dragging from the first to the last does. */
function selectBody(session: EditorSession): void {
  const [first, , , last] = cells(session.editor);
  session.editor.commands.setCellSelection({ anchorCell: first ?? 0, headCell: last ?? 0 });
}

describe('several selected table cells', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    closeEditorMenu();
    closeAllSessions();
    useWorkspace.setState({ tabs: [], active: null, open: {} });
  });

  it('give their whole text by rows (AI assistant)', () => {
    const session = open(TABLE);
    selectBody(session);
    expect(session.selectedText()).toBe('Anna Kim\tsehr gut\nBen\tgut\n');
  });

  it('are no search term, a single cell is one', () => {
    const session = open(TABLE);
    const [first, second] = cells(session.editor);
    session.editor.commands.setCellSelection({ anchorCell: first ?? 0, headCell: second ?? 0 });
    expect(session.selectedText()).toBe('Anna Kim\tsehr gut\n');
    session.editor.commands.setCellSelection({ anchorCell: first ?? 0, headCell: first ?? 0 });
    expect(session.selectedText()).toBe('Anna Kim');
  });

  it('become a link and lose it all together', () => {
    const session = open(TABLE);
    selectBody(session);
    const { view } = session.editor;
    view.dispatch(setLink(view.state, 'a.md'));
    expect(session.text()).toMatch(
      /\[Anna Kim\]\(a\.md\) \| \[sehr gut\]\(a\.md\) .*\n.*\[Ben\]\(a\.md\) +\| \[gut\]\(a\.md\)/,
    );
    // The cursor stands behind the last cell: typing replaces nothing.
    expect(view.state.selection.empty).toBe(true);
    expect(view.state.selection.$from.parent.textContent).toBe('gut');
    selectBody(session);
    expect(selectedLink(view.state)).toBe('a.md');
    view.dispatch(removeLink(view.state));
    expect(session.text()).not.toContain('a.md');
  });

  it('are counted all', () => {
    const session = open(TABLE);
    selectBody(session);
    session.updateStatistics();
    expect(useStatistics.getState().byDocument['a']?.selection?.words).toBe(6);
  });

  it('stay selected on a right click into one of them', () => {
    const session = open(TABLE);
    selectBody(session);
    const [first] = cells(session.editor);
    // The click hits the first selected cell.
    vi.spyOn(session.editor.view, 'posAtCoords').mockReturnValue({
      pos: (first ?? 0) + 3,
      inside: (first ?? 0) + 1,
    });
    openEditorMenuAt('a', 10, 10, null);
    expect(session.editor.state.selection.constructor.name).toBe('CellSelection');
  });
});

describe('a hard line break in the selection', () => {
  it('separates its lines', () => {
    const session = open('eins\\\nzwei\n');
    session.editor.commands.selectAll();
    expect(session.selectedText()).toBe('eins\nzwei');
    closeAllSessions();
  });
});

describe('everything selected', () => {
  beforeEach(() => {
    vi.useRealTimers();
  });

  afterEach(() => {
    closeAllSessions();
  });

  it('counts like the document, footnotes too', () => {
    const session = open('Ein Satz[^1] hier.\n\n[^1]: Die Note hat fünf Wörter.\n');
    session.editor.commands.selectAll();
    session.updateStatistics();
    const statistics = useStatistics.getState().byDocument['a'];
    expect(statistics?.selection).toEqual(statistics?.document);
  });
});
