/**
 * What is typed while a command of the tab is still running: closing,
 * deleting, converting, restoring a version, taking a file into the library
 * and quitting wait for Rust. What the writing surface takes meanwhile is
 * saved or still in the tab, never gone; where the text is replaced anyway,
 * the surface takes nothing until the new text is there.
 */
import { clearMocks, mockIPC } from '@tauri-apps/api/mocks';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { requestQuit } from '@/app/lifecycle';
import { usePrompt } from '@/components/prompt/promptStore';
import { closeAllSessions, getSession, openSession } from '@/modules/editor/session';
import { startSessionTracking, stopSessionTracking } from '@/modules/documents/sessionTabs';
import { useUi } from '@/modules/settings/uiStore';
import { useStructure } from '@/modules/structure/structureStore';
import type { DocumentFormat } from '@/types/generated/DocumentFormat';
import type { DocumentSummary } from '@/types/generated/DocumentSummary';
import { documentColumns } from './documentColumns';
import { AUTOSAVE_DELAY_MS, externalTabId, setDocumentSource, useWorkspace } from './workspaceStore';

const ID = '1f8a9a4e-6c39-4d6b-9b7e-6c0f5d2a1b3c';
const TAKEN = '2f8a9a4e-6c39-4d6b-9b7e-6c0f5d2a1b3c';
const VERSION = '9a1b2c3d-4e5f-4a6b-8c7d-0e1f2a3b4c5d';
const FILE = '0123456789abcdef0123456789abcdef';

function summary(id: string, format: DocumentFormat = 'txt'): DocumentSummary {
  return {
    id,
    title: 'Roman',
    format,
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

/** What Rust holds: the text of each document, the drafts, the calls. */
const stored = new Map<string, string>();
const formats = new Map<string, DocumentFormat>();
const drafts = new Map<string, string>();
const calls: string[] = [];
/** What the external file got. */
const written: string[] = [];
/** The library has a document with the text of the external file. */
let duplicate = false;
/** Commands that wait until the test lets them go. */
const held = new Map<string, Promise<void>>();
/** Commands that fail. */
const failing = new Set<string>();

function hold(command: string): () => void {
  let release: () => void = () => undefined;
  held.set(
    command,
    new Promise((resolve) => {
      release = () => {
        held.delete(command);
        resolve();
      };
    }),
  );
  return () => {
    release();
  };
}

function answer(command: string, request: Record<string, unknown>): unknown {
  const id = String(request['id']);
  switch (command) {
    case 'documents_list':
      return documentColumns([summary(ID)]);
    case 'document_read':
      return {
        document: summary(id, formats.get(id) ?? 'txt'),
        text: stored.get(id) ?? '',
        readOnly: false,
      };
    case 'document_save':
      stored.set(id, String(request['text']));
      return summary(id, formats.get(id) ?? 'txt');
    case 'document_convert':
      formats.set(id, request['format'] as DocumentFormat);
      stored.set(id, String(request['text']));
      return summary(id, request['format'] as DocumentFormat);
    case 'document_version_restore':
      stored.set(ID, 'Alte Fassung');
      return summary(ID, formats.get(ID) ?? 'txt');
    case 'document_delete':
      return { ...summary(id), deletedAt: '2026-11-05T10:00:00.000Z' };
    case 'external_read':
      return {
        text: 'Datei',
        encoding: 'utf8',
        lineEnding: 'lf',
        mixedLineEndings: false,
        readOnly: false,
        newerFormat: false,
      };
    case 'external_save':
      written.push(String(request['text']));
      return null;
    case 'external_import':
      if (duplicate && request['allowDuplicate'] !== true) {
        return { kind: 'duplicate', existing: summary(TAKEN) };
      }
      stored.set(TAKEN, String(request['text']));
      return { kind: 'imported', document: summary(TAKEN) };
    case 'recovery_write':
      drafts.set(JSON.stringify(request['target']), String(request['text']));
      return null;
    case 'recovery_discard':
      drafts.delete(JSON.stringify(request['target']));
      return null;
    default:
      return null;
  }
}

function attach(id: string, format: DocumentFormat, text: string): void {
  const session = openSession({
    id,
    format,
    text,
    label: 'Roman',
    editable: true,
    onChange: () => {
      useWorkspace.getState().edit(id);
    },
    onBlur: () => undefined,
  });
  setDocumentSource(id, session);
}

/** Types as a user does; false: the surface takes no input at the moment. */
function type(id: string, text: string): boolean {
  const session = getSession(id);
  if (!session) {
    throw new Error('the writing surface is gone');
  }
  if (!session.editor.isEditable) {
    return false;
  }
  session.editor.commands.insertContentAt(1, text);
  return true;
}

async function openFile(): Promise<string> {
  await useWorkspace.getState().openExternal({
    id: FILE,
    name: 'Brief.txt',
    folder: '/home/a',
    format: 'txt',
    language: null,
    size: 5,
    large: false,
  });
  const tab = externalTabId(FILE);
  attach(tab, 'txt', 'Datei');
  return tab;
}

function answerPrompt(choice: string): Promise<void> {
  return vi.waitFor(() => {
    expect(usePrompt.getState().queue).toHaveLength(1);
    usePrompt.getState().answer(choice);
  });
}

/** Everything that still holds text: documents, drafts, open tabs. */
function survives(text: string): boolean {
  const inTabs = useWorkspace
    .getState()
    .tabs.some((id) => useWorkspace.getState().open[id] && getSession(id)?.text().includes(text) === true);
  return (
    inTabs ||
    [...stored.values()].some((value) => value.includes(text)) ||
    [...drafts.values()].some((value) => value.includes(text))
  );
}

async function called(command: string): Promise<void> {
  await vi.waitFor(() => {
    expect(calls).toContain(command);
  });
}

describe('input while a command is running', () => {
  beforeEach(async () => {
    vi.useFakeTimers();
    stored.clear();
    formats.clear();
    drafts.clear();
    calls.length = 0;
    written.length = 0;
    duplicate = false;
    held.clear();
    failing.clear();
    stored.set(ID, 'Anfang');
    // The structure (subnets, tags) is not part of these tests.
    useStructure.setState({
      noteStep: () => Promise.resolve(),
      refreshDocument: () => Promise.resolve(),
    });
    mockIPC(async (command, args) => {
      const request = (args as { request: Record<string, unknown> }).request;
      calls.push(command);
      await held.get(command);
      if (failing.has(command)) {
        throw { code: 'INTERNAL', message: 'disk', detail: null };
      }
      return answer(command, request);
    });
    await useWorkspace.getState().reset();
    await useWorkspace.getState().refresh();
    await useWorkspace.getState().openDocument(ID);
    attach(ID, 'txt', 'Anfang');
    calls.length = 0;
  });

  afterEach(() => {
    stopSessionTracking();
    vi.useRealTimers();
    clearMocks();
    closeAllSessions();
    usePrompt.setState({ queue: [] });
    useUi.setState({ closePrompt: false });
    useWorkspace.setState({ tabs: [], open: {}, active: null });
  });

  it('closing a tab keeps what was typed while its save was running', async () => {
    type(ID, 'eins ');
    const release = hold('document_save');
    const closing = useWorkspace.getState().closeTab(ID);
    await called('document_save');
    type(ID, 'zwei ');
    release();
    await closing;
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY_MS * 3);
    expect(survives('zwei ')).toBe(true);
  });

  it('deleting a document keeps what was typed while its save was running', async () => {
    type(ID, 'eins ');
    const release = hold('document_save');
    const deleting = useWorkspace.getState().deleteDocument(ID);
    await called('document_save');
    type(ID, 'zwei ');
    release();
    await deleting;
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY_MS * 3);
    expect(survives('zwei ')).toBe(true);
  });

  it('two that save the same tab at the same time both come to an end', async () => {
    type(ID, 'eins ');
    // Each waiting for the save of the other would go on for ever, and with
    // it the whole window: the source gives up instead of the test run.
    const session = getSession(ID);
    let requests = 0;
    setDocumentSource(ID, {
      saveRequest: () => {
        requests += 1;
        if (requests > 50) {
          throw new Error('saved again and again');
        }
        return session?.saveRequest() ?? { kind: 'text', text: '' };
      },
      acceptLosses: () => undefined,
    });
    const { flush, flushAll } = useWorkspace.getState();
    expect(await Promise.all([flush(ID), flush(ID), flushAll()])).toEqual([true, true, true]);
    expect(stored.get(ID)).toBe('eins Anfang');
    expect(useWorkspace.getState().open[ID]?.state).toBe('saved');
    expect(calls.filter((command) => command === 'document_save')).toHaveLength(1);
  });

  it('converting keeps what was typed while Rust converted', async () => {
    const release = hold('document_convert');
    const converting = useWorkspace.getState().convertDocument(ID, 'md');
    await called('document_convert');
    const taken = type(ID, 'zwei ');
    release();
    expect(await converting).toBe(true);
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY_MS * 3);
    expect(!taken || survives('zwei ')).toBe(true);
  });

  it('converting keeps what was typed while an earlier save was running', async () => {
    type(ID, 'eins ');
    const release = hold('document_save');
    const saving = useWorkspace.getState().save(ID);
    await called('document_save');
    const converting = useWorkspace.getState().convertDocument(ID, 'md');
    const taken = type(ID, 'zwei ');
    release();
    await saving;
    expect(await converting).toBe(true);
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY_MS * 3);
    expect(survives('eins ')).toBe(true);
    expect(!taken || survives('zwei ')).toBe(true);
  });

  it('restoring a version keeps what was typed until the tab reloads', async () => {
    const release = hold('document_version_restore');
    const restoring = useWorkspace.getState().restoreVersion(ID, VERSION);
    await called('document_version_restore');
    const taken = type(ID, 'zwei ');
    release();
    expect(await restoring).toBe(true);
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY_MS * 3);
    expect(!taken || survives('zwei ')).toBe(true);
    expect(useWorkspace.getState().open[ID]).toMatchObject({ savedText: 'Alte Fassung', state: 'saved' });
  });

  it.each([
    ['document_convert', () => useWorkspace.getState().convertDocument(ID, 'md')],
    ['document_version_restore', () => useWorkspace.getState().restoreVersion(ID, VERSION)],
    ['document_read', () => useWorkspace.getState().reloadLibraryDocument(ID)],
  ])('the tab takes input again after %s failed', async (command, action) => {
    failing.add(command);
    expect(await action()).toBe(false);
    expect(type(ID, 'zwei ')).toBe(true);
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY_MS);
    expect(stored.get(ID)).toContain('zwei ');
  });

  it('a file read again after a change from outside takes no input meanwhile', async () => {
    const tab = await openFile();
    const release = hold('external_read');
    const reloading = useWorkspace.getState().reloadExternal(tab);
    await vi.waitFor(() => {
      expect(calls.filter((command) => command === 'external_read')).toHaveLength(2);
    });
    expect(type(tab, 'zwei ')).toBe(false);
    release();
    expect(await reloading).toBe(true);
  });

  it('no save in the old format follows a conversion', async () => {
    const release = hold('document_convert');
    type(ID, 'eins ');
    const converting = useWorkspace.getState().convertDocument(ID, 'pwrite');
    await called('document_convert');
    // The window loses the focus: everything is saved.
    const flushed = useWorkspace.getState().flushAll();
    release();
    expect(await converting).toBe(true);
    expect(await flushed).toBe(true);
    expect(calls).not.toContain('document_save');
    expect(JSON.parse(stored.get(ID) ?? '')).toMatchObject({ type: 'doc' });
  });

  it('taking a file into the library keeps what was typed while it was imported', async () => {
    const tab = await openFile();
    const release = hold('external_import');
    const taking = useWorkspace.getState().takeIntoLibrary(tab);
    await called('external_import');
    type(tab, 'zwei ');
    release();
    expect(await taking).toBe(TAKEN);
    expect(stored.get(TAKEN)).toBe('zwei Datei');
    expect(useWorkspace.getState().tabs).toEqual([ID, TAKEN]);
  });

  it('a document that was there before does not get what was typed meanwhile', async () => {
    duplicate = true;
    stored.set(TAKEN, 'Datei');
    const tab = await openFile();
    const release = hold('external_import');
    const taking = useWorkspace.getState().takeIntoLibrary(tab);
    await called('external_import');
    type(tab, 'zwei ');
    release();
    await answerPrompt('existing');
    expect(await taking).toBe(TAKEN);
    expect(stored.get(TAKEN)).toBe('Datei');
    // The changed file stays open beside it.
    expect(useWorkspace.getState().tabs).toEqual([ID, tab, TAKEN]);
    expect(getSession(tab)?.text()).toBe('zwei Datei');
  });

  it('"Speichern" when closing a file saves what was typed while it was written', async () => {
    const tab = await openFile();
    type(tab, 'eins ');
    const closing = useWorkspace.getState().closeTab(tab);
    const release = hold('external_save');
    await answerPrompt('save');
    await called('external_save');
    type(tab, 'zwei ');
    release();
    expect(await closing).toBe(true);
    expect(written.at(-1)).toBe('zwei eins Datei');
  });

  it('a restored text whose tab was never shown is saved', async () => {
    const tab = await openFile();
    await useWorkspace.getState().openExternal(
      {
        id: FILE,
        name: 'Brief.txt',
        folder: '/home/a',
        format: 'txt',
        language: null,
        size: 5,
        large: false,
      },
      { text: 'aus dem Absturz', changed: false },
    );
    // No writing surface yet: it comes when the tab is shown.
    expect(getSession(tab)).toBeUndefined();
    const closing = useWorkspace.getState().closeTab(tab);
    await answerPrompt('save');
    expect(await closing).toBe(true);
    expect(written).toEqual(['aus dem Absturz']);
  });

  it('a document opened again while its tab closes stays open', async () => {
    type(ID, 'eins ');
    const release = hold('document_save');
    const closing = useWorkspace.getState().closeTab(ID);
    await called('document_save');
    expect(await useWorkspace.getState().openDocument(ID)).toBe(true);
    release();
    expect(await closing).toBe(false);
    expect(useWorkspace.getState().tabs).toEqual([ID]);
  });

  it.each(['document_save', 'session_save', 'document_version_close'])(
    'quitting saves what was typed while %s was running',
    async (command) => {
      startSessionTracking();
      type(ID, 'eins ');
      const release = hold(command);
      const quitting = requestQuit();
      await called(command);
      type(ID, 'zwei ');
      release();
      await quitting;
      // The window closes with this answer; nothing runs afterwards.
      const closed = calls.includes('ui_close_response');
      const saved = stored.get(ID)?.includes('zwei ') === true;
      expect({ closed, saved }).toEqual({ closed: true, saved: true });
      // What could not be saved any more is not taken either.
      expect(type(ID, 'drei ')).toBe(false);
    },
  );

  it('"Verwerfen" when quitting is not asked again because of typing elsewhere', async () => {
    startSessionTracking();
    const tab = await openFile();
    type(tab, 'eins ');
    const quitting = requestQuit();
    const release = hold('session_save');
    await answerPrompt('discard');
    await called('session_save');
    type(ID, 'zwei ');
    release();
    await quitting;
    expect(usePrompt.getState().queue).toEqual([]);
    expect(stored.get(ID)).toContain('zwei ');
    expect(written).toEqual([]);
    expect(calls.at(-1)).toBe('ui_close_response');
  });

  const FILE_TWO = 'f123456789abcdef0123456789abcdef';

  async function openSecond(): Promise<string> {
    await useWorkspace.getState().openExternal({
      id: FILE_TWO,
      name: 'Zwei.txt',
      folder: '/home/a',
      format: 'txt',
      language: null,
      size: 5,
      large: false,
    });
    const tab = externalTabId(FILE_TWO);
    attach(tab, 'txt', 'Datei');
    return tab;
  }

  it('quitting asks about a file typed into while another file is saved', async () => {
    const one = await openFile();
    const two = await openSecond();
    type(two, 'aenderung ');
    const release = hold('external_save');
    const quitting = requestQuit();
    await answerPrompt('save');
    await called('external_save');
    expect(type(one, 'spaet getippt ')).toBe(true);
    release();
    await vi.advanceTimersByTimeAsync(5000);
    const closedUnasked = calls.includes('ui_close_response') && usePrompt.getState().queue.length === 0;
    if (!closedUnasked) {
      usePrompt.getState().answer('cancel');
    }
    await quitting;
    expect(closedUnasked).toBe(false);
  });

  it('quitting saves a document typed into while a file is saved', async () => {
    const tab = await openFile();
    type(tab, 'aenderung ');
    const release = hold('external_save');
    const quitting = requestQuit();
    await answerPrompt('save');
    await called('external_save');
    type(ID, 'spaet getippt ');
    release();
    await quitting;
    expect({ claimed: useUi.getState().closePrompt, saved: stored.get(ID) }).toEqual({
      claimed: false,
      saved: 'spaet getippt Anfang',
    });
  });

  it('quitting asked for twice does not offer discarded text at the next start', async () => {
    const tab = await openFile();
    type(tab, 'weg damit ');
    await vi.advanceTimersByTimeAsync(1500);
    const first = requestQuit();
    await vi.waitFor(() => {
      expect(usePrompt.getState().queue).toHaveLength(1);
    });
    const second = requestQuit();
    await vi.advanceTimersByTimeAsync(10);
    const questions = usePrompt.getState().queue.length;
    usePrompt.getState().answer('discard');
    await first;
    const state = { questions, drafts: [...drafts.values()], closed: calls.includes('ui_close_response') };
    usePrompt.getState().answer('cancel');
    await second;
    expect(state).toEqual({ questions: 1, drafts: [], closed: true });
  });

  it('a second "Neu laden" keeps the surface shut until the new text is there', async () => {
    const tab = await openFile();
    const releaseFirst = hold('external_read');
    const first = useWorkspace.getState().reloadExternal(tab);
    const second = useWorkspace.getState().reloadExternal(tab);
    await vi.advanceTimersByTimeAsync(1);
    releaseFirst();
    const releaseSecond = hold('external_read');
    await first;
    // The editor of the tab starts anew (React does this in the app).
    attach(tab, 'txt', useWorkspace.getState().open[tab]?.loadedText ?? '');
    await vi.advanceTimersByTimeAsync(1);
    const taken = type(tab, 'dazwischen ');
    releaseSecond();
    await second;
    attach(tab, 'txt', useWorkspace.getState().open[tab]?.loadedText ?? '');
    expect(taken && !survives('dazwischen ')).toBe(false);
  });

  it('a restored version is not overwritten after its text could not be read back', async () => {
    failing.add('document_read');
    await useWorkspace.getState().restoreVersion(ID, VERSION);
    failing.clear();
    // The old text is not shown any more, so nothing can be typed into it.
    expect(useWorkspace.getState().tabs).toEqual([]);
    expect(useWorkspace.getState().lastError).not.toBeNull();
    expect(stored.get(ID)).toBe('Alte Fassung');
    // Opened again, the tab has the restored text and takes input.
    await useWorkspace.getState().openDocument(ID);
    attach(ID, 'txt', useWorkspace.getState().open[ID]?.loadedText ?? '');
    expect(type(ID, 'x ')).toBe(true);
    await useWorkspace.getState().flush(ID);
    expect(stored.get(ID)).toBe('x Alte Fassung');
  });
});
