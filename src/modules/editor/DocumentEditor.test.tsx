import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { useLocale } from '@/i18n';
import { useWorkspace, type OpenDocument } from '@/modules/documents/workspaceStore';
import { DocumentEditor } from './DocumentEditor';
import { closeAllSessions, focusTextSession, getSession, getTextSession } from './session';
import { getCodeSession } from './code/codeSurface';

function openDocument(
  id: string,
  format: 'md' | 'txt' | 'pwrite',
  text: string,
  extra: Partial<OpenDocument> = {},
): OpenDocument {
  return {
    id,
    title: `Titel ${id}`,
    format,
    loadedText: text,
    savedText: text,
    revision: 0,
    state: 'saved',
    error: null,
    losses: [],
    view: format === 'txt' ? 'plain' : 'rich',
    viewIssues: [],
    loaded: true,
    readOnly: false,
    generation: 0,
    external: null,
    ...extra,
  };
}

/** The editor as the workbench shows it: following the store. */
function Harness({ active }: { active: string }) {
  const tabs = useWorkspace((state) => state.tabs);
  const open = useWorkspace((state) => state.open);
  return (
    <DocumentEditor
      tabs={tabs}
      open={open}
      active={active}
      tabElementId={(id) => `tab-${id}`}
      limitLineWidth
      focusMode={false}
      readOnly={false}
      onNewDocument={null}
    />
  );
}

function renderEditor(documents: OpenDocument[], active: string) {
  const open = Object.fromEntries(documents.map((document) => [document.id, document]));
  useWorkspace.setState({ tabs: documents.map((document) => document.id), active, open });
  return render(<Harness active={active} />);
}

describe('DocumentEditor', () => {
  beforeEach(() => {
    useLocale.setState({ locale: 'de' });
  });

  afterEach(() => {
    closeAllSessions();
    useWorkspace.setState({ tabs: [], active: null, open: {} });
  });

  it('takes the focus that was asked for before the writing surface was there', async () => {
    // As after a conversion, which replaces the surface.
    focusTextSession('a');
    renderEditor([openDocument('a', 'txt', 'Zeile'), openDocument('b', 'txt', 'Zwei')], 'a');
    await waitFor(() => {
      expect(screen.getByRole('textbox')).toHaveFocus();
    });
  });

  it('shows rich text for Markdown and plain text for .txt, one panel per tab', () => {
    const documents = [
      openDocument('a', 'md', '# Titel\n\nText.\n'),
      openDocument('b', 'txt', 'Zeile\n\tTab\n'),
    ];
    const { rerender } = renderEditor(documents, 'a');
    // A tab behind the active one gets its writing surface when first shown (ADR 0036).
    expect(screen.getAllByRole('tabpanel', { hidden: true })).toHaveLength(2);
    expect(screen.getAllByTestId('editor')).toHaveLength(1);
    expect(getSession('b')).toBeUndefined();
    expect(screen.getAllByRole('tabpanel', { hidden: true })[1]).not.toBeVisible();

    rerender(<Harness active="b" />);
    rerender(<Harness active="a" />);
    // Shown once, it keeps its surface (and its undo history).
    const surfaces = screen.getAllByTestId('editor');
    expect(surfaces).toHaveLength(2);
    expect(surfaces[0]).toHaveAttribute('aria-label', 'Schreibfläche: Titel a');
    expect(surfaces[0]).toHaveAttribute('data-view', 'rich');
    expect(surfaces[1]).toHaveAttribute('data-view', 'plain');
    expect(getSession('b')?.text()).toBe('Zeile\n\tTab\n');
  });

  it('names why a Markdown document opened in the source view', () => {
    renderEditor([openDocument('a', 'md', '**`a`** ~~b\\😀 c~~\n')], 'a');
    expect(useWorkspace.getState().open['a']?.view).toBe('source');
    expect(screen.getByTestId('view-issues')).toHaveTextContent(
      'Absatz 1 käme beim Speichern verändert zurück.',
    );
  });

  it('says that a rich text it cannot show is read-only', () => {
    renderEditor([openDocument('a', 'pwrite', '{"type":"doc","content":[{"type":"zeichnung"}]}')], 'a');
    expect(screen.getByTestId('unreadable-note')).toHaveTextContent('Sie ist schreibgeschützt');
    expect(screen.queryByTestId('view-issues')).toBeNull();
    expect(screen.getByTestId('editor')).toHaveAttribute('contenteditable', 'false');
  });

  it('warns before losses and offers to save anyway or cancel', () => {
    const losses = [{ kind: 'tableMergedCells' as const, block: 0, excerpt: 'Kopf' }];
    renderEditor([openDocument('a', 'md', 'Text\n', { state: 'blocked', losses })], 'a');
    const warning = screen.getByTestId('loss-warning');
    expect(warning).toHaveTextContent('Verbundene Tabellenzellen – „Kopf“');
    act(() => {
      fireEvent.click(screen.getByRole('button', { name: 'Abbrechen' }));
    });
    expect(useWorkspace.getState().open['a']?.losses).toEqual([]);
  });

  // ADR 0044: a code file gets CodeMirror, loaded with its first tab.
  it('shows a code file in the code editor, without sheet and language check', async () => {
    const code = openDocument('ext:py', 'txt', 'def f():\n    return 1\n', {
      title: 'rechner.py',
      external: {
        fileId: 'py',
        name: 'rechner.py',
        folder: 'C:\\Projekte',
        language: 'python',
        encoding: 'utf8',
        lineEnding: 'lf',
        savedEncoding: 'utf8',
        savedLineEnding: 'lf',
        mixedLineEndings: false,
        fileReadOnly: false,
        outside: null,
        outsideDeferred: false,
        differsFromFile: false,
      },
    });
    const { container } = renderEditor([code], 'ext:py');
    const editor = await screen.findByTestId('code-editor');
    expect(editor).toHaveAttribute('aria-label', 'Schreibfläche: rechner.py');
    expect(editor).toHaveAttribute('spellcheck', 'false');
    expect(getSession('ext:py')).toBeUndefined();
    const session = getCodeSession('ext:py');
    expect(session?.text()).toBe('def f():\n    return 1\n');
    expect(getTextSession('ext:py')).toBe(session);
    expect(container.querySelector('[data-code="python"]')).toHaveAttribute('data-surface', 'none');
    expect(container.querySelector('.pw-check-spelling')).toBeNull();
    await waitFor(() => {
      expect(useWorkspace.getState().open['ext:py']?.view).toBe('plain');
    });
  });
});
