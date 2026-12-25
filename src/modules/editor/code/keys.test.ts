/**
 * The keys of a VS Code user on Windows with a German keyboard, through the
 * shortcut handler of the app and CodeMirror.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  Object.defineProperty(window.navigator, 'platform', { value: 'Win32', configurable: true });
});

import { EditorView } from '@codemirror/view';
import { currentCompletions } from '@codemirror/autocomplete';
import { EditorSelection } from '@codemirror/state';
import { foldedRanges } from '@codemirror/language';
import { closeAllSessions } from '../session';
import { openCodeSession, type CodeSession } from './codeSession';
import { effectiveKeybindings, defaultKeybindings } from '@/modules/commands/keymap';
import { installShortcuts } from '@/modules/commands/shortcuts';
import type { CommandId } from '@/modules/commands/types';
import type { CodeLanguage } from '@/types/generated/CodeLanguage';

let uninstall: () => void = () => undefined;

function open(text: string, language: CodeLanguage = 'python', fileName = 'a.py'): CodeSession {
  const session = openCodeSession({
    id: 'ext:keys',
    text,
    language,
    fileName,
    label: 'Code',
    editable: true,
    onChange: vi.fn(),
    onBlur: vi.fn(),
  });
  document.body.append(session.root);
  return session;
}

function view(session: CodeSession): EditorView {
  const found = EditorView.findFromDOM(session.root);
  if (!found) {
    throw new Error('no editor');
  }
  return found;
}

interface Modifiers {
  ctrl?: boolean;
  shift?: boolean;
  alt?: boolean;
}

/** A key press as Chromium on Windows reports it. Returns whether something handled it. */
function press(
  session: CodeSession,
  key: string,
  keyCode: number,
  modifiers: Modifiers = {},
  code = '',
): boolean {
  const event = new KeyboardEvent('keydown', {
    key,
    code,
    ctrlKey: modifiers.ctrl ?? false,
    shiftKey: modifiers.shift ?? false,
    altKey: modifiers.alt ?? false,
    bubbles: true,
    cancelable: true,
  });
  Object.defineProperty(event, 'keyCode', { value: keyCode });
  view(session).contentDOM.dispatchEvent(event);
  return event.defaultPrevented;
}

/** Types one character as the input handler of CodeMirror sees it. */
function typeText(session: CodeSession, text: string): void {
  const editor = view(session);
  for (const character of text) {
    const { from, to } = editor.state.selection.main;
    const handled = editor.state.facet(EditorView.inputHandler).some((handler) =>
      handler(editor, from, to, character, () =>
        editor.state.update({
          changes: { from, to, insert: character },
          selection: { anchor: from + character.length },
          userEvent: 'input.type',
        }),
      ),
    );
    if (!handled) {
      editor.dispatch(
        editor.state.changeByRange((range) => ({
          changes: { from: range.from, to: range.to, insert: character },
          range: EditorSelection.cursor(range.from + character.length),
        })),
        { userEvent: 'input.type' },
      );
    }
  }
}

const cursors = (session: CodeSession) =>
  view(session).state.selection.ranges.map((range) => [range.from, range.to]);

describe('keys as in VS Code (Windows, German keyboard)', () => {
  beforeEach(() => {
    const ids = Object.keys(defaultKeybindings) as CommandId[];
    const bindings = effectiveKeybindings(ids, {});
    uninstall = installShortcuts({
      platform: () => 'windows',
      bindings: () => bindings,
      isRecording: () => false,
      onConflict: () => undefined,
    });
  });

  afterEach(() => {
    uninstall();
    closeAllSessions();
    document.body.innerHTML = '';
  });

  it('Tab takes the marked suggestion', async () => {
    const session = open('rechnung = 1\n\n');
    session.goToLine(2);
    typeText(session, 'rech');
    press(session, ' ', 32, { ctrl: true });
    await vi.waitFor(() => {
      expect(currentCompletions(view(session).state).map((entry) => entry.label)).toContain('rechnung');
    });
    await new Promise((resolve) => setTimeout(resolve, 120));
    press(session, 'Tab', 9);
    expect(session.text()).toBe('rechnung = 1\nrechnung\n');
  });

  it('Enter takes the marked suggestion', async () => {
    const session = open('rechnung = 1\n\n');
    session.goToLine(2);
    typeText(session, 'rech');
    press(session, ' ', 32, { ctrl: true });
    await vi.waitFor(() => {
      expect(currentCompletions(view(session).state).map((entry) => entry.label)).toContain('rechnung');
    });
    await new Promise((resolve) => setTimeout(resolve, 120));
    press(session, 'Enter', 13);
    expect(session.text()).toBe('rechnung = 1\nrechnung\n');
  });

  it('Tab at a cursor inside a line inserts space there', () => {
    const session = open('x = 1# Zahl\n');
    session.restoreSelection(5, 5);
    press(session, 'Tab', 9);
    // VS Code: up to the next tab stop.
    expect(session.text()).toBe('x = 1   # Zahl\n');
  });

  it('Ctrl+L selects the line', () => {
    const session = open('eins\nzwei\ndrei\n');
    session.restoreSelection(6, 6);
    press(session, 'l', 76, { ctrl: true });
    expect(session.selectedText()).toBe('zwei\n');
  });

  it('Ctrl+Shift+L selects every occurrence of the word at the cursor', () => {
    const session = open('wert = 1\nprint(wert)\nwert += 1\n');
    session.restoreSelection(2, 2);
    press(session, 'L', 76, { ctrl: true, shift: true });
    expect(cursors(session)).toHaveLength(3);
  });

  it('Ctrl+Shift+L after Ctrl+D selects the remaining occurrences', () => {
    const session = open('wert = 1\nprint(wert)\nwert += 1\n');
    session.restoreSelection(2, 2);
    press(session, 'd', 68, { ctrl: true });
    press(session, 'd', 68, { ctrl: true });
    expect(cursors(session)).toHaveLength(2);
    press(session, 'L', 76, { ctrl: true, shift: true });
    expect(cursors(session)).toHaveLength(3);
  });

  it('Ctrl+Shift+Enter opens a line above', () => {
    const session = open('eins\nzwei\n');
    session.restoreSelection(7, 7);
    press(session, 'Enter', 13, { ctrl: true, shift: true });
    expect(session.text()).toBe('eins\n\nzwei\n');
  });

  it('Ctrl+Shift+Z is redo, as in the other documents of the app', () => {
    const session = open('x\n');
    session.insertText('neu ');
    press(session, 'z', 90, { ctrl: true });
    expect(session.text()).toBe('x\n');
    press(session, 'Z', 90, { ctrl: true, shift: true });
    expect(session.text()).toBe('neu x\n');
  });

  it('Ctrl+Y is redo', () => {
    const session = open('x\n');
    session.insertText('neu ');
    press(session, 'z', 90, { ctrl: true });
    press(session, 'y', 89, { ctrl: true });
    expect(session.text()).toBe('neu x\n');
  });

  it('Ctrl+U takes the last cursor back', () => {
    const session = open('wert = 1\nprint(wert)\nwert += 1\n');
    session.restoreSelection(2, 2);
    for (let round = 0; round < 3; round += 1) {
      press(session, 'd', 68, { ctrl: true });
    }
    expect(cursors(session)).toHaveLength(3);
    press(session, 'u', 85, { ctrl: true });
    expect(cursors(session)).toHaveLength(2);
  });

  it('folding: Ctrl+Shift+ß folds, Ctrl+Shift+´ unfolds (the keys of VS Code)', async () => {
    const session = open('def f():\n    a = 1\n    return a\n\nx = 1\n');
    session.restoreSelection(3, 3);
    await vi.waitFor(() => {
      press(session, '?', 219, { ctrl: true, shift: true }, 'Minus');
      expect(foldedRanges(view(session).state).size).toBe(1);
    });
    press(session, 'Dead', 221, { ctrl: true, shift: true }, 'Equal');
    expect(foldedRanges(view(session).state).size).toBe(0);
  });

  it('Ctrl+Shift+^ jumps to the matching bracket (the key of VS Code)', () => {
    const session = open('f(a, (b), c)\n');
    session.restoreSelection(1, 1);
    press(session, 'Dead', 220, { ctrl: true, shift: true }, 'Backquote');
    expect(session.selection().head).toBe(12);
  });

  it('comments: Ctrl+Shift+7 and Ctrl+#', async () => {
    const session = open('x = 1\ny = 2\n');
    await vi.waitFor(() => {
      session.restoreSelection(0, 0);
      press(session, '/', 55, { ctrl: true, shift: true });
      expect(session.text()).toBe('# x = 1\ny = 2\n');
    });
    press(session, '#', 191, { ctrl: true });
    expect(session.text()).toBe('x = 1\ny = 2\n');
  });

  it('lines: Ctrl+Enter, Ctrl+Shift+K, Alt+arrows, Shift+Alt+arrows', () => {
    const session = open('a\nb\nc\n');
    session.restoreSelection(0, 0);
    press(session, 'Enter', 13, { ctrl: true });
    expect(session.text()).toBe('a\n\nb\nc\n');
    press(session, 'K', 75, { ctrl: true, shift: true });
    expect(session.text()).toBe('a\nb\nc\n');
    session.goToLine(1);
    press(session, 'ArrowDown', 40, { alt: true });
    expect(session.text()).toBe('b\na\nc\n');
    press(session, 'ArrowDown', 40, { alt: true, shift: true });
    expect(session.text()).toBe('b\na\na\nc\n');
    press(session, 'ArrowUp', 38, { alt: true });
    expect(session.text()).toBe('b\na\na\nc\n');
  });

  it('brackets: closed, typed over, around a selection, removed in pairs', () => {
    const session = open('');
    typeText(session, 'f(');
    expect(session.text()).toBe('f()');
    typeText(session, ')');
    expect(session.text()).toBe('f()');
    session.restoreSelection(0, 1);
    typeText(session, '(');
    expect(session.text()).toBe('(f)()');
    session.restoreSelection(4, 4);
    press(session, 'Backspace', 8);
    expect(session.text()).toBe('(f)');
  });

  it('Shift+Alt+A comments a block', async () => {
    const session = open('let a = 1;\n', 'javascript', 'a.js');
    await vi.waitFor(() => {
      session.restoreSelection(4, 5);
      press(session, 'A', 65, { alt: true, shift: true });
      expect(session.text()).toBe('let /* a */ = 1;\n');
    });
  });

  it('Tab goes to the next tab stop, and indents the lines of a selection', () => {
    const session = open('    a\n    b\n');
    session.restoreSelection(2, 2);
    press(session, 'Tab', 9);
    expect(session.text()).toBe('      a\n    b\n');
    session.restoreSelection(0, 13);
    press(session, 'Tab', 9);
    expect(session.text()).toBe('          a\n        b\n');
    press(session, 'Tab', 9, { shift: true });
    expect(session.text()).toBe('      a\n    b\n');
  });

  it('Tab writes a tab in files indented with tabs', () => {
    const session = open('func f() {\n\ta := 1\n}\n', 'go', 'a.go');
    session.restoreSelection(18, 18);
    press(session, 'Tab', 9);
    expect(session.text()).toBe('func f() {\n\ta := 1\t\n}\n');
  });
});
