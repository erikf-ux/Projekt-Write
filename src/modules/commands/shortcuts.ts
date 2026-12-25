/**
 * The one place where shortcuts are handled: a key listener on the window
 * (capture phase), so shortcuts work wherever the focus is.
 *
 * In a code file a few chords belong to the code editor while it has the
 * focus (ADR 0044): `Ctrl + /` comments lines instead of switching the
 * Markdown view, `Alt + ←/→` move by syntax instead of being swallowed.
 * The editor handles them in the bubble phase; what it leaves, the window
 * still keeps from the webview afterwards.
 */
import type { Platform } from '@/types/generated/Platform';
import { chordFromKey, codeEditorChords, commandForChord, suppressedBrowserChords } from './keymap';
import { runCommand } from './registry';
import type { CommandId } from './types';

export interface ShortcutOptions {
  platform: () => Platform;
  bindings: () => ReadonlyMap<CommandId, readonly string[]>;
  /** A dialog records a new shortcut: keys go to it, not to commands. */
  isRecording: () => boolean;
  onConflict: (chord: string) => void;
  /** A dialog or menu lies on top: only `WORK_EVERYWHERE` runs. */
  isCovered?: () => boolean;
}

/** Commands that touch nothing a dialog covers. */
export const WORK_EVERYWHERE: ReadonlySet<string> = new Set<CommandId>([
  'zoom.in',
  'zoom.out',
  'zoom.reset',
  'app.quit',
]);

/** Whether the key press goes to a focused code editor (CodeMirror). */
export function inCodeEditor(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest('.cm-editor') !== null;
}

/**
 * Whether the focused part of the app uses the chord itself: the tree of
 * the Explorer names F2 in `data-own-chords`, which renames the selected
 * row there, not the document of the active tab.
 */
function usedByFocus(target: EventTarget | null, chord: string): boolean {
  const owner = target instanceof Element ? target.closest<HTMLElement>('[data-own-chords]') : null;
  return owner?.dataset['ownChords']?.split(' ').includes(chord) ?? false;
}

function chordOf(event: KeyboardEvent, platform: Platform): string | null {
  return chordFromKey(
    {
      key: event.key,
      ctrlKey: event.ctrlKey,
      altKey: event.altKey,
      shiftKey: event.shiftKey,
      metaKey: event.metaKey,
      altGraph: event.getModifierState('AltGraph'),
    },
    platform,
  );
}

export function handleKeyDown(event: KeyboardEvent, options: ShortcutOptions): void {
  if (event.defaultPrevented || event.isComposing || options.isRecording()) {
    return;
  }
  const chord = chordOf(event, options.platform());
  if (chord === null) {
    return;
  }
  if ((codeEditorChords.has(chord) && inCodeEditor(event.target)) || usedByFocus(event.target, chord)) {
    return;
  }
  const command = commandForChord(options.bindings(), chord);
  if (command === 'conflict') {
    event.preventDefault();
    options.onConflict(chord);
    return;
  }
  if (command !== null) {
    // Also when it does not run: the webview has functions of its own on
    // some of these keys (print, open, new window).
    event.preventDefault();
    if (!WORK_EVERYWHERE.has(command) && options.isCovered?.() === true) {
      return;
    }
    event.stopPropagation();
    void runCommand(command);
    return;
  }
  if (suppressedBrowserChords.has(chord)) {
    event.preventDefault();
  }
}

/** After the code editor: browser functions it left alone stay suppressed. */
export function handleKeyDownAfterEditor(event: KeyboardEvent, platform: Platform): void {
  if (event.defaultPrevented || !inCodeEditor(event.target)) {
    return;
  }
  const chord = chordOf(event, platform);
  if (chord !== null && codeEditorChords.has(chord) && suppressedBrowserChords.has(chord)) {
    event.preventDefault();
  }
}

/** Installs the listeners; returns the function that removes them. */
export function installShortcuts(options: ShortcutOptions, target: Window = window): () => void {
  const listener = (event: KeyboardEvent) => {
    handleKeyDown(event, options);
  };
  const after = (event: KeyboardEvent) => {
    handleKeyDownAfterEditor(event, options.platform());
  };
  target.addEventListener('keydown', listener, { capture: true });
  target.addEventListener('keydown', after);
  return () => {
    target.removeEventListener('keydown', listener, { capture: true });
    target.removeEventListener('keydown', after);
  };
}
