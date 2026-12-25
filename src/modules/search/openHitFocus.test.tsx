/** Second review: a hit whose word is only in the title or in a tag. */
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useWorkspace } from '@/modules/documents/workspaceStore';
import { FindBar } from '@/modules/editor/find/FindBar';
import { useFind } from '@/modules/editor/find/findStore';
import { closeAllSessions, openSession } from '@/modules/editor/session';
import type { SearchHit } from '@/types/generated/SearchHit';
import { openHit } from './openHit';

const HIT = {
  kind: 'document',
  id: 'd',
  title: 'Entwurf',
  snippet: [{ text: 'Entwurf', hit: true }],
  deleted: false,
  archived: false,
} as unknown as SearchHit;

function Tab() {
  const state = useFind((store) => store.bars['d']);
  return state ? <FindBar id="d" state={state} view="rich" readOnly={false} /> : null;
}

describe('a hit in the title only', () => {
  const initial = useWorkspace.getState();

  beforeEach(() => {
    useWorkspace.setState({
      openDocument: () => Promise.resolve(true),
      open: { d: { loaded: true } as never },
    });
  });

  afterEach(() => {
    cleanup();
    closeAllSessions();
    useWorkspace.setState(initial, true);
    useFind.setState({ bars: {} });
  });

  async function opened() {
    const session = openSession({
      id: 'd',
      format: 'md',
      text: 'Hallo Welt\n',
      label: 'Test',
      editable: true,
      onChange: () => undefined,
      onBlur: () => undefined,
    });
    document.body.append(session.root);
    render(<Tab />);
    // Opening the document put the cursor into its text.
    session.editor.view.dom.focus();
    await act(async () => {
      await openHit(HIT);
    });
    expect(screen.queryByTestId('find-bar')).toBeNull();
    return session;
  }

  it('leaves the keyboard in the text, not on the page', async () => {
    const session = await opened();
    // The editor takes the focus with the next frame.
    await vi.waitFor(() => {
      expect(document.activeElement).toBe(session.editor.view.dom);
    });
  });

  it('leaves no search behind that marks what is typed later', async () => {
    const session = await opened();
    session.editor.commands.insertContentAt(1, 'Entwurf ');
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(session.root.querySelectorAll('[class*="find-and-replace-result"]')).toHaveLength(0);
  });
});
