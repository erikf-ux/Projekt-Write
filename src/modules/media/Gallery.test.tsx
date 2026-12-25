import { clearMocks, mockIPC } from '@tauri-apps/api/mocks';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { useLocale } from '@/i18n';
import type { MediaSummary } from '@/types/generated/MediaSummary';
import { Gallery } from './Gallery';
import { useMedia } from './mediaStore';

function medium(id: string, title: string): MediaSummary {
  return {
    id,
    title,
    kind: 'attachment',
    mimeType: 'text/csv',
    originalName: `${id}.csv`,
    importFolder: '',
    description: '',
    sizeBytes: 10,
    width: null,
    height: null,
    pageCount: null,
    createdAt: '2026-12-01T10:00:00.000Z',
    updatedAt: '2026-12-01T10:00:00.000Z',
    favoritedAt: null,
    archivedAt: null,
    deletedAt: null,
    lastOpenedAt: null,
  };
}

let deleted: string[];

beforeEach(() => {
  useLocale.getState().setLocale('de');
  deleted = [];
  mockIPC((command, args) => {
    if (command === 'media_delete') {
      const { id } = (args as { request?: { id: string }; id?: string }).request ?? (args as { id: string });
      deleted.push(id);
      return { ...useMedia.getState().media.find((entry) => entry.id === id), deletedAt: '2026-12-02' };
    }
    return { undo: null, redo: null };
  });
  useMedia.setState({
    loaded: true,
    media: [medium('a', 'Ahorn'), medium('b', 'Birke'), medium('c', 'Buche')],
  });
});
afterEach(() => {
  clearMocks();
  useMedia.getState().reset();
});

const tiles = () => screen.getAllByRole('option').map((tile) => tile.getAttribute('data-media'));
const selected = () => screen.getByRole('option', { selected: true }).getAttribute('data-media');

describe('the menu of a tile', () => {
  it('opens for the tile that was clicked, which is selected', async () => {
    render(<Gallery hidden={false} />);
    fireEvent.contextMenu(screen.getByRole('option', { name: /Birke/ }), { clientX: 10, clientY: 10 });
    expect(selected()).toBe('b');
    expect(screen.getByRole('menu', { name: 'Birke' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('menuitem', { name: /In den Papierkorb/ }));
    await waitFor(() => {
      expect(tiles()).toEqual(['a', 'c']);
    });
    expect(deleted).toEqual(['b']);
  });

  it('opens from the keyboard, and Delete moves the tile to the trash', async () => {
    render(<Gallery hidden={false} />);
    const list = screen.getByTestId('gallery-list');
    fireEvent.keyDown(list, { key: 'End' });
    fireEvent.keyDown(list, { key: 'F10', shiftKey: true });
    expect(screen.getByRole('menu', { name: 'Buche' })).toBeInTheDocument();
    fireEvent.keyDown(list, { key: 'Delete' });
    await waitFor(() => {
      expect(tiles()).toEqual(['a', 'b']);
    });
    expect(selected()).toBe('b');
  });
});
