/**
 * What typing Markdown does in rich text (section 12: "Markdown-Kürzel …
 * direkt wirken"), and what it leaves alone.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { closeAllSessions, openSession, type EditorSession } from './session';

function richSession(text = ''): EditorSession {
  const session = openSession({
    id: `typing-${String(Math.random())}`,
    format: 'md',
    text,
    label: 'Test',
    editable: true,
    onChange: () => undefined,
    onBlur: () => undefined,
  });
  document.body.append(session.root);
  session.editor.commands.focus('end');
  return session;
}

/** Types `text` character by character through the input rules, as the webview reports it. */
function type(session: EditorSession, text: string): void {
  const { view } = session.editor;
  for (const character of text) {
    const { from, to } = view.state.selection;
    const plain = () => view.state.tr.insertText(character, from, to);
    if (view.someProp('handleTextInput', (handle) => handle(view, from, to, character, plain)) !== true) {
      view.dispatch(plain());
    }
  }
}

function press(session: EditorSession, key: string, shiftKey = false): void {
  const { view } = session.editor;
  const event = new KeyboardEvent('keydown', { key, shiftKey, bubbles: true, cancelable: true });
  view.someProp('handleKeyDown', (handle) => handle(view, event));
}

/** Puts the cursor behind (or in front of) the text `needle`. */
function cursorAt(session: EditorSession, needle: string, behind = true): void {
  session.editor.state.doc.descendants((node, position) => {
    const at = node.isText ? (node.text ?? '').indexOf(needle) : -1;
    if (at >= 0) {
      session.editor.commands.setTextSelection(position + at + (behind ? needle.length : 0));
    }
  });
}

/** The linked text and its address, for every link. */
function links(session: EditorSession): [string, string][] {
  const found: [string, string][] = [];
  session.editor.state.doc.descendants((node) => {
    const link = node.marks.find((mark) => mark.type.name === 'link');
    if (link) {
      found.push([node.text ?? '', String(link.attrs['href'])]);
    }
  });
  return found;
}

/** The names of all marks in the document. */
function marks(session: EditorSession): string[] {
  const names = new Set<string>();
  session.editor.state.doc.descendants((node) => {
    node.marks.forEach((mark) => names.add(mark.type.name));
  });
  return [...names];
}

afterEach(() => {
  closeAllSessions();
});

describe('typing', () => {
  it.each([['5 * 3 * 2 = 30'], ['Preis * Menge * Rabatt'], ['a ** b ** c'], ['Zeile ~~ Zeile ~~ Ende']])(
    'keeps the characters of ordinary text: %s',
    (text) => {
      const session = richSession();
      type(session, text);
      expect(session.editor.state.doc.textContent).toBe(text);
      expect(marks(session)).toEqual([]);
    },
  );

  it.each([
    ['*kursiv* ', '*kursiv*\n'],
    ['**fett** ', '**fett**\n'],
    ['~~weg~~ ', '~~weg~~\n'],
    ['`code` ', '`code`\n'],
  ])('still formats what is written as Markdown: %s', (text, saved) => {
    const session = richSession();
    type(session, text);
    expect(session.text()).toBe(saved);
  });

  it.each([
    ['- [ ] Milch', '- [ ] Milch\n'],
    ['- [x] Brot', '- [x] Brot\n'],
    ['* [ ] Milch', '- [ ] Milch\n'],
  ])('makes a task from the Markdown of a task: %s', (text, saved) => {
    const session = richSession();
    type(session, text);
    expect(session.text()).toBe(saved);
  });

  it('reads the signs in pasted text as Markdown does', () => {
    const session = richSession();
    session.editor.view.pasteHTML('<p>5 * 3 * 2 *und* a ** b ** c</p>');
    expect(session.editor.state.doc.textContent).toBe('5 * 3 * 2 und a ** b ** c');
    expect(marks(session)).toEqual(['italic']);
  });

  it('makes a task of one bullet item, with the items inside it', () => {
    const session = richSession('- Brot\n- Milch\n  - fettarm\n- Käse\n');
    cursorAt(session, 'Milch', false);
    type(session, '[x] ');
    type(session, 'Frische ');
    expect(session.text()).toBe('- Brot\n\n* [x] Frische Milch\n  - fettarm\n\n- Käse\n');
    expect(session.saveRequest()).toMatchObject({ kind: 'text' });
    // First the characters as they were typed, then the text before them.
    session.editor.commands.undo();
    expect(session.text()).toBe('- Brot\n- \\[x] Milch\n  - fettarm\n- Käse\n');
    session.editor.commands.undo();
    expect(session.text()).toBe('- Brot\n- Milch\n  - fettarm\n- Käse\n');
  });

  it('adds such a task to the task list above', () => {
    const session = richSession('- [ ] Brot\n\nText\n');
    session.editor.commands.setTextSelection({
      from: session.editor.state.doc.content.size - 5,
      to: session.editor.state.doc.content.size - 1,
    });
    type(session, '- ');
    type(session, '[ ] Milch');
    expect(session.text()).toBe('- [ ] Brot\n- [ ] Milch\n');
  });

  it('gives the brackets back with Backspace', () => {
    const session = richSession();
    type(session, '- [ ] ');
    press(session, 'Backspace');
    expect(session.editor.state.doc.textContent).toBe('[ ] ');
    expect(session.editor.state.doc.firstChild?.type.name).toBe('bulletList');
  });

  it('makes a link from the Markdown of a link', () => {
    const session = richSession();
    type(session, 'Siehe [hier](https://example.org) ');
    expect(session.text()).toBe('Siehe [hier](https://example.org)\n');
  });

  it.each([
    ['Siehe https://example.org, dann weiter', 'https://example.org'],
    ['Siehe https://example.org. Dann weiter', 'https://example.org'],
    ['Siehe www.example.org. Dann weiter', 'www.example.org'],
    ['Schreib an anna@example.org. Danke', 'anna@example.org'],
  ])('links an address that a comma or full stop follows: %s', (text, address) => {
    const session = richSession();
    type(session, text);
    let linked = '';
    session.editor.state.doc.descendants((node) => {
      if (node.marks.some((mark) => mark.type.name === 'link')) {
        linked += node.text ?? '';
      }
    });
    expect(linked).toBe(address);
  });

  it.each([
    ['(siehe https://example.org). ', [['https://example.org', 'https://example.org']]],
    ['„www.example.org“ ', [['www.example.org', 'http://www.example.org']]],
    ['An anna@example.org: ', [['anna@example.org', 'mailto:anna@example.org']]],
    [
      'https://de.wikipedia.org/wiki/Tee_(Pflanze), ',
      [['https://de.wikipedia.org/wiki/Tee_(Pflanze)', 'https://de.wikipedia.org/wiki/Tee_(Pflanze)']],
    ],
    ['Wir sind da.Am Abend, usw. ', []],
  ])('leaves brackets, quotes and signs around an address out of the link: %s', (text, expected) => {
    const session = richSession();
    type(session, text);
    expect(links(session)).toEqual(expected);
  });

  it('links an address at the end of a sentence and of a paragraph', () => {
    for (const shift of [false, true]) {
      const session = richSession();
      type(session, 'Siehe https://example.org.');
      expect(links(session)).toEqual([]);
      press(session, 'Enter', shift);
      expect(links(session)).toEqual([['https://example.org', 'https://example.org']]);
    }
  });

  it('does not bring back a link that was removed, nor link in code', () => {
    const session = richSession();
    type(session, 'https://example.org, dann ');
    session.editor.commands.selectAll();
    session.editor.commands.unsetLink();
    session.editor.commands.focus('end');
    press(session, 'Backspace');
    session.editor.commands.deleteRange({ from: 22, to: 27 });
    expect(links(session)).toEqual([]);
    const code = richSession('```\nx\n```\n');
    type(code, ' https://example.org, ');
    expect(links(code)).toEqual([]);
  });

  it('does not put the comma after a link into the link', () => {
    const session = richSession('Siehe [hier](https://example.org)\n');
    type(session, ', denn');
    expect(session.text()).toBe('Siehe [hier](https://example.org), denn\n');
  });
});
