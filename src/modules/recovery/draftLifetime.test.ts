/**
 * When a draft (stage 2) goes and when it stays: a draft on the disk after a
 * normal quit would be offered as a crash at the next start, and a draft of an
 * earlier crash is the only copy of that text until the user restored or
 * discarded it.
 */
import { clearMocks, mockIPC } from '@tauri-apps/api/mocks';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { answerClosePrompt, requestQuit } from '@/app/lifecycle';
import { usePrompt } from '@/components/prompt/promptStore';
import { documentColumns } from '@/modules/documents/documentColumns';
import {
  AUTOSAVE_DELAY_MS,
  DRAFT_DELAY_MS,
  externalTabId,
  setDocumentSource,
  useWorkspace,
} from '@/modules/documents/workspaceStore';
import { closeAllSessions, getSession, openSession } from '@/modules/editor/session';
import type { DocumentFormat } from '@/types/generated/DocumentFormat';
import type { DocumentSummary } from '@/types/generated/DocumentSummary';
import { offerRecovery, restoreAllDrafts, restoreDraft, useRecovery } from './RecoveryDialog';

const ID = '1f8a9a4e-6c39-4d6b-9b7e-6c0f5d2a1b3c';
const FILE = '0123456789abcdef0123456789abcdef';
const TAB = externalTabId(FILE);

let format: DocumentFormat = 'txt';
let stored = 'Anfang';
interface StoredDraft {
  text: string;
  format: DocumentFormat;
  /** Minute of the last change. */
  minute?: number;
}

/** The drafts on the disk by their key, as `services/recovery.rs` keeps them. */
const drafts = new Map<string, StoredDraft>();
/** The keys this run has written, with the name an older draft got. */
const own = new Map<string, string | null>();
/** The texts the document had, and the commands, in their order. */
const saved: string[] = [];
const calls: string[] = [];
/** Commands that fail. */
const failing = new Set<string>();
/** Commands that wait until the test lets them go. */
const held = new Map<string, Promise<void>>();

function hold(command: string): () => void {
  let release: () => void = () => undefined;
  held.set(
    command,
    new Promise((resolve) => {
      release = resolve;
    }),
  );
  return () => {
    held.delete(command);
    release();
  };
}

function summary(): DocumentSummary {
  return {
    id: ID,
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

const INFO = {
  id: FILE,
  name: 'Brief.txt',
  folder: '/home/a',
  format: 'txt',
  language: null,
  size: 5,
  large: false,
} as const;
/** The key of the draft of the external file. */
const FILE_KEY = `ext-${FILE}`;

function keyOf(target: unknown): string {
  const { kind, id } = target as { kind: string; id: string };
  return kind === 'external' ? `ext-${id}` : id;
}

function listed(): string[] {
  return useRecovery.getState().entries.map((entry) => entry.key);
}

async function answer(command: string, request: Record<string, unknown>): Promise<unknown> {
  calls.push(command);
  await held.get(command);
  if (failing.has(command)) {
    throw { code: 'FILE_SYSTEM', messageKey: 'error.fileSystem' };
  }
  switch (command) {
    case 'documents_list':
      return documentColumns([summary()]);
    case 'document_read':
      return { document: summary(), text: stored, readOnly: false };
    case 'document_save':
      stored = String(request['text']);
      saved.push(stored);
      return summary();
    case 'document_convert':
      stored = String(request['text']);
      format = request['format'] as DocumentFormat;
      return summary();
    case 'external_read':
      return {
        text: 'Datei',
        encoding: 'utf8',
        lineEnding: 'lf',
        mixedLineEndings: false,
        readOnly: false,
        newerFormat: false,
      };
    case 'external_recent':
      return [];
    case 'external_save_as':
      return { ...INFO, name: 'Kopie.txt' };
    case 'recovery_write': {
      const key = keyOf(request['target']);
      if (!own.has(key)) {
        const older = drafts.get(key);
        let number = 1;
        while (drafts.has(`${key}.${String(number)}`)) {
          number += 1;
        }
        const aside = `${key}.${String(number)}`;
        if (older) {
          drafts.set(aside, older);
        }
        own.set(key, older ? aside : null);
      }
      drafts.set(key, { text: String(request['text']), format });
      return null;
    }
    case 'recovery_discard': {
      const key = keyOf(request['target']);
      if (own.has(key)) {
        drafts.delete(key);
      }
      return null;
    }
    case 'recovery_list':
      return [...drafts.entries()]
        .filter(([key, draft]) => !own.has(key) && draft.text !== stored)
        .map(([key, draft]) => ({
          key,
          external: key.startsWith('ext-'),
          title: 'Roman',
          format: draft.format,
          updatedAt: `2026-11-05T09:${String(draft.minute ?? 0).padStart(2, '0')}:00.000Z`,
          state: 'same',
        }))
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    case 'recovery_drop':
    case 'recovery_restore': {
      const key = String(request['key']);
      const name = own.has(key) ? own.get(key) : key;
      const draft = name ? drafts.get(name) : undefined;
      if (!name || !draft) {
        throw {
          code: 'INVALID_INPUT',
          messageKey: 'error.invalidInput',
          details: { reason: 'no such draft' },
        };
      }
      if (command === 'recovery_restore' && key.startsWith('ext-')) {
        return { kind: 'external', file: INFO, text: draft.text, changed: false };
      }
      drafts.delete(name);
      if (command === 'recovery_drop') {
        return null;
      }
      stored = draft.text;
      saved.push(stored);
      return { kind: 'library', document: summary() };
    }
    default:
      return null;
  }
}

function attach(id: string, text: string, kind: DocumentFormat = 'txt'): void {
  const session = openSession({
    id,
    format: kind,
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

function type(id: string, text: string): void {
  getSession(id)?.editor.commands.insertContentAt(1, text);
}

function erase(id: string, length: number): void {
  getSession(id)?.editor.commands.deleteRange({ from: 1, to: 1 + length });
}

async function openExternal(): Promise<void> {
  await useWorkspace.getState().openExternal(INFO);
  attach(TAB, 'Datei');
}

async function answerPrompt(choice: string): Promise<void> {
  await vi.waitFor(() => {
    expect(usePrompt.getState().queue).toHaveLength(1);
  });
  usePrompt.getState().answer(choice);
}

describe('drafts after a normal end and after a crash', () => {
  beforeEach(async () => {
    vi.useFakeTimers();
    format = 'txt';
    stored = 'Anfang';
    drafts.clear();
    own.clear();
    failing.clear();
    held.clear();
    mockIPC((command, args) => answer(command, (args as { request: Record<string, unknown> }).request));
    await useWorkspace.getState().reset();
    await useWorkspace.getState().refresh();
    calls.length = 0;
    saved.length = 0;
  });

  afterEach(() => {
    vi.useRealTimers();
    clearMocks();
    closeAllSessions();
    usePrompt.setState({ queue: [] });
    useRecovery.setState({ entries: [], error: null });
    useWorkspace.setState({ tabs: [], open: {}, active: null });
  });

  it('a word typed and taken back leaves no draft', async () => {
    await useWorkspace.getState().openDocument(ID);
    attach(ID, 'Anfang');
    type(ID, 'neu ');
    await vi.advanceTimersByTimeAsync(DRAFT_DELAY_MS / 2);
    type(ID, 'ganz ');
    await vi.advanceTimersByTimeAsync(DRAFT_DELAY_MS / 2);
    expect(drafts.get(ID)?.text).toBe('ganz neu Anfang');
    erase(ID, 'ganz neu '.length);
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY_MS * 5);
    expect(useWorkspace.getState().open[ID]?.state).toBe('saved');
    await requestQuit();
    // The next start would offer this text after "Absturz".
    expect([...drafts.values()]).toEqual([]);
  });

  it('a word typed into a file and taken back leaves no draft', async () => {
    await openExternal();
    type(TAB, 'neu ');
    await vi.advanceTimersByTimeAsync(DRAFT_DELAY_MS);
    expect(drafts.get(FILE_KEY)?.text).toBe('neu Datei');
    erase(TAB, 'neu '.length);
    await vi.advanceTimersByTimeAsync(DRAFT_DELAY_MS);
    expect([...drafts.values()]).toEqual([]);
  });

  it('a word taken back just before quitting leaves no draft', async () => {
    await openExternal();
    type(TAB, 'neu ');
    await vi.advanceTimersByTimeAsync(DRAFT_DELAY_MS);
    erase(TAB, 'neu '.length);
    await requestQuit();
    expect(usePrompt.getState().queue).toEqual([]);
    expect([...drafts.values()]).toEqual([]);
  });

  it('a file closes after its draft has gone', async () => {
    // Rust finds the draft through the open file.
    await openExternal();
    type(TAB, 'neu ');
    await vi.advanceTimersByTimeAsync(DRAFT_DELAY_MS);
    const release = hold('recovery_discard');
    const closing = useWorkspace.getState().closeTab(TAB);
    await answerPrompt('discard');
    await vi.waitFor(() => {
      expect(calls).toContain('recovery_discard');
    });
    expect(calls).not.toContain('external_close');
    release();
    await closing;
    expect(calls.at(-1)).toBe('external_close');
  });

  it('a draft that is still being written does not outlive the save that follows', async () => {
    await useWorkspace.getState().openDocument(ID);
    attach(ID, 'Anfang');
    type(ID, 'neu ');
    const release = hold('recovery_write');
    await vi.advanceTimersByTimeAsync(DRAFT_DELAY_MS / 2);
    type(ID, 'ganz ');
    await vi.advanceTimersByTimeAsync(DRAFT_DELAY_MS / 2);
    expect(calls).toContain('recovery_write');
    expect(await useWorkspace.getState().save(ID)).toBe(true);
    release();
    await vi.advanceTimersByTimeAsync(0);
    expect([...drafts.values()]).toEqual([]);
  });

  it('the app closes after the drafts of discarded changes have gone', async () => {
    await openExternal();
    type(TAB, 'neu ');
    await vi.advanceTimersByTimeAsync(DRAFT_DELAY_MS);
    const release = hold('recovery_discard');
    const quitting = requestQuit();
    await answerPrompt('discard');
    await vi.waitFor(() => {
      expect(calls).toContain('recovery_discard');
    });
    expect(calls).not.toContain('ui_close_response');
    release();
    await quitting;
    expect(calls.at(-1)).toBe('ui_close_response');
  });

  it('quitting although saving fails keeps the last words as a draft', async () => {
    await useWorkspace.getState().openDocument(ID);
    attach(ID, 'Anfang');
    failing.add('document_save');
    type(ID, 'neu ');
    await vi.advanceTimersByTimeAsync(DRAFT_DELAY_MS);
    expect(drafts.get(ID)?.text).toBe('neu Anfang');
    type(ID, 'ganz ');
    await requestQuit();
    expect(calls).not.toContain('ui_close_response');
    await answerClosePrompt(true);
    expect(drafts.get(ID)?.text).toBe('ganz neu Anfang');
    expect(calls.at(-1)).toBe('ui_close_response');
  });

  it('"Verwerfen" when quitting drops the draft of the file', async () => {
    await openExternal();
    type(TAB, 'neu ');
    await vi.advanceTimersByTimeAsync(DRAFT_DELAY_MS);
    expect(drafts.get(FILE_KEY)?.text).toBe('neu Datei');
    const quitting = requestQuit();
    await answerPrompt('discard');
    await quitting;
    expect([...drafts.values()]).toEqual([]);
  });

  it('"Speichern unter" drops the draft of the first file', async () => {
    await openExternal();
    type(TAB, 'neu ');
    await vi.advanceTimersByTimeAsync(DRAFT_DELAY_MS);
    expect(drafts.get(FILE_KEY)?.text).toBe('neu Datei');
    await useWorkspace.getState().saveAs(TAB, 'Speichern unter');
    expect([...drafts.values()]).toEqual([]);
  });

  it('converting drops the draft in the old format', async () => {
    await useWorkspace.getState().openDocument(ID);
    attach(ID, 'Anfang');
    type(ID, 'neu ');
    await vi.advanceTimersByTimeAsync(DRAFT_DELAY_MS / 2);
    type(ID, 'ganz ');
    await vi.advanceTimersByTimeAsync(DRAFT_DELAY_MS / 2);
    expect(drafts.get(ID)?.format).toBe('txt');
    expect(await useWorkspace.getState().convertDocument(ID, 'pwrite')).toBe(true);
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY_MS * 5);
    // Restored later, plain text would be written into a .pwrite document.
    expect([...drafts.values()]).toEqual([]);
  });

  it('"Später" keeps the text of the crash although the user goes on writing', async () => {
    drafts.set(ID, { text: 'Anfang, dann zwei Stunden Arbeit', format: 'txt' });
    await useWorkspace.getState().openDocument(ID);
    attach(ID, 'Anfang');
    await offerRecovery();
    expect(useRecovery.getState().entries).toHaveLength(1);
    // "Später": the drafts stay for the next start.
    useRecovery.setState({ entries: [], error: null });
    type(ID, 'x');
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY_MS * 5);
    await offerRecovery();
    expect(useRecovery.getState().entries).toHaveLength(1);
  });

  it('what was typed before the question is saved, then the text of the crash replaces it', async () => {
    drafts.set(ID, { text: 'Anfang, dann zwei Stunden Arbeit', format: 'txt' });
    await useWorkspace.getState().openDocument(ID);
    attach(ID, 'Anfang');
    type(ID, 'x');
    await vi.advanceTimersByTimeAsync(DRAFT_DELAY_MS / 2);
    type(ID, 'y');
    await offerRecovery();
    const [entry] = useRecovery.getState().entries;
    // Now the tab has a draft of its own, but is not saved yet.
    await vi.advanceTimersByTimeAsync(DRAFT_DELAY_MS / 2);
    expect([...drafts.keys()].sort()).toEqual([ID, `${ID}.1`]);
    expect(entry && (await restoreDraft(entry))).toBe(true);
    // Rust keeps the first one as a version.
    expect(saved).toEqual(['yxAnfang', 'Anfang, dann zwei Stunden Arbeit']);
    expect(useWorkspace.getState().open[ID]?.savedText).toBe('Anfang, dann zwei Stunden Arbeit');
    expect([...drafts.keys()]).toEqual([]);
    expect(listed()).toEqual([]);
  });

  it('a document that cannot be saved keeps its text and the draft of the crash', async () => {
    drafts.set(ID, { text: 'Text des Absturzes', format: 'txt' });
    await useWorkspace.getState().openDocument(ID);
    attach(ID, 'Anfang');
    await offerRecovery();
    type(ID, 'x');
    failing.add('document_save');
    const [entry] = useRecovery.getState().entries;
    expect(entry && (await restoreDraft(entry))).toBe(false);
    expect(getSession(ID)?.text()).toBe('xAnfang');
    expect(drafts.get(ID)?.text).toBe('Text des Absturzes');
    expect(listed()).toEqual([ID]);
  });

  it('changes in the tab of a file are asked about before the text of the crash replaces them', async () => {
    drafts.set(FILE_KEY, { text: 'Text des Absturzes', format: 'txt' });
    await openExternal();
    type(TAB, 'neu ');
    await vi.advanceTimersByTimeAsync(DRAFT_DELAY_MS);
    await offerRecovery();
    const [entry] = useRecovery.getState().entries;
    let restoring = entry && restoreDraft(entry);
    await answerPrompt('cancel');
    expect(await restoring).toBe(false);
    expect(getSession(TAB)?.text()).toBe('neu Datei');
    expect(listed()).toEqual([`${FILE_KEY}.1`]);

    restoring = entry && restoreDraft(entry);
    await answerPrompt('discard');
    expect(await restoring).toBe(true);
    expect(useWorkspace.getState().open[TAB]).toMatchObject({
      loadedText: 'Text des Absturzes',
      savedText: 'Datei',
      state: 'pending',
    });
    // Until Ctrl+S the draft of the tab holds the text.
    expect([...drafts.entries()].map(([key, draft]) => [key, draft.text])).toEqual([
      [FILE_KEY, 'Text des Absturzes'],
    ]);
    expect(listed()).toEqual([]);
  });

  it('the draft of the crash stays when the tab gets none of its own', async () => {
    drafts.set(FILE_KEY, { text: 'Text des Absturzes', format: 'txt' });
    await offerRecovery();
    failing.add('recovery_write');
    const [entry] = useRecovery.getState().entries;
    expect(entry && (await restoreDraft(entry))).toBe(true);
    expect(useWorkspace.getState().open[TAB]?.loadedText).toBe('Text des Absturzes');
    expect(calls).not.toContain('recovery_drop');
    expect(drafts.get(FILE_KEY)?.text).toBe('Text des Absturzes');
  });

  it('"Alle wiederherstellen" ends with the newest text and loses none', async () => {
    drafts.set(ID, { text: 'Montag', format: 'txt', minute: 1 });
    drafts.set(`${ID}.1`, { text: 'Dienstag', format: 'txt', minute: 2 });
    drafts.set(FILE_KEY, { text: 'Brief von Montag', format: 'txt', minute: 1 });
    drafts.set(`${FILE_KEY}.1`, { text: 'Brief von Dienstag', format: 'txt', minute: 2 });
    await offerRecovery();
    expect(listed()).toHaveLength(4);
    await restoreAllDrafts();
    // The older text of the document is a version.
    expect(saved).toEqual(['Montag', 'Dienstag']);
    expect(useWorkspace.getState().open[TAB]?.loadedText).toBe('Brief von Dienstag');
    // A file has no versions: the older text is still offered.
    expect(listed()).toEqual([FILE_KEY]);
    const [entry] = useRecovery.getState().entries;
    const restoring = entry && restoreDraft(entry);
    await answerPrompt('discard');
    expect(await restoring).toBe(true);
    expect(useWorkspace.getState().open[TAB]?.loadedText).toBe('Brief von Montag');
  });
});
