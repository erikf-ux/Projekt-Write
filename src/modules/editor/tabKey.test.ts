/**
 * The Tab key where an indentation is text (plain text, the Markdown source,
 * code blocks), and the way out of the text with the keyboard (ADR 0044,
 * no. 11).
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { closeAllSessions, openSession, type EditorSession } from './session';

function open(format: 'md' | 'txt', text: string, editable = true): EditorSession {
  const session = openSession({
    id: `tab-${String(Math.random())}`,
    format,
    text,
    label: 'Test',
    editable,
    onChange: () => undefined,
    onBlur: () => undefined,
  });
  document.body.append(session.root);
  return session;
}

/** Presses a key in the text; true if the editor used it (else a Tab leaves the text). */
function press(session: EditorSession, key: string, shiftKey = false): boolean {
  const event = new KeyboardEvent('keydown', { key, shiftKey, bubbles: true, cancelable: true });
  session.editor.view.dom.dispatchEvent(event);
  return event.defaultPrevented;
}

/** The position in front of `needle`. */
function before(session: EditorSession, needle: string): number {
  let found = -1;
  session.editor.state.doc.descendants((node, position) => {
    const at = node.isText ? (node.text ?? '').indexOf(needle) : -1;
    if (found === -1 && at >= 0) {
      found = position + at;
    }
  });
  return found;
}

function cursorBefore(session: EditorSession, needle: string): void {
  session.editor.commands.setTextSelection(before(session, needle));
}

/** The Markdown source view of a document. */
function source(text: string): EditorSession {
  const session = open('md', text);
  session.toggleView();
  return session;
}

afterEach(() => {
  closeAllSessions();
});

describe('Tab', () => {
  it('writes a tab into a text file, Shift+Tab takes it back', () => {
    const session = open('txt', 'Name:Anna\n');
    cursorBefore(session, 'Anna');
    expect(press(session, 'Tab')).toBe(true);
    expect(session.text()).toBe('Name:\tAnna\n');
    expect(press(session, 'Tab', true)).toBe(true);
    expect(session.text()).toBe('Name:Anna\n');
  });

  it('replaces text selected within a line, as any typed character', () => {
    const session = open('txt', 'Name: Anna\n');
    const from = before(session, ': ');
    session.editor.commands.setTextSelection({ from, to: from + 2 });
    press(session, 'Tab');
    expect(session.text()).toBe('Name\tAnna\n');
  });

  it('indents a line that is selected as a whole instead of replacing it', () => {
    for (const [format, text, expected] of [
      ['txt', 'eins\nzwei\ndrei\n', 'eins\n\tzwei\ndrei\n'],
      ['md', '```\neins\nzwei\ndrei\n```\n', '```\neins\n  zwei\ndrei\n```\n'],
    ] as const) {
      // Three clicks select the line, Shift+Down also its line break.
      for (const end of ['zwei', 'drei']) {
        const session = open(format, text);
        const from = before(session, 'zwei');
        const to = end === 'zwei' ? from + end.length : before(session, end);
        session.editor.commands.setTextSelection({ from, to });
        press(session, 'Tab');
        expect(session.text()).toBe(expected);
      }
    }
  });

  it('indents every selected line of the Markdown source, and back', () => {
    const session = source('- eins\n- zwei\n- drei\n');
    session.editor.commands.setTextSelection({
      from: before(session, 'eins'),
      to: before(session, '- drei'),
    });
    expect(press(session, 'Tab')).toBe(true);
    // The third line is only touched at its start.
    expect(session.text()).toBe('\t- eins\n\t- zwei\n- drei\n');
    press(session, 'Tab', true);
    press(session, 'Tab', true);
    expect(session.text()).toBe('- eins\n- zwei\n- drei\n');
  });

  it('indents everything selected, but no empty line', () => {
    const session = open('txt', 'eins\n\nzwei\n');
    session.editor.commands.selectAll();
    expect(press(session, 'Tab')).toBe(true);
    expect(session.text()).toBe('\teins\n\n\tzwei\n');
    session.editor.commands.selectAll();
    press(session, 'Tab', true);
    expect(session.text()).toBe('eins\n\nzwei\n');
  });

  it('keeps a line selected as a whole, so that Tab can be pressed again', () => {
    const session = open('txt', 'eins\nzwei\ndrei\n');
    const from = before(session, 'zwei');
    session.editor.commands.setTextSelection({ from, to: from + 4 });
    press(session, 'Tab');
    press(session, 'Tab');
    expect(session.text()).toBe('eins\n\t\tzwei\ndrei\n');
    const { doc, selection } = session.editor.state;
    expect(doc.textBetween(selection.from, selection.to)).toBe('\t\tzwei');
  });

  it('keeps the selection at the same letters in both directions', () => {
    for (const shift of [false, true]) {
      const session = open('txt', '\teins\n\tzwei\n\tdrei\n');
      const from = before(session, 'ins');
      session.editor.commands.setTextSelection({ from, to: before(session, 'wei') });
      press(session, 'Tab', shift);
      const { doc, selection } = session.editor.state;
      expect(doc.textBetween(selection.from, selection.to, '\n')).toBe(shift ? 'ins\nz' : 'ins\n\t\tz');
      expect(session.editor.can().undo()).toBe(true);
      session.editor.commands.undo();
      expect(session.text()).toBe('\teins\n\tzwei\n\tdrei\n');
    }
  });

  it('indents a long text in one step', () => {
    const count = 5000;
    const session = open('txt', Array.from({ length: count }, (_, i) => `Zeile ${String(i)}`).join('\n'));
    session.editor.commands.selectAll();
    let steps = 0;
    session.editor.on('transaction', ({ transaction }) => {
      steps += transaction.steps.length;
    });
    press(session, 'Tab');
    expect(steps).toBe(1);
    expect(
      session
        .text()
        .split('\n')
        .every((line) => line.startsWith('\tZeile ')),
    ).toBe(true);
  });

  it('takes back an indentation with spaces from anywhere in the line', () => {
    const session = open('txt', 'eins\n    zwei\n');
    session.editor.commands.setTextSelection(before(session, 'wei'));
    press(session, 'Tab', true);
    expect(session.text()).toBe('eins\n  zwei\n');
  });

  it('writes two spaces in a code block, also inside a list', () => {
    for (const [text, expected] of [
      ['```\nif a:\nb = 1\n```\n', '```\nif a:\n  b = 1\n```\n'],
      ['- Punkt\n- ```\n  if a:\n  b = 1\n  ```\n', '- Punkt\n- ```\n  if a:\n    b = 1\n  ```\n'],
    ] as const) {
      const session = open('md', text);
      cursorBefore(session, 'b = 1');
      expect(press(session, 'Tab')).toBe(true);
      expect(session.text()).toBe(expected);
      press(session, 'Tab', true);
      expect(session.text()).toBe(text);
    }
  });

  it('indents the selected lines of a code block, not their neighbours', () => {
    const session = open('md', '```\na\nb\nc\nd\n```\n');
    session.editor.commands.setTextSelection({ from: before(session, 'b'), to: before(session, 'd') - 1 });
    press(session, 'Tab');
    expect(session.text()).toBe('```\na\n  b\n  c\nd\n```\n');
  });

  it('keeps its meaning in rich text: a list item goes one level in', () => {
    const session = open('md', '- eins\n- zwei\n');
    cursorBefore(session, 'zwei');
    expect(press(session, 'Tab')).toBe(true);
    expect(session.text()).toBe('- eins\n  - zwei\n');
  });

  it('is left to the webview in a paragraph and in a read-only text', () => {
    const rich = open('md', 'Text\n');
    expect(press(rich, 'Tab')).toBe(false);
    const locked = open('txt', 'Text\n', false);
    expect(press(locked, 'Tab')).toBe(false);
    expect(locked.text()).toBe('Text\n');
  });
});

describe('Escape, then Tab', () => {
  it.each([
    ['a text file', () => open('txt', 'Text\n'), 'Text'],
    ['the Markdown source', () => source('Text\n'), 'Text'],
    ['a code block', () => open('md', '```\nText\n```\n'), 'Text'],
    ['the last cell of a table', () => open('md', '| A   |\n| --- |\n| Text |\n'), 'Text'],
    ['a list', () => open('md', '- eins\n- Text\n'), 'Text'],
  ])('leaves %s without changing it', (_where, create, needle) => {
    for (const shift of [false, true]) {
      const session = create();
      cursorBefore(session, needle);
      const text = session.text();
      press(session, 'Escape');
      if (shift) {
        press(session, 'Shift', true);
      }
      expect(press(session, 'Tab', shift)).toBe(false);
      expect(session.text()).toBe(text);
    }
  });

  it.each([
    [
      'another key',
      (session: EditorSession) => {
        press(session, 'ArrowLeft');
      },
    ],
    [
      'a click into the text',
      (session: EditorSession) => {
        // jsdom has no layout to find the place of the click.
        vi.spyOn(session.editor.view, 'posAtCoords').mockReturnValue(null);
        session.editor.view.dom.dispatchEvent(
          new MouseEvent('mousedown', { bubbles: true, cancelable: true }),
        );
      },
    ],
  ])('counts only until %s', (_what, act) => {
    const session = open('txt', 'Text\n');
    session.editor.commands.setTextSelection(1);
    press(session, 'Escape');
    act(session);
    expect(press(session, 'Tab')).toBe(true);
    expect(session.text()).toBe('\tText\n');
  });
});
