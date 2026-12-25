/** Second review: a field for renaming that was left with a shortcut. */
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { DocumentSummary } from '@/types/generated/DocumentSummary';
import { Explorer } from './Explorer';
import { useExplorer } from './explorerStore';
import { useWorkspace } from './workspaceStore';

const summary = (id: string, title: string): DocumentSummary => ({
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
});

describe('renaming, then another tab with Ctrl+Tab', () => {
  const initial = useWorkspace.getState();

  afterEach(() => {
    cleanup();
    useWorkspace.setState(initial, true);
    useExplorer.getState().reset();
    document.body.replaceChildren();
  });

  it('does not take the focus from the text when the first tab comes back', () => {
    useWorkspace.setState({
      documents: [summary('a', 'Alpha'), summary('b', 'Beta')],
      listLoaded: true,
      active: 'a',
      tabs: ['a', 'b'],
      open: {},
    });
    render(<Explorer onNewDocument={() => undefined} />);
    act(() => {
      useWorkspace.getState().setRenaming('a');
    });
    expect(document.activeElement?.tagName).toBe('INPUT');
    act(() => {
      useWorkspace.setState({ active: 'b' });
    });
    const text = document.createElement('textarea');
    document.body.append(text);
    text.focus();
    act(() => {
      useWorkspace.setState({ active: 'a' });
    });
    expect(screen.getByRole('tree').querySelector('input')).toBeNull();
    expect(document.activeElement).toBe(text);
  });
});
