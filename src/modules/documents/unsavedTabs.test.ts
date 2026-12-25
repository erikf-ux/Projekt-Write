/**
 * Tabs whose text cannot be saved: closing asks, so that every tab can be
 * closed, and an action that saves first does what it says or tells why not.
 */
import { clearMocks, mockIPC } from '@tauri-apps/api/mocks';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { usePrompt } from '@/components/prompt/promptStore';
import { useLocale } from '@/i18n';
import { closeAllSessions } from '@/modules/editor/session';
import type { Loss } from '@/modules/editor/markdown/losses';
import { useStructure } from '@/modules/structure/structureStore';
import { useUi } from '@/modules/settings/uiStore';
import type { CommandError } from '@/types/generated/CommandError';
import type { DocumentSummary } from '@/types/generated/DocumentSummary';
import { documentColumns } from './documentColumns';
import { externalTabId, setDocumentSource, useWorkspace } from './workspaceStore';

const ID = '1f8a9a4e-6c39-4d6b-9b7e-6c0f5d2a1b3c';
const OTHER = '2f8a9a4e-6c39-4d6b-9b7e-6c0f5d2a1b3c';
const VERSION = '9a1b2c3d-4e5f-4a6b-8c7d-0e1f2a3b4c5d';
const FILE = '0123456789abcdef0123456789abcdef';
const TAB = externalTabId(FILE);
const LOSS: Loss = { kind: 'tableMergedCells', block: 0, excerpt: 'Preis' };

const calls: string[] = [];
/** Commands that fail, with their error. */
const failing = new Map<string, CommandError>();
const initialUi = useUi.getState();

function summary(id: string): DocumentSummary {
  return {
    id,
    title: id === ID ? 'Roman' : 'Notiz',
    format: 'md',
    sizeBytes: 0,
    createdAt: '2026-11-05T09:00:00.000Z',
    updatedAt: '2026-11-05T09:00:00.000Z',
    originalName: null,
    favoritedAt: null,
    lastOpenedAt: null,
    archivedAt: null,
    deletedAt: null,
  };
}

/** Typing in a tab: its text, or losses that Markdown cannot store. */
function type(id: string, change: { text: string } | { losses: Loss[] }): void {
  setDocumentSource(id, {
    saveRequest: () =>
      'text' in change ? { kind: 'text', text: change.text } : { kind: 'blocked', losses: change.losses },
    acceptLosses: () => undefined,
  });
  useWorkspace.getState().edit(id);
}

function openFile(id = FILE, name = 'Brief.txt') {
  const file = { id, name, folder: '/home/a', format: 'txt', language: null, size: 3, large: false } as const;
  return useWorkspace.getState().openExternal(file);
}

/** The questions on the screen, in short. */
function questions(): string[] {
  return usePrompt.getState().queue.map(({ request }) => request.titleKey);
}

async function answer(choice: string): Promise<void> {
  await vi.waitFor(() => {
    expect(questions()).toHaveLength(1);
  });
  usePrompt.getState().answer(choice);
}

/** The reason in the text of the question. */
function reason(): unknown {
  return usePrompt.getState().queue[0]?.request.params?.['reason'];
}

describe('tabs that cannot be saved', () => {
  beforeEach(async () => {
    calls.length = 0;
    failing.clear();
    useLocale.setState({ locale: 'de' });
    mockIPC((command, args) => {
      calls.push(command);
      const error = failing.get(command);
      if (error) {
        throw error;
      }
      const { id } = (args as { request: { id?: string } }).request;
      switch (command) {
        case 'documents_list':
          return documentColumns([summary(ID), summary(OTHER)]);
        case 'document_read':
          return { document: summary(id ?? ID), text: 'Alt', readOnly: false };
        case 'external_read':
          return {
            text: 'Alt',
            encoding: 'utf8',
            lineEnding: 'lf',
            mixedLineEndings: false,
            readOnly: false,
            newerFormat: false,
          };
        case 'external_save':
          return 'saved';
        case 'external_recent':
          return [];
        default:
          return summary(id ?? ID);
      }
    });
    useStructure.setState({ noteStep: () => Promise.resolve(), refreshDocument: () => Promise.resolve() });
    await useWorkspace.getState().reset();
    await useWorkspace.getState().refresh();
  });

  afterEach(() => {
    clearMocks();
    closeAllSessions();
    usePrompt.setState({ queue: [] });
    useUi.setState(initialUi, true);
    useWorkspace.setState({ tabs: [], open: {}, active: null, lastError: null });
  });

  describe('while the loss warning waits in a tab behind another', () => {
    beforeEach(async () => {
      await useWorkspace.getState().openDocument(ID);
      type(ID, { losses: [LOSS] });
      await useWorkspace.getState().save(ID);
      expect(useWorkspace.getState().open[ID]?.state).toBe('blocked');
      await useWorkspace.getState().openDocument(OTHER);
      expect(useWorkspace.getState().active).toBe(OTHER);
      calls.length = 0;
    });

    it.each([
      ['closing', 'document_version_close', () => useWorkspace.getState().closeTab(ID)],
      ['deleting', 'document_delete', () => useWorkspace.getState().deleteDocument(ID)],
      ['copying', 'document_copy', () => useWorkspace.getState().copyDocument(ID, 'Roman (Kopie)')],
      ['storing a version', 'document_version_save', () => useWorkspace.getState().saveVersion(ID, 'Abgabe')],
      [
        'restoring a version',
        'document_version_restore',
        () => useWorkspace.getState().restoreVersion(ID, VERSION),
      ],
    ])('%s shows the warning and says so', async (_name, command, action) => {
      expect(Boolean(await action())).toBe(false);
      expect(calls).not.toContain(command);
      expect(useWorkspace.getState().active).toBe(ID);
      expect(useWorkspace.getState().open[ID]?.state).toBe('blocked');
      expect(useUi.getState().notice).toMatchObject({
        tone: 'error',
        key: 'document.answerWarning',
        params: { title: 'Roman' },
      });
    });
  });

  it('a document that cannot be written closes after the question, which says why', async () => {
    await useWorkspace.getState().openDocument(ID);
    type(ID, { text: 'Neu' });
    failing.set('document_save', { code: 'FILE_SYSTEM', messageKey: 'error.fileSystem' });
    const closing = useWorkspace.getState().closeTab(ID);
    // "Speichern" tries again; the question comes back as long as it fails.
    await answer('save');
    await vi.waitFor(() => {
      expect(reason()).toBe('Eine Datei konnte nicht gelesen oder geschrieben werden.');
    });
    expect(useWorkspace.getState().open[ID]?.state).toBe('error');
    await answer('discard');
    expect(await closing).toBe(true);
    expect(useWorkspace.getState().tabs).toEqual([]);
    expect(calls.filter((command) => command === 'document_save')).toHaveLength(2);
    expect(questions()).toEqual([]);
  });

  it('"Speichern" closes the document as soon as writing works again', async () => {
    await useWorkspace.getState().openDocument(ID);
    type(ID, { text: 'Neu' });
    failing.set('document_save', { code: 'FILE_SYSTEM', messageKey: 'error.fileSystem' });
    const closing = useWorkspace.getState().closeTab(ID);
    await vi.waitFor(() => {
      expect(questions()).toEqual(['external.unsaved.title']);
    });
    failing.clear();
    await answer('save');
    expect(await closing).toBe(true);
    expect(useWorkspace.getState().tabs).toEqual([]);
  });

  describe('with autosave for external files', () => {
    beforeEach(async () => {
      useUi.setState({ state: { settings: { autosaveExternal: true } } as never });
      await openFile();
      type(TAB, { text: 'Neu' });
    });

    it.each([
      [
        { code: 'FILE_READ_ONLY', messageKey: 'error.fileReadOnly' },
        'Die Datei kann nicht geschrieben werden (schreibgeschützt oder keine Berechtigung).',
      ],
      [
        { code: 'FILE_MISSING', messageKey: 'error.fileMissing' },
        'Die Datei gibt es nicht mehr. Sie wurde gelöscht, verschoben oder umbenannt.',
      ],
      [
        { code: 'FILE_CHANGED', messageKey: 'error.fileChanged' },
        'Die Datei wurde außerhalb von Project Write geändert.',
      ],
    ] satisfies [CommandError, string][])('closes a file after the question (%o)', async (error, why) => {
      failing.set('external_save', error);
      await useWorkspace.getState().save(TAB);
      useWorkspace.getState().deferOutside(TAB, true);
      const closing = useWorkspace.getState().closeTab(TAB);
      await vi.waitFor(() => {
        expect(reason()).toBe(why);
      });
      await answer('discard');
      expect(await closing).toBe(true);
      expect(useWorkspace.getState().tabs).toEqual([]);
      expect(calls).toContain('external_close');
    });

    it('"Speichern" leads to the question about the change from outside', async () => {
      failing.set('external_save', { code: 'FILE_CHANGED', messageKey: 'error.fileChanged' });
      await useWorkspace.getState().save(TAB);
      useWorkspace.getState().deferOutside(TAB, true);
      const closing = useWorkspace.getState().closeTab(TAB);
      await answer('save');
      expect(await closing).toBe(false);
      expect(questions()).toEqual([]);
      expect(useWorkspace.getState().open[TAB]?.external).toMatchObject({
        outside: 'changed',
        outsideDeferred: false,
      });
    });
  });

  it.each([
    ['closeAll', () => useWorkspace.getState().closeAll(), 3],
    ['closeOthers', () => useWorkspace.getState().closeOthers(ID), 3],
  ])('"Abbrechen" ends %s', async (_name, close, left) => {
    await useWorkspace.getState().openDocument(ID);
    const second = 'f'.repeat(32);
    await openFile();
    await openFile(second, 'Liste.txt');
    // The first tab has nothing to ask about and is the one that stays for "Andere schließen".
    useWorkspace.getState().moveTab(ID, 2);
    type(TAB, { text: 'Neu' });
    type(externalTabId(second), { text: 'Neu' });
    const closing = close();
    await answer('cancel');
    await closing;
    expect(questions()).toEqual([]);
    expect(useWorkspace.getState().tabs).toHaveLength(left);
  });
});
