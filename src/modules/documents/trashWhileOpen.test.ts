/**
 * The structural undo and redo can put a document into the trash that is
 * open in a tab: it is saved and its tab closes, as when deleting it.
 */
import { clearMocks, mockIPC } from '@tauri-apps/api/mocks';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { closeAllSessions, getSession, openSession } from '@/modules/editor/session';
import { mediaColumns } from '@/modules/media/mediaColumns';
import { useUi } from '@/modules/settings/uiStore';
import { useStructure } from '@/modules/structure/structureStore';
import type { DocumentSummary } from '@/types/generated/DocumentSummary';
import { documentColumns } from './documentColumns';
import { AUTOSAVE_DELAY_MS, setDocumentSource, useWorkspace } from './workspaceStore';

const ID = '1f8a9a4e-6c39-4d6b-9b7e-6c0f5d2a1b3c';
let deletedAt: string | null = null;
let stored = 'Anfang';
let calls: [command: string, request: Record<string, unknown>][] = [];
/** Runs while Rust does the structural step. */
let duringStep: () => void = () => undefined;

function summary(): DocumentSummary {
  return {
    id: ID,
    title: 'Roman',
    format: 'txt',
    sizeBytes: 0,
    createdAt: '2026-11-05T09:00:00.000Z',
    updatedAt: '2026-11-05T09:00:00.000Z',
    originalName: null,
    favoritedAt: null,
    lastOpenedAt: null,
    archivedAt: null,
    deletedAt,
  };
}

const DELETE_STEP = { action: 'documentDelete', subject: 'Roman' };

function answer(command: string, request: Record<string, unknown>): unknown {
  calls.push([command, request]);
  switch (command) {
    case 'documents_list':
      return documentColumns(deletedAt === null ? [summary()] : []);
    case 'documents_trash':
      return deletedAt === null ? [] : [summary()];
    case 'document_read':
      return { document: summary(), text: stored, readOnly: false };
    case 'document_delete':
      deletedAt = '2026-11-05T10:00:00.000Z';
      return summary();
    case 'document_save':
      if (deletedAt !== null) {
        // `documents.rs`: DocumentError::InTrash.
        throw { code: 'DOCUMENT_NOT_FOUND', messageKey: 'error.documentNotFound' };
      }
      stored = String(request['text']);
      return summary();
    case 'structure_undo':
    case 'structure_redo':
      duringStep();
      deletedAt = command === 'structure_redo' ? '2026-11-05T10:05:00.000Z' : null;
      return {
        step: DELETE_STEP,
        subjectId: null,
        subnets: [],
        tags: [],
        documents: [],
        media: [],
        history: { undo: null, redo: DELETE_STEP },
      };
    case 'structure_history':
      return { undo: DELETE_STEP, redo: null };
    case 'media_list':
      return mediaColumns([]);
    case 'media_trash':
      return [];
    default:
      return null;
  }
}

describe('a document that goes to the trash while it is open', () => {
  beforeEach(async () => {
    vi.useFakeTimers();
    deletedAt = null;
    stored = 'Anfang';
    calls = [];
    duringStep = () => undefined;
    mockIPC((command, args) => answer(command, (args as { request: Record<string, unknown> }).request));
    await useWorkspace.getState().reset();
    await useWorkspace.getState().refresh();
  });

  afterEach(() => {
    vi.useRealTimers();
    clearMocks();
    closeAllSessions();
    useWorkspace.setState({ tabs: [], open: {}, active: null });
    useUi.setState({ notice: null });
  });

  /** Deleted, brought back with "Rückgängig" and open again: "Wiederholen" is possible. */
  async function openAgain(): Promise<void> {
    const workspace = useWorkspace.getState;
    expect(await workspace().deleteDocument(ID)).toBe(true);
    expect(await useStructure.getState().undo()).toBeNull();
    await workspace().openDocument(ID);
    const session = openSession({
      id: ID,
      format: 'txt',
      text: 'Anfang',
      label: 'Roman',
      editable: true,
      onChange: () => {
        workspace().edit(ID);
      },
      onBlur: () => undefined,
    });
    setDocumentSource(ID, session);
  }

  function type(text: string): void {
    getSession(ID)?.editor.commands.insertContentAt(1, text);
  }

  it('"Wiederholen" of a deletion closes the tab after saving, as deleting does', async () => {
    const workspace = useWorkspace.getState;
    await openAgain();
    type('Neuer Absatz. ');
    expect(await useStructure.getState().redo()).toBeNull();
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY_MS * 3);
    const state = {
      tabOpen: workspace().tabs.includes(ID),
      inList: workspace().documents.some((document) => document.id === ID),
      state: workspace().open[ID]?.state,
      canClose: await workspace().closeTab(ID),
      saved: stored.includes('Neuer Absatz.'),
    };
    expect(state).toEqual({ tabOpen: false, inList: false, state: undefined, canClose: true, saved: true });
  });

  it('the step waits for the answer to the loss warning', async () => {
    await openAgain();
    setDocumentSource(ID, {
      saveRequest: () => ({ kind: 'blocked', losses: [{ kind: 'tableMergedCells', block: 0, excerpt: '' }] }),
      acceptLosses: () => undefined,
    });
    type('Neuer Absatz. ');
    expect(await useStructure.getState().redo()).toBeNull();
    expect(calls.map(([command]) => command)).not.toContain('structure_redo');
    expect(useUi.getState().notice?.key).toBe('document.answerWarning');
    expect(useWorkspace.getState().open[ID]?.state).toBe('blocked');
  });

  it('what is typed while the step runs stays as a draft', async () => {
    await openAgain();
    duringStep = () => {
      type('Neuer Absatz. ');
    };
    expect(await useStructure.getState().redo()).toBeNull();
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY_MS * 3);
    expect(useWorkspace.getState().tabs).toEqual([]);
    const drafts = calls.filter(([command]) => command.startsWith('recovery_'));
    expect(drafts.at(-1)).toMatchObject(['recovery_write', { text: 'Neuer Absatz. Anfang' }]);
  });
});
