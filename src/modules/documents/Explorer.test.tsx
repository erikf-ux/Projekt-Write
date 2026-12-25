import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useLocale } from '@/i18n';
import type { DocumentSummary } from '@/types/generated/DocumentSummary';
import { useMedia } from '@/modules/media/mediaStore';
import { useStructure } from '@/modules/structure/structureStore';
import type { MediaSummary } from '@/types/generated/MediaSummary';
import { copyTitle, Explorer, RECENT_LIMIT } from './Explorer';
import { explorerModel, NO_FILTER } from './explorerRows';
import { useExplorer } from './explorerStore';
import { GALLERY_TAB, mediaTabId, useWorkspace } from './workspaceStore';

function summary(id: string, title: string, extra: Partial<DocumentSummary> = {}): DocumentSummary {
  return {
    id,
    title,
    format: 'md',
    sizeBytes: 0,
    createdAt: '2026-11-04T10:00:00.000Z',
    updatedAt: '2026-11-04T10:00:00.000Z',
    originalName: null,
    favoritedAt: null,
    lastOpenedAt: null,
    archivedAt: null,
    deletedAt: null,
    ...extra,
  };
}

/** A PDF of the library. */
function medium(id: string, title: string): MediaSummary {
  return {
    id,
    title,
    kind: 'pdf',
    originalName: `${title}.pdf`,
    archivedAt: null,
    deletedAt: null,
    favoritedAt: null,
    lastOpenedAt: null,
  } as MediaSummary;
}

const initial = useWorkspace.getState();

function tree() {
  return screen.getByRole('tree');
}

function rowsOf(group: string): string[] {
  return [...tree().querySelectorAll(`[data-group-member="${group}"]`)].map((row) => row.textContent);
}

describe('Explorer', () => {
  beforeEach(() => {
    useLocale.setState({ locale: 'de' });
    useWorkspace.setState({
      documents: [
        summary('a', 'Beta', { lastOpenedAt: '2026-11-04T10:05:00.000Z' }),
        summary('b', 'Alpha', { favoritedAt: '2026-11-04T09:00:00.000Z' }),
        summary('c', 'Gamma', { lastOpenedAt: '2026-11-04T10:06:00.000Z' }),
      ],
      listLoaded: true,
      active: null,
      tabs: [],
      open: {},
    });
  });

  afterEach(() => {
    useWorkspace.setState(initial, true);
    useStructure.getState().reset();
    useMedia.setState({ media: [] });
    useExplorer.getState().reset();
  });

  it('shows favourites, recently used and the documents in no subnet as one tree', () => {
    render(<Explorer onNewDocument={() => undefined} />);
    const groups = within(tree())
      .getAllByRole('treeitem')
      .filter((row) => row.getAttribute('aria-level') === '1');
    expect(groups.map((row) => row.textContent)).toEqual([
      'Favoriten1',
      'Zuletzt verwendet2',
      'Nicht zugeordnet3',
      'Medien0',
      'Archiv0',
      'Papierkorb0',
    ]);
    expect(rowsOf('favorites')).toEqual(['Alpha']);
    expect(rowsOf('recent')).toEqual(['Gamma', 'Beta']);
    expect(rowsOf('unassigned')).toEqual(['Alpha', 'Beta', 'Gamma']);
    const alpha = tree().querySelector<HTMLElement>('[data-group-member="unassigned"][data-document="b"]');
    expect(alpha && within(alpha).getByRole('img', { name: 'Favorit' })).toBeTruthy();
    // One element in several entries.
    expect(tree().querySelectorAll('[data-document="b"]')).toHaveLength(2);
  });

  it('opens and closes entries with the arrow keys and opens documents with Enter', () => {
    const openDocument = vi.fn(() => Promise.resolve(true));
    useWorkspace.setState({ openDocument });
    render(<Explorer onNewDocument={() => undefined} />);
    act(() => {
      tree().focus();
    });
    const key = (name: string) => {
      fireEvent.keyDown(tree(), { key: name });
    };
    // The first row is "Favoriten".
    key('ArrowLeft');
    expect(rowsOf('favorites')).toEqual([]);
    expect(tree().querySelector('[data-group="favorites"]')?.getAttribute('aria-expanded')).toBe('false');
    key('ArrowRight');
    expect(rowsOf('favorites')).toEqual(['Alpha']);
    key('ArrowRight');
    key('Enter');
    expect(openDocument).toHaveBeenCalledWith('b');
    // Left from a document goes to its entry.
    key('ArrowLeft');
    expect(tree().getAttribute('aria-activedescendant')).toBe('pw-explorer-favorites');
  });

  it('selects a row shown from elsewhere once, even when it was hidden, and keeps no claim on the focus', () => {
    act(() => {
      useExplorer.getState().revealRow('unassigned:b');
    });
    const { unmount } = render(<Explorer onNewDocument={() => undefined} />);
    expect(document.activeElement).toBe(tree());
    expect(tree().getAttribute('aria-activedescendant')).toBe('pw-explorer-unassigned-b');
    unmount();
    // The side bar comes back later: whoever writes keeps the focus.
    const text = document.createElement('textarea');
    document.body.append(text);
    text.focus();
    render(<Explorer onNewDocument={() => undefined} />);
    expect(document.activeElement).toBe(text);
    text.remove();
  });

  it('makes copies and favourites from the context menu', () => {
    const copyDocument = vi.fn(() => Promise.resolve('d'));
    const setFavorite = vi.fn(() => Promise.resolve(true));
    useWorkspace.setState({ copyDocument, setFavorite });
    render(<Explorer onNewDocument={() => undefined} />);
    const beta = tree().querySelector('[data-group-member="unassigned"][data-document="a"]');
    if (!beta) {
      throw new Error('no row');
    }
    fireEvent.contextMenu(beta);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Kopie anlegen' }));
    expect(copyDocument).toHaveBeenCalledWith('a', 'Beta (Kopie)');
    fireEvent.contextMenu(beta);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Zu den Favoriten' }));
    expect(setFavorite).toHaveBeenCalledWith('a', true);
  });

  it('shows archived documents only under "Archiv" and deleted ones in the trash', () => {
    const archiveDocument = vi.fn(() => Promise.resolve(true));
    const deleteDocument = vi.fn(() => Promise.resolve(true));
    const restoreDocument = vi.fn(() => Promise.resolve(true));
    const openDocument = vi.fn(() => Promise.resolve(true));
    useWorkspace.setState({
      documents: [
        summary('a', 'Aktiv', { lastOpenedAt: '2026-11-04T10:05:00.000Z' }),
        summary('b', 'Alt', {
          archivedAt: '2026-11-04T09:00:00.000Z',
          favoritedAt: '2026-11-04T09:00:00.000Z',
          lastOpenedAt: '2026-11-04T10:06:00.000Z',
        }),
      ],
      trash: [summary('t', 'Weg', { deletedAt: '2026-11-04T11:00:00.000Z' })],
      archiveDocument,
      deleteDocument,
      restoreDocument,
      openDocument,
    });
    render(<Explorer onNewDocument={() => undefined} />);
    expect(rowsOf('favorites')).toEqual([]);
    expect(rowsOf('recent')).toEqual(['Aktiv']);
    expect(rowsOf('unassigned')).toEqual(['Aktiv']);
    // Archive and trash start closed.
    expect(rowsOf('archive')).toEqual([]);
    const list = tree();
    list.focus();
    fireEvent.click(within(list).getByText('Archiv'));
    fireEvent.click(within(list).getByText('Papierkorb'));
    expect(rowsOf('archive')).toEqual(['Alt']);
    expect(rowsOf('trash')).toEqual(['Weg']);

    // A document in the trash does not open; its menu restores it.
    const trashed = list.querySelector<HTMLElement>('[data-group-member="trash"][data-document="t"]');
    expect(trashed?.getAttribute('title')).toContain('Im Papierkorb seit');
    fireEvent.click(trashed as HTMLElement);
    expect(openDocument).not.toHaveBeenCalled();
    fireEvent.contextMenu(trashed as HTMLElement);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Wiederherstellen (Stufe 3)' }));
    expect(restoreDocument).toHaveBeenCalledWith('t');

    // Del moves the selected document to the trash; the menu archives.
    const active = list.querySelector<HTMLElement>('[data-group-member="unassigned"][data-document="a"]');
    fireEvent.contextMenu(active as HTMLElement);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Archivieren' }));
    expect(archiveDocument).toHaveBeenCalledWith('a', true);
    fireEvent.keyDown(list, { key: 'Delete' });
    expect(deleteDocument).toHaveBeenCalledWith('a');
  });

  const row = (selector: string) => tree().querySelector<HTMLElement>(selector);
  const selectedKey = () => tree().getAttribute('aria-activedescendant');
  const key = (name: string, extra: Record<string, unknown> = {}) => {
    fireEvent.keyDown(tree(), { key: name, ...extra });
  };

  it('keeps the place in the tree when a medium or a view opens', () => {
    useMedia.setState({ media: [medium('p1', 'Plan'), medium('p2', 'Skizze')] });
    useExplorer.getState().toggleGroup('unassigned', false);
    const tab = mediaTabId('p1');
    useExplorer.getState().toggleGroup('media', true);
    render(<Explorer onNewDocument={() => undefined} />);
    fireEvent.click(row('[data-media="p1"]') as HTMLElement);
    act(() => {
      useWorkspace.setState({ active: tab, views: { [tab]: { kind: 'media', mediaId: 'p1', page: null } } });
    });
    expect(selectedKey()).toBe('pw-explorer-media-m-p1');
    expect(useExplorer.getState().collapsed.has('unassigned')).toBe(true);
    key('ArrowDown');
    expect(selectedKey()).toBe('pw-explorer-media-m-p2');
    // The gallery and the mesh have no row: nothing moves.
    act(() => {
      useWorkspace.setState({ active: GALLERY_TAB, views: { [GALLERY_TAB]: { kind: 'gallery' } } });
    });
    expect(selectedKey()).toBe('pw-explorer-media-m-p2');
    expect(useExplorer.getState().collapsed.has('unassigned')).toBe(true);
  });

  it('stays at the same place when the selected element goes away', () => {
    render(<Explorer onNewDocument={() => undefined} />);
    fireEvent.contextMenu(row('[data-group-member="unassigned"][data-document="a"]') as HTMLElement);
    key('Escape');
    act(() => {
      useWorkspace.setState((state) => ({ documents: state.documents.filter((entry) => entry.id !== 'a') }));
    });
    // The next one, as in every file manager; not the top of the tree.
    expect(selectedKey()).toBe('pw-explorer-unassigned-c');
    // Closing the entry around the selection selects the entry.
    act(() => {
      useExplorer.getState().toggleGroup('unassigned', false);
    });
    expect(selectedKey()).toBe('pw-explorer-unassigned');
  });

  it('shows the field for renaming also for a filtered or archived document', () => {
    const { rerender } = render(<Explorer onNewDocument={() => undefined} />);
    act(() => {
      useExplorer.getState().showFilter(true);
      useExplorer.getState().setFilterText('Gamma');
    });
    act(() => {
      useWorkspace.getState().setRenaming('a');
    });
    expect(screen.getByTestId<HTMLInputElement>('explorer-rename').value).toBe('Beta');
    act(() => {
      useWorkspace.setState({
        renaming: null,
        documents: [summary('x', 'Alt', { archivedAt: '2026-11-04T09:00:00.000Z' })],
      });
    });
    rerender(<Explorer onNewDocument={() => undefined} />);
    act(() => {
      useWorkspace.getState().setRenaming('x');
    });
    expect(screen.getByTestId<HTMLInputElement>('explorer-rename').value).toBe('Alt');
  });

  it('opens nothing when the field for renaming is clicked, and closes it when renaming fails', async () => {
    const openDocument = vi.fn(() => Promise.resolve(true));
    const rename = vi.fn(() => Promise.resolve(false));
    useWorkspace.setState({ openDocument, rename });
    render(<Explorer onNewDocument={() => undefined} />);
    act(() => {
      useWorkspace.getState().setRenaming('a');
    });
    const input = screen.getByTestId('explorer-rename');
    fireEvent.click(input);
    expect(openDocument).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { value: 'Neu' } });
    await act(async () => {
      fireEvent.keyDown(input, { key: 'Enter' });
      await Promise.resolve();
    });
    expect(rename).toHaveBeenCalledWith('a', 'Neu');
    // Left open, it would take every key from the tree.
    expect(screen.queryByTestId('explorer-rename')).toBeNull();
  });

  it('goes to the next entry that starts with the typed letters', () => {
    useWorkspace.setState({
      documents: [
        summary('a', 'Übung'),
        summary('b', 'Kapitel 1'),
        summary('c', 'Kapitel 2'),
        summary('d', 'Karte'),
      ],
    });
    render(<Explorer onNewDocument={() => undefined} />);
    act(() => {
      tree().focus();
    });
    key('k');
    expect(selectedKey()).toBe('pw-explorer-unassigned-b');
    key('a');
    key('r');
    expect(selectedKey()).toBe('pw-explorer-unassigned-d');
    // Another key in between starts over.
    key('Home');
    key('ü');
    expect(selectedKey()).toBe('pw-explorer-unassigned-a');
    key('Home');
    key('k');
    key('k');
    expect(selectedKey()).toBe('pw-explorer-unassigned-c');
    // A shortcut is no typing.
    key('n', { ctrlKey: true });
    expect(selectedKey()).toBe('pw-explorer-unassigned-c');
  });

  it('shows a requested row although the filter hides it', () => {
    render(<Explorer onNewDocument={() => undefined} />);
    act(() => {
      useExplorer.getState().showFilter(true);
      useExplorer.getState().setFilterText('Gamma');
    });
    act(() => {
      useExplorer.getState().revealRow('unassigned:a');
    });
    expect(selectedKey()).toBe('pw-explorer-unassigned-a');
    expect(useExplorer.getState().filter).toEqual(NO_FILTER);
  });

  it('drops a deleted tag from the filter', () => {
    const tag = { id: 't1', name: 'Entwurf', createdAt: '', updatedAt: '' };
    useStructure.setState({ loaded: true, tags: [tag], byElement: { a: { subnetIds: [], tagIds: ['t1'] } } });
    render(<Explorer onNewDocument={() => undefined} />);
    act(() => {
      useExplorer.getState().showFilter(true);
      useExplorer.getState().toggleFilterTag('t1');
    });
    expect(rowsOf('unassigned')).toEqual(['Beta']);
    act(() => {
      useStructure.setState({ tags: [], byElement: {} });
    });
    expect(rowsOf('unassigned')).toEqual(['Alpha', 'Beta', 'Gamma']);
  });

  it('says the kind of an element and its full title', () => {
    useMedia.setState({ media: [medium('p1', 'Plan')] });
    useExplorer.getState().toggleGroup('media', true);
    render(<Explorer onNewDocument={() => undefined} />);
    expect(row('[data-media="p1"]')?.getAttribute('aria-description')).toBe('PDF');
    expect(row('[data-document="a"]')?.getAttribute('aria-description')).toBe('Markdown (.md)');
    // Long titles are cut: the tooltip has all of it.
    expect(row('[data-document="a"]')?.getAttribute('title')).toBe('Beta');
  });

  it('lists the most recently opened documents only', () => {
    const many = Array.from({ length: RECENT_LIMIT + 3 }, (_, index) =>
      summary(`d${String(index)}`, `D${String(index)}`, {
        lastOpenedAt: `2026-11-04T10:${String(index).padStart(2, '0')}:00.000Z`,
      }),
    );
    const { recent } = explorerModel({
      documents: many,
      trash: [],
      recentFiles: [],
      subnets: [],
      placements: {},
      filter: NO_FILTER,
      locale: 'de',
    });
    expect(recent).toHaveLength(RECENT_LIMIT);
    expect(recent[0]?.kind === 'document' && recent[0].document.id).toBe(`d${String(RECENT_LIMIT + 2)}`);
    expect(copyTitle('x'.repeat(300), ' (Kopie)')).toHaveLength(300);
    // An emoji at the cut stays whole or goes.
    expect(copyTitle(`${'x'.repeat(291)}😀😀`, ' (Kopie)')).toBe(`${'x'.repeat(291)} (Kopie)`);
  });
});
