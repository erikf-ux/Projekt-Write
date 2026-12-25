import { clearMocks, mockIPC } from '@tauri-apps/api/mocks';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { useWorkspace, type OpenDocument } from '@/modules/documents/workspaceStore';
import { useUi } from '@/modules/settings/uiStore';
import type { DocumentSummary } from '@/types/generated/DocumentSummary';
import { linkKind, linkedDocument, openLink, resolveRelativeLink } from './links';

const ID_A = '1f8a9a4e-6c39-4d6b-9b7e-6c0f5d2a1b3c';
const ID_B = '2f8a9a4e-6c39-4d6b-9b7e-6c0f5d2a1b3c';
const ID_C = '3f8a9a4e-6c39-4d6b-9b7e-6c0f5d2a1b3c';

function summary(id: string, title: string, originalName: string | null = null): DocumentSummary {
  return {
    id,
    title,
    format: 'md',
    sizeBytes: 0,
    createdAt: '2026-11-03T10:00:00.000Z',
    updatedAt: '2026-11-03T10:00:00.000Z',
    originalName,
    favoritedAt: null,
    lastOpenedAt: null,
    archivedAt: null,
    deletedAt: null,
  };
}

function opened(id: string, state: OpenDocument['state'] = 'saved'): OpenDocument {
  return {
    id,
    title: id,
    format: 'md',
    loadedText: '',
    savedText: '',
    revision: 0,
    state,
    error: null,
    losses: [],
    view: 'rich',
    viewIssues: [],
    loaded: true,
    readOnly: false,
    generation: 0,
    external: null,
  };
}

describe('links of the writing surface (ADR 0032)', () => {
  it('tells internal, relative, media, web and anchor links apart', () => {
    expect(linkKind(`pwrite://${ID_A}`)).toBe('internal');
    expect(linkKind('pwmedia://0b5a4a8e-3f0e-4d39-9f7e-6c1f2a7a1d11')).toBe('media');
    expect(linkKind('https://example.org/x')).toBe('web');
    expect(linkKind('MAILTO:a@b.de')).toBe('web');
    expect(linkKind('kapitel-2.md')).toBe('relative');
    expect(linkKind('../notizen/Plan%20B.md#teil')).toBe('relative');
    expect(linkKind('#teil')).toBe('anchor');
    expect(linkKind('javascript:alert(1)')).toBe('other');
    expect(linkKind('file:///etc/passwd')).toBe('other');
    expect(linkKind('//example.org')).toBe('other');
  });

  it('resolves relative links by imported file name, then by title, only when unique', () => {
    const documents = [
      summary(ID_A, 'Kapitel 2', 'kapitel-2.md'),
      summary(ID_B, 'Plan B'),
      summary(ID_C, 'Doppelt'),
      summary('4f8a9a4e-6c39-4d6b-9b7e-6c0f5d2a1b3c', 'doppelt'),
    ];
    expect(resolveRelativeLink('kapitel-2.md', documents)).toBe(ID_A);
    expect(resolveRelativeLink('./texte/KAPITEL-2.md?x=1#oben', documents)).toBe(ID_A);
    expect(resolveRelativeLink('Plan%20B.md', documents)).toBe(ID_B);
    expect(resolveRelativeLink('plan b', documents)).toBe(ID_B);
    expect(resolveRelativeLink('Doppelt.md', documents)).toBeNull();
    expect(resolveRelativeLink('fehlt.md', documents)).toBeNull();
    expect(resolveRelativeLink('', documents)).toBeNull();
    expect(resolveRelativeLink('100%.md', documents)).toBeNull();
    const deleted = { ...summary(ID_C, 'Papierkorb'), deletedAt: '2026-11-20T10:00:00.000Z' };
    expect(resolveRelativeLink('Papierkorb.md', [deleted])).toBeNull();
    expect(linkedDocument(`pwrite://${ID_C}`, documents)).toBe(ID_C);
    expect(linkedDocument('https://example.org', documents)).toBeNull();
  });

  describe('opening', () => {
    let calls: { command: string; request: Record<string, unknown> }[] = [];

    beforeEach(() => {
      calls = [];
      mockIPC((command, args) => {
        const request = (args as { request?: Record<string, unknown> } | undefined)?.request ?? {};
        calls.push({ command, request });
        switch (command) {
          case 'document_read':
            return { document: summary(String(request['id']), 'B'), text: 'Beta', readOnly: false };
          case 'document_version_close':
          case 'link_open':
            return null;
          default:
            throw new Error(`unexpected ${command}`);
        }
      });
      useWorkspace.setState({
        documents: [summary(ID_A, 'A'), summary(ID_B, 'B', 'b.md')],
        tabs: [ID_A],
        active: ID_A,
        open: { [ID_A]: opened(ID_A) },
        views: {},
      });
      useUi.setState({ notice: null });
    });

    afterEach(() => {
      clearMocks();
      useWorkspace.setState({ documents: [], tabs: [], active: null, open: {}, views: {} });
    });

    it('opens a document in a new tab next to the current one', async () => {
      await openLink(`pwrite://${ID_B}`, 'newTab', ID_A);
      expect(useWorkspace.getState().tabs).toEqual([ID_A, ID_B]);
      expect(useWorkspace.getState().active).toBe(ID_B);
    });

    it('opens a document in place of a saved current tab', async () => {
      await openLink('b.md', 'currentTab', ID_A);
      expect(useWorkspace.getState().tabs).toEqual([ID_B]);
      expect(useWorkspace.getState().active).toBe(ID_B);
    });

    it('keeps a current tab with unsaved text and opens beside it', async () => {
      // Its save fails again: the mock knows no `document_save`.
      useWorkspace.setState({ open: { [ID_A]: { ...opened(ID_A, 'error'), loadedText: 'Alpha' } } });
      await openLink(`pwrite://${ID_B}`, 'currentTab', ID_A);
      expect(useWorkspace.getState().tabs).toEqual([ID_A, ID_B]);
    });

    it('hands web links to Rust and reports missing documents', async () => {
      await openLink('https://example.org/a', 'currentTab', ID_A);
      expect(calls.filter((call) => call.command === 'link_open').map((call) => call.request['url'])).toEqual(
        ['https://example.org/a'],
      );
      await openLink('fehlt.md', 'newTab', ID_A);
      expect(useUi.getState().notice?.key).toBe('links.missing');
      expect(useWorkspace.getState().tabs).toEqual([ID_A]);
      // A part of this document opens nothing.
      await openLink('#teil', 'newTab', ID_A);
      expect(calls.filter((call) => call.command === 'link_open')).toHaveLength(1);
    });
  });
});
