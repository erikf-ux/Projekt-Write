/**
 * Copying inside the app and pasting from Word, Excel and a browser into
 * rich text: what was copied arrives, as text, list, table or picture, and
 * a Markdown document can be saved afterwards (section 12).
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { insertPlainText, isPictureOnly, notePlainPasteChord } from './paste';
import { closeAllSessions, openSession, type EditorSession, type SessionOptions } from './session';

const ID = '0b8f8f4e-6d0e-4f3e-9a3c-2a1d3c4b5e6f';

function richSession(text = '', extra: Partial<SessionOptions> = {}): EditorSession {
  const session = openSession({
    id: `clipboard-${String(Math.random())}`,
    format: 'md',
    text,
    label: 'Test',
    editable: true,
    onChange: () => undefined,
    onBlur: () => undefined,
    ...extra,
  });
  document.body.append(session.root);
  session.editor.commands.focus('end');
  return session;
}

/** A paste as the webview reports it: every type that is on the clipboard. */
function paste(session: EditorSession, data: Record<string, string>, files: File[] = []): void {
  const { view } = session.editor;
  const event = {
    clipboardData: {
      types: [...Object.keys(data), ...(files.length > 0 ? ['Files'] : [])],
      files,
      getData: (type: string) => data[type] ?? '',
    },
    preventDefault: () => undefined,
  } as unknown as ClipboardEvent;
  if (data['text/html'] !== undefined) {
    view.pasteHTML(data['text/html'], event);
  } else {
    view.pasteText(data['text/plain'] ?? '', event);
  }
}

/** What `Ctrl+A`, `Ctrl+C` puts on the clipboard. */
function copyAll(session: EditorSession): Record<string, string> {
  session.editor.commands.selectAll();
  const { dom, text } = session.editor.view.serializeForClipboard(session.editor.state.selection.content());
  return { 'text/html': dom.innerHTML, 'text/plain': text };
}

afterEach(() => {
  closeAllSessions();
});

describe('copying and pasting inside the app', () => {
  it('does not give a copied picture its address as a caption', () => {
    const source = richSession(`Bild ![Alt](pwmedia://${ID}) hier\n`);
    const target = richSession();
    paste(target, copyAll(source));
    expect(target.text()).toBe(`Bild ![Alt](pwmedia://${ID}) hier\n`);
  });

  it('keeps the link of a copied linked picture', () => {
    const text = `[![Alt](pwmedia://${ID} "Titel")](https://example.org "Ziel")\n`;
    const source = richSession(text);
    const target = richSession();
    paste(target, copyAll(source));
    expect(target.text()).toBe(text);
  });

  it('keeps size, side and caption of a copied picture', () => {
    const text = `<img src="pwmedia://${ID}" alt="2024" title="Titel" width="40%" align="right">\n`;
    const source = richSession(text);
    const target = richSession();
    paste(target, copyAll(source));
    expect(target.text()).toBe(text);
  });

  it('takes no address from the clipboard that a link could not have', () => {
    const target = richSession();
    paste(target, {
      'text/html':
        '<p><span data-pw-image data-src="a.png" data-alt="A" data-href="javascript:alert(1)"></span></p>',
    });
    expect(target.text()).toBe('![A](a.png)\n');
  });
});

describe('pasting an address over a selection', () => {
  it('links the text and leaves the cursor behind it', () => {
    const session = richSession('Siehe hier.\n');
    session.editor.commands.setTextSelection({ from: 7, to: 11 });
    paste(session, { 'text/plain': 'www.example.org\n' });
    session.editor.commands.insertContent('!');
    expect(session.text()).toBe('Siehe [hier](http://www.example.org)!.\n');
  });

  it('links a picture', () => {
    const session = richSession('![Alt](a.png) Text\n');
    session.editor.commands.setNodeSelection(1);
    paste(session, { 'text/plain': 'https://example.org' });
    expect(session.text()).toBe('[![Alt](a.png)](https://example.org) Text\n');
  });

  it('replaces the selection with any other text', () => {
    const session = richSession('Siehe hier.\n');
    session.editor.commands.setTextSelection({ from: 7, to: 11 });
    paste(session, { 'text/plain': 'dort drüben' });
    expect(session.text()).toBe('Siehe dort drüben.\n');
  });
});

describe('pasting as plain text', () => {
  it.each([['5 * 3 * 2 = 30'], ['**fett** und `code`'], ['~~weg~~ und __init__'], ['https://example.org']])(
    'keeps the characters as they are with Ctrl+Shift+V: %s',
    (text) => {
      const session = richSession('Text \n');
      notePlainPasteChord(new KeyboardEvent('keydown', { key: 'V', ctrlKey: true, shiftKey: true }));
      paste(session, { 'text/plain': text, 'text/html': `<p>${text}</p>` });
      // Without a mark: neither formatting nor a link comes from plain text.
      const marks = new Set<string>();
      session.editor.state.doc.descendants((node) => {
        node.marks.forEach((mark) => marks.add(mark.type.name));
      });
      expect(session.editor.state.doc.textContent).toContain(text);
      expect([...marks]).toEqual([]);
    },
  );

  it('makes one paragraph per line, in the formatting at the cursor, in one undo step', () => {
    const session = richSession('Der **fette Text** hier\n');
    session.editor.commands.setTextSelection(11);
    insertPlainText(session.editor.view, 'eins\n\nzwei');
    expect(session.text()).toBe('Der **fette eins**\n\n**zweiText** hier\n');
    session.editor.commands.undo();
    expect(session.text()).toBe('Der **fette Text** hier\n');
  });

  it('keeps the lines in a code block and in a text file', () => {
    const session = richSession('```\nA\n```\n');
    session.editor.commands.setTextSelection(2);
    insertPlainText(session.editor.view, 'eins\n\nzwei');
    expect(session.text()).toBe('```\nAeins\n\nzwei\n```\n');
    const plain = richSession('A', { format: 'txt' });
    insertPlainText(plain.editor.view, 'eins\n\nzwei');
    expect(plain.text()).toBe('Aeins\n\nzwei');
  });
});

/** Word for Windows writes lists as paragraphs with `mso-list` styles. */
const WORD_LIST = `<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word"><head><meta name=Generator content="Microsoft Word 15"></head><body lang=DE>
<!--StartFragment-->
<p class=MsoListParagraphCxSpFirst style='text-indent:-18.0pt;mso-list:l0 level1 lfo1'><![if !supportLists]><span style='font-family:Symbol'><span style='mso-list:Ignore'>·<span style='font:7.0pt "Times New Roman"'>&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; </span></span></span><![endif]>Milch<o:p></o:p></p>
<p class=MsoListParagraphCxSpLast style='text-indent:-18.0pt;mso-list:l0 level1 lfo1'><![if !supportLists]><span style='font-family:Symbol'><span style='mso-list:Ignore'>·<span style='font:7.0pt "Times New Roman"'>&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; </span></span></span><![endif]>Brot<o:p></o:p></p>
<!--EndFragment-->
</body></html>`;

const WORD_NUMBERS = `<html xmlns:o="urn:schemas-microsoft-com:office:office"><head><meta name=Generator content="Microsoft Word 15"></head><body lang=DE>
<!--StartFragment-->
<p class=MsoListParagraphCxSpFirst style='text-indent:-18.0pt;mso-list:l1 level1 lfo2'><![if !supportLists]><span style='mso-list:Ignore'>1.<span style='font:7.0pt "Times New Roman"'>&nbsp;&nbsp;&nbsp;&nbsp; </span></span><![endif]>Teig kneten<o:p></o:p></p>
<p class=MsoListParagraphCxSpLast style='text-indent:-18.0pt;mso-list:l1 level1 lfo2'><![if !supportLists]><span style='mso-list:Ignore'>2.<span style='font:7.0pt "Times New Roman"'>&nbsp;&nbsp;&nbsp;&nbsp; </span></span><![endif]>Backen<o:p></o:p></p>
<!--EndFragment--></body></html>`;

/** Word writes an empty line as a paragraph with a non-breaking space. */
const WORD_EMPTY_LINE = `<html xmlns:o="urn:schemas-microsoft-com:office:office"><head><meta name=Generator content="Microsoft Word 15"></head><body lang=DE>
<!--StartFragment-->
<p class=MsoNormal>Sehr geehrte Frau Kim,<o:p></o:p></p>
<p class=MsoNormal><o:p>&nbsp;</o:p></p>
<p class=MsoNormal>vielen Dank.<o:p></o:p></p>
<!--EndFragment--></body></html>`;

/** Excel for Windows: a table, the cells as text, and a picture of them. */
const EXCEL = `<html xmlns:x="urn:schemas-microsoft-com:office:excel"><head><meta name=Generator content="Microsoft Excel 15"></head><body><table border=0 cellpadding=0 cellspacing=0 width=160><!--StartFragment--><col width=80 span=2 style='width:60pt'><tr height=20><td height=20 width=80>Name</td><td width=80>Alter</td></tr><tr height=20><td height=20>Anna</td><td align=right>12</td></tr><!--EndFragment--></table></body></html>`;

describe('pasting from Word and Excel', () => {
  it('reads a bullet list of Word as a list', () => {
    const session = richSession();
    paste(session, { 'text/html': WORD_LIST, 'text/plain': '·\tMilch\r\n·\tBrot\r\n' });
    expect(session.text()).toBe('- Milch\n- Brot\n');
  });

  it('reads a numbered list of Word as a numbered list', () => {
    const session = richSession();
    paste(session, { 'text/html': WORD_NUMBERS, 'text/plain': '1.\tTeig kneten\r\n2.\tBacken\r\n' });
    expect(session.text()).toBe('1. Teig kneten\n2. Backen\n');
  });

  it('can save Word text with an empty line without a warning', () => {
    const session = richSession();
    paste(session, {
      'text/html': WORD_EMPTY_LINE,
      'text/plain': 'Sehr geehrte Frau Kim,\r\n\r\nvielen Dank.\r\n',
    });
    expect(session.saveRequest()).toMatchObject({ kind: 'text' });
  });

  it('can save Word text with a footnote without a warning', () => {
    const session = richSession();
    paste(session, {
      'text/html': `<p class=MsoNormal>Text<a href="#_ftn1" name="_ftnref1" title=""><span class=MsoFootnoteReference>[1]</span></a> weiter</p>`,
      'text/plain': 'Text[1] weiter',
    });
    expect(session.saveRequest()).toMatchObject({ kind: 'text' });
  });

  it('pastes the cells of Excel, not the picture of them', () => {
    const onMediaFiles = vi.fn();
    const session = richSession('', { onMediaFiles });
    const picture = new File([new Uint8Array([137, 80, 78, 71])], 'image.png', { type: 'image/png' });
    paste(session, { 'text/html': EXCEL, 'text/plain': 'Name\tAlter\r\nAnna\t12\r\n' }, [picture]);
    expect(onMediaFiles).not.toHaveBeenCalled();
    expect(session.editor.state.doc.firstChild?.type.name).toBe('table');
  });

  it('knows a picture from content with a picture', () => {
    expect(isPictureOnly('')).toBe(true);
    expect(isPictureOnly('<style>p { margin: 0 }</style><p> <img src="a.png">&nbsp;</p>')).toBe(true);
    expect(isPictureOnly('<table><tr><td></td></tr></table>')).toBe(false);
    expect(isPictureOnly('<p>Text <img src="a.png"></p>')).toBe(false);
  });

  it('still imports a picture copied in a browser (HTML with nothing but the picture)', () => {
    const onMediaFiles = vi.fn();
    const session = richSession('', { onMediaFiles });
    const picture = new File([new Uint8Array([137, 80, 78, 71])], 'image.png', { type: 'image/png' });
    paste(session, { 'text/html': '<meta charset="utf-8"><img src="https://example.org/a.png">' }, [picture]);
    expect(onMediaFiles).toHaveBeenCalledTimes(1);
  });
});
