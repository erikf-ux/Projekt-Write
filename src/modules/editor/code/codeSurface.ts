/**
 * What the app needs of a code session (ADR 0044) without loading
 * CodeMirror. The session itself lives in `codeSession.ts`, a part of the
 * bundle that is loaded with the first code tab (decision 8).
 */
import { create } from 'zustand';
import type { CodeLanguage } from '@/types/generated/CodeLanguage';
import { getTextSession, type TextSession } from '../session';

/** How lines are indented: one tab, or a number of spaces. */
export interface Indentation {
  unit: 'tab' | 'spaces';
  /** Spaces per level; for tabs the width a tab is shown with. */
  size: number;
}

/** What the status bar shows of a code tab. */
export interface CodeStatus {
  /** Line and column of the cursor, from 1; a tab counts as its width. */
  line: number;
  column: number;
  /** Characters selected, 0 without a selection. */
  selected: number;
  indentation: Indentation;
  wrap: boolean;
}

export interface CodeSessionOptions {
  id: string;
  text: string;
  language: CodeLanguage;
  /** Name of the file: `.tsx` needs JSX in the parser. */
  fileName: string;
  /** Accessible name of the editor. */
  label: string;
  editable: boolean;
  onChange: () => void;
  onBlur: () => void;
}

/** A code session as the rest of the app sees it. */
export interface CodeSurface extends TextSession {
  readonly kind: 'code';
  /** Number of lines of the text. */
  lineCount(): number;
  /** Puts the cursor at the start of `line` (from 1), at `column` if given. */
  goToLine(line: number, column?: number): void;
  /** Line wrapping on or off (`Alt + Z`); returns the new state. */
  toggleWrap(): boolean;
  /** Closes or opens every fold. */
  foldAll(): void;
  unfoldAll(): void;
  /** Comments the selected lines out or in (`Ctrl + /`). */
  toggleComment(): void;
  /**
   * "Neu laden": puts the text of the file in place of the current one, as
   * one change the user can undo. Cursor, folds and the find bar stay.
   */
  replaceText(text: string): void;
  /** A file saved under another name may have another language. */
  setLanguage(language: CodeLanguage, fileName: string): void;
  /** Whether the text can be changed. */
  isEditable(): boolean;
  /**
   * A right click outside the selection moves the cursor there, as in
   * text documents. False if the point is not on the text.
   */
  placeCursorAt(x: number, y: number): boolean;
  /** Where the cursor is on screen (the context menu from the keyboard). */
  cursorCoords(): { x: number; y: number } | null;
  /** Deletes the selection (cut when the webview cannot cut itself). */
  deleteSelection(): void;
  selectAll(): void;
  /** Whether long lines wrap. */
  wraps(): boolean;
}

/** The code session of a tab, if it shows a code file. */
export function getCodeSession(id: string): CodeSurface | undefined {
  const session = getTextSession(id);
  return session?.kind === 'code' ? (session as CodeSurface) : undefined;
}

interface CodeStatusStore {
  byTab: Record<string, CodeStatus>;
  set: (id: string, status: CodeStatus) => void;
  remove: (id: string) => void;
}

export const useCodeStatus = create<CodeStatusStore>((set) => ({
  byTab: {},
  set: (id, status) => {
    set((state) => ({ byTab: { ...state.byTab, [id]: status } }));
  },
  remove: (id) => {
    set((state) => ({
      byTab: Object.fromEntries(Object.entries(state.byTab).filter(([key]) => key !== id)),
    }));
  },
}));

type CodeModule = typeof import('./codeSession');

let loading: Promise<CodeModule> | null = null;

/** Loads CodeMirror once, with the first code tab. */
export function loadCodeEditor(): Promise<CodeModule> {
  loading ??= import('./codeSession').catch((error: unknown) => {
    // A failed load (should not happen offline: the part is in the app) can be retried.
    loading = null;
    throw error;
  });
  return loading;
}
