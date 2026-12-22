/**
 * The lists of the start – documents, structure and media – are asked for
 * as soon as Rust reports the library open, while the workbench renders
 * for the first time (Phase 22, ADR 0042). The workbench takes the answers
 * over when it loads that library. Anything else asks again.
 */
import { call, type CommandResult } from '@/services/ipc';
import type { DocumentColumns } from '@/types/generated/DocumentColumns';
import type { MediaColumns } from '@/types/generated/MediaColumns';
import type { StructureState } from '@/types/generated/StructureState';

export interface StartLists {
  documents: Promise<CommandResult<DocumentColumns>>;
  structure: Promise<CommandResult<StructureState>>;
  media: Promise<CommandResult<MediaColumns>>;
}

/** Answers older than this are not taken over: the library may have changed since. */
const MAX_AGE_MS = 10_000;

let early: { key: string; at: number; lists: StartLists } | null = null;

/** Asks for the lists of the library `key` (its display path) now. */
export function askStartListsEarly(key: string): void {
  early = {
    key,
    at: performance.now(),
    lists: {
      documents: call('documents_list', {}),
      structure: call('structure_state', {}),
      media: call('media_list', {}),
    },
  };
}

/**
 * The lists asked for early for the library `key`, once; `null` if none
 * were asked for, for another library or too long ago.
 */
export function takeStartLists(key: string): StartLists | null {
  const taken = early;
  early = null;
  if (taken === null || taken.key !== key || performance.now() - taken.at > MAX_AGE_MS) {
    return null;
  }
  return taken.lists;
}
