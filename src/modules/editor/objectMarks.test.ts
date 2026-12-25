/**
 * Bold, italic, a link … over a selection that holds a line break, a
 * picture, a PDF reference or a footnote mark, in a Markdown document:
 * formatting means nothing on such an object, so it is written without and
 * saving has nothing to ask.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { closeAllSessions, openSession, type EditorSession } from './session';

const ID = '0b8f8f4e-6d0e-4f3e-9a3c-2a1d3c4b5e6f';

function richSession(text: string): EditorSession {
  const session = openSession({
    id: `marks-${String(Math.random())}`,
    format: 'md',
    text,
    label: 'Test',
    editable: true,
    onChange: () => undefined,
    onBlur: () => undefined,
  });
  document.body.append(session.root);
  return session;
}

/** Selects the whole first paragraph. */
function selectFirstBlock(session: EditorSession): void {
  const block = session.editor.state.doc.firstChild;
  session.editor.commands.setTextSelection({ from: 1, to: 1 + (block?.content.size ?? 0) });
}

/** The visible text of a document as it is read from Markdown. */
function shownText(markdown: string): string {
  const session = richSession(markdown);
  return session.editor.state.doc.textBetween(0, session.editor.state.doc.content.size, '|', (leaf) =>
    leaf.type.name === 'hardBreak' ? '⏎' : '◻',
  );
}

afterEach(() => {
  closeAllSessions();
});

describe('a line break below a picture', () => {
  // New pictures have a side, so they are written as `<img …>`; alone on
  // its line that would start an HTML block with the text inside.
  it.each(['', '- ', '> '])('keeps the text below it: %j', (prefix) => {
    const session = richSession(`${prefix}Anfang\n`);
    session.editor.commands.setTextSelection({
      from: session.editor.state.selection.$from.start(),
      to: session.editor.state.selection.$from.end(),
    });
    session.insertMedia([{ kind: 'image', id: ID, alt: 'Bild' }]);
    session.editor.chain().insertContent(' ').setHardBreak().insertContent('Text darunter').run();
    expect(session.saveRequest()).toEqual({
      kind: 'text',
      text: `${prefix}<img src="pwmedia://${ID}" alt="Bild" align="left"> <br>Text darunter\n`,
    });
    const again = richSession(session.text());
    expect(again.view).toBe('rich');
    expect(again.editor.getText()).toBe(session.editor.getText());
  });
});

describe('formatting over a line break', () => {
  it.each([
    ['bold', (session: EditorSession) => session.editor.commands.toggleBold()],
    ['italic', (session: EditorSession) => session.editor.commands.toggleItalic()],
    ['underline', (session: EditorSession) => session.editor.commands.toggleUnderline()],
    ['strike', (session: EditorSession) => session.editor.commands.toggleStrike()],
    ['link', (session: EditorSession) => session.editor.commands.setLink({ href: 'https://example.org' })],
  ])('does not stop saving: %s', (_name, format) => {
    const session = richSession('Anna Kim  \nLindenweg 5  \n12345 Berlin\n');
    selectFirstBlock(session);
    format(session);
    // Markdown holds this without any loss, so there is nothing to ask.
    expect(session.saveRequest()).toMatchObject({ kind: 'text' });
  });
});

describe('formatting over an object in the line', () => {
  it.each([
    ['a picture', `vor ![Bild](pwmedia://${ID}) nach\n`],
    ['a PDF reference', `vor [Studie](pwmedia://${ID}#page=2) nach\n`],
    ['a footnote mark', 'vor[^1] nach\n\n[^1]: Note\n'],
  ])('keeps the text and can be saved: %s', (_name, markdown) => {
    const session = richSession(markdown);
    const before = shownText(markdown);
    selectFirstBlock(session);
    session.editor.commands.toggleBold();
    expect.soft(session.saveRequest()).toMatchObject({ kind: 'text' });
    // "Trotzdem speichern" must not put asterisks into the text.
    expect(shownText(session.text())).toBe(before);
  });

  it('writes the formatting around the text, the object between', () => {
    const session = richSession(`vor ![Bild](pwmedia://${ID}) nach[^1], Ende\n\n[^1]: Note\n`);
    selectFirstBlock(session);
    session.editor.commands.toggleBold();
    expect(session.text()).toBe(`**vor** ![Bild](pwmedia://${ID}) **nach**[^1]**, Ende**\n\n[^1]: Note\n`);
  });

  it('gives a picture in a longer link the address, writing and reading', () => {
    const session = richSession(`vor ![Bild](pwmedia://${ID} "Titel") nach\n`);
    selectFirstBlock(session);
    session.editor.commands.setLink({ href: 'https://example.org' });
    const written = `[vor](https://example.org) [![Bild](pwmedia://${ID} "Titel")](https://example.org) [nach](https://example.org)\n`;
    expect(session.text()).toBe(written);
    expect(session.saveRequest()).toMatchObject({ kind: 'text' });
    // The same link as other programs write it: nothing of it is lost.
    const other = richSession(`[vor ![Bild](pwmedia://${ID} "Titel") nach](https://example.org)\n`);
    expect(other.view).toBe('rich');
    expect(other.text()).toBe(written);
  });

  it('keeps the address a picture has', () => {
    const session = richSession(`Text [![Bild](pwmedia://${ID})](https://example.com)\n`);
    selectFirstBlock(session);
    session.editor.commands.setLink({ href: 'https://example.org' });
    expect(session.text()).toBe(
      `[Text](https://example.org) [![Bild](pwmedia://${ID})](https://example.com)\n`,
    );
  });

  it('links a selected picture (Ctrl+K)', () => {
    const session = richSession(`![Bild](pwmedia://${ID})\n`);
    session.editor.commands.setNodeSelection(1);
    // What the link dialog runs with "OK".
    session.editor.chain().focus().extendMarkRange('link').setLink({ href: 'https://example.org' }).run();
    expect(session.text()).toBe(`[![Bild](pwmedia://${ID})](https://example.org)\n`);
    expect(session.editor.getJSON()).toMatchObject({ content: [{ content: [{ type: 'image' }] }] });
    expect(session.saveRequest()).toMatchObject({ kind: 'text' });
  });
});
