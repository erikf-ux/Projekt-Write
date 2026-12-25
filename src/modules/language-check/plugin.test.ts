import { Editor, type JSONContent } from '@tiptap/core';
import { clearMocks, mockIPC } from '@tauri-apps/api/mocks';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { markdownExtensions } from '@/modules/editor/schema/extensions';
import { useLocale } from '@/i18n';
import { useUi } from '@/modules/settings/uiStore';
import type { UiState } from '@/types/generated/UiState';
import { checkMenuItems } from './checkMenu';
import { MASK, blockText, wordBefore } from './extract';
import { DEFAULT_CHECK_SETTINGS, useLanguage } from './languageStore';
import {
  LanguageCheck,
  UNDO_PAUSE_MS,
  WORD_PAUSE_MS,
  clearCheckCache,
  findingAt,
  replaceFinding,
} from './plugin';

const DOC = '1f8a9a4e-6c39-4d6b-9b7e-6c0f5d2a1b3c';

interface Calls {
  checked: { text: string; language?: string; inherit?: string; start?: string }[];
  /** `dot` only where a full stop follows. */
  autocorrect: { word: string; span: string; dot?: true }[];
  /** The text that shows the language of a word, by the word. */
  shown: Record<string, unknown>;
  rejected: { word: string; correction: string }[];
}

let calls: Calls;
let corrections: Record<string, string>;

/** A tiny stand-in for the Rust check: flags `Fesnter`, `Die die` and double spaces. */
function check({ text, inherit }: { text: string; inherit?: string }) {
  const findings = [];
  for (const match of text.matchAll(/Fesnter|Worterbuch/g)) {
    findings.push({
      start: match.index,
      end: match.index + match[0].length,
      kind: 'spelling',
      rule: 'spelling',
      message: null,
      replacements: [],
    });
  }
  if (text.startsWith('Die die ')) {
    findings.push({
      start: 'Die'.length,
      end: 'Die die'.length,
      kind: 'grammar',
      rule: 'doubleWordHint',
      message: null,
      replacements: [],
    });
  }
  for (const match of text.matchAll(/ {2,}/g)) {
    findings.push({
      start: match.index,
      end: match.index + match[0].length,
      kind: 'punctuation',
      rule: 'doubleSpace',
      message: null,
      replacements: [' '],
    });
  }
  const language = inherit ?? (text.includes('weather') ? 'en-US' : 'de-DE');
  return { language, dictionary: language, findings };
}

function settings(autocorrect: boolean, enabled = true) {
  useUi.setState({
    state: {
      settings: { languageCheck: { ...DEFAULT_CHECK_SETTINGS, autocorrect, enabled } },
      locale: 'de',
    } as unknown as UiState,
  });
}

function editor(content: string | JSONContent, documentId: string | null = DOC) {
  const element = document.createElement('div');
  document.body.append(element);
  return new Editor({
    element,
    extensions: [...markdownExtensions(), LanguageCheck.configure({ documentId, enabled: true })],
    content,
  });
}

/** Types like ProseMirror does: `handleTextInput` first, then the insertion. */
function type(target: Editor, text: string) {
  const { view } = target;
  for (const character of text) {
    const { from, to } = view.state.selection;
    const handled = view.someProp('handleTextInput', (f) =>
      f(view, from, to, character, () => view.state.tr.insertText(character, from, to)),
    );
    if (!handled) {
      view.dispatch(view.state.tr.insertText(character, from, to));
    }
  }
}

/** Types like a person: the answers of Rust arrive between the keys. */
async function write(target: Editor, text: string, pause = 20) {
  for (const character of text) {
    type(target, character);
    await vi.advanceTimersByTimeAsync(pause);
  }
}

function underlined(target: Editor): string[] {
  return [...target.view.dom.querySelectorAll('.pw-check')].map((element) => element.textContent);
}

beforeEach(() => {
  vi.useFakeTimers();
  clearCheckCache();
  calls = { checked: [], autocorrect: [], shown: {}, rejected: [] };
  corrections = { Fesnter: 'Fenster' };
  useLanguage.setState({ profiles: {}, ignored: new Set(), epoch: 0 });
  settings(false);
  mockIPC((command, args) => {
    const request = (args as { request: Record<string, unknown> }).request;
    switch (command) {
      case 'language_profile':
        return { languages: [], autocorrect: true };
      case 'language_check': {
        const texts = request['texts'] as { text: string; language?: string; inherit?: string }[];
        calls.checked.push(...texts);
        return texts.map(check);
      }
      case 'language_autocorrect': {
        const word = String(request['word']);
        const dot = request['dot'] === true ? { dot: true as const } : {};
        calls.autocorrect.push({ word, span: String(request['span']), ...dot });
        calls.shown[word] = request['text'];
        const taken = calls.rejected.some((r) => r.word === word);
        const correction = taken ? null : (corrections[word] ?? null);
        return { correction, blockedBy: correction ? null : 3 };
      }
      case 'language_reject':
        calls.rejected.push(request as { word: string; correction: string });
        return null;
      default:
        return null;
    }
  });
});

afterEach(() => {
  clearMocks();
  vi.useRealTimers();
  document.body.innerHTML = '';
});

describe('check text of a paragraph', () => {
  it('masks inline code and links and keeps the offsets', () => {
    const target = editor('<p>Nimm <code>npm ci</code> und <a href="https://x.org">den Link</a>.</p>');
    const block = blockText(target.state.doc.child(0));
    expect(block?.text).toBe(`Nimm ${MASK.repeat(6)} und ${MASK.repeat(8)}.`);
    expect(block?.parts).toHaveLength(1);
    target.destroy();
  });

  it('makes a part marked with a language a text of its own', () => {
    const target = editor('<p>Er sagte <span lang="en-GB">good morning</span> und ging.</p>');
    expect(blockText(target.state.doc.child(0))?.parts).toEqual([
      { offset: 0, text: 'Er sagte ', language: null },
      { offset: 9, text: 'good morning', language: 'en-GB' },
      { offset: 21, text: ' und ging.', language: null },
    ]);
    target.destroy();
  });

  it('skips code blocks and finds the word before a position', () => {
    const target = editor('<pre><code>Fesnter</code></pre>');
    expect(blockText(target.state.doc.child(0))).toBeNull();
    expect(wordBefore('Das E-Mail-Fesnter', 18)).toEqual({ start: 4, word: 'E-Mail-Fesnter' });
    expect(wordBefore('geht’s ', 6)).toEqual({ start: 0, word: 'geht’s' });
    expect(wordBefore('Text ', 5)).toBeNull();
    target.destroy();
  });
});

describe('language check in the editor', () => {
  it('underlines findings after a pause and keeps code out of the check', async () => {
    const target = editor({
      type: 'doc',
      content: [
        { type: 'paragraph', content: [{ type: 'text', text: 'Das Fesnter  ist offen.' }] },
        { type: 'codeBlock', content: [{ type: 'text', text: 'Fesnter' }] },
      ],
    });
    await vi.advanceTimersByTimeAsync(500);
    expect(calls.checked).toEqual([{ text: 'Das Fesnter  ist offen.' }]);
    expect(underlined(target)).toEqual(['Fesnter', '  ']);
    expect(target.view.dom.querySelector('.pw-check-spelling')?.getAttribute('data-check-rule')).toBe(
      'spelling',
    );
    // The finding under a position, and its replacement as one undo step.
    const space = findingAt(target.state, 13);
    expect(space?.finding.rule).toBe('doubleSpace');
    if (space) {
      replaceFinding(target.view, space, ' ');
    }
    expect(target.state.doc.textContent).toBe('Das Fesnter ist offen.Fesnter');
    target.destroy();
  });

  it('explains a repetition that can be right and offers nothing to remove', async () => {
    const target = editor('<p>Die die Kinder betreuende Frau kommt.</p>');
    await vi.advanceTimersByTimeAsync(500);
    expect(underlined(target)).toEqual([' die']);
    const labels = () =>
      checkMenuItems(target.view, 6, DOC, () => undefined)?.map((item) =>
        'label' in item ? item.label : '',
      );
    useLocale.setState({ locale: 'de' });
    expect(labels()).toEqual(['Wort doppelt? Hier kann beides richtig sein.']);
    useLocale.setState({ locale: 'en' });
    expect(labels()).toEqual(['Repeated word? Both can be right here.']);
    target.destroy();
  });

  it('takes the underlines of an edited paragraph away until it is checked again', async () => {
    const target = editor('<p>Das Fesnter ist offen.</p><p>Fesnter zwei.</p>');
    await vi.advanceTimersByTimeAsync(500);
    expect(underlined(target)).toEqual(['Fesnter', 'Fesnter']);
    const before = calls.checked.length;
    target.commands.setTextSelection(2);
    type(target, 'x');
    expect(underlined(target)).toEqual(['Fesnter']);
    await vi.advanceTimersByTimeAsync(500);
    expect(underlined(target)).toEqual(['Fesnter', 'Fesnter']);
    // Only the edited paragraph is checked again; the other comes from the cache.
    expect(calls.checked.slice(before).map((c) => c.text)).toEqual(['Dxas Fesnter ist offen.']);
    target.destroy();
  });

  it('tells what stands before a text that need not start with a capital', async () => {
    const target = editor(
      '<p>Liebe Anna,</p><p></p><p>vielen Dank.</p><p>wir kommen.</p>' +
        '<ul><li><p>eier</p><p>aus dem Dorf</p></li></ul>' +
        '<table><tbody><tr><th><p>preis</p></th></tr><tr><td><p>klein</p></td></tr></tbody></table>' +
        '<p>Er sagte <span lang="en-GB">good morning</span> und ging.</p>' +
        '<p>Wir brauchen:</p><p>zwei Eier.</p>',
    );
    await vi.advanceTimersByTimeAsync(500);
    const starts = Object.fromEntries(calls.checked.map(({ text, start }) => [text.trim(), start]));
    expect(starts).toEqual({
      'Liebe Anna,': undefined,
      'vielen Dank.': 'comma',
      'wir kommen.': undefined,
      eier: 'fragment',
      'aus dem Dorf': undefined,
      preis: 'fragment',
      klein: 'fragment',
      'Er sagte': undefined,
      'good morning': 'fragment',
      'und ging.': 'fragment',
      'Wir brauchen:': undefined,
      'zwei Eier.': 'fragment',
    });
    // The same text is checked again when the text before it changes.
    calls.checked = [];
    target.commands.insertContentAt({ from: 11, to: 12 }, '!');
    await vi.advanceTimersByTimeAsync(500);
    expect(calls.checked.find(({ text }) => text === 'vielen Dank.')?.start).toBeUndefined();
    expect(calls.checked.map(({ text }) => text)).toContain('vielen Dank.');
    target.destroy();
  });

  it('checks a title in the language of the text below it, and only in that', async () => {
    const english = 'We stayed at home, because the weather was cold and grey all week.';
    const target = editor(`<h1>Home</h1><p>By the sea</p><p>${english}</p><p>At last</p>`);
    await vi.advanceTimersByTimeAsync(1000);
    const asked = calls.checked.map(({ text, inherit }) => [text, inherit]);
    expect(asked[0]).toEqual([english, undefined]);
    // Never in the default language first.
    expect(asked.filter(([text]) => text === 'Home')).toEqual([['Home', 'en-US']]);
    expect(asked.filter(([text]) => text === 'By the sea')).toEqual([['By the sea', 'en-US']]);
    expect(asked.at(-1)?.[1]).toBe('en-US');
    target.destroy();
  });

  it('checks a document of short lines from the top', async () => {
    const target = editor('<p>Milch</p><p>Das Fesnter</p>');
    await vi.advanceTimersByTimeAsync(1000);
    expect(calls.checked[0]).toEqual({ text: 'Milch' });
    expect(target.view.dom.querySelector('.pw-check-spelling')?.textContent).toBe('Fesnter');
    target.destroy();
  });

  it('checks nothing when the language check is off', async () => {
    settings(false, false);
    const target = editor('<p>Das Fesnter.</p>');
    await vi.advanceTimersByTimeAsync(500);
    expect(calls.checked).toEqual([]);
    expect(underlined(target)).toEqual([]);
    target.destroy();
  });
});

describe('autocorrect', () => {
  it('corrects a finished word as its own undo step; Ctrl+Z restores and rejects it', async () => {
    settings(true);
    const target = editor('<p></p>');
    await vi.advanceTimersByTimeAsync(10);
    target.commands.setTextSelection(1);
    type(target, 'Das Fesnter ');
    await vi.advanceTimersByTimeAsync(10);
    // `Das` is asked too (three letters, F-72); Rust finds it correct.
    expect(calls.autocorrect.map((c) => c.word)).toEqual(['Das', 'Fesnter']);
    expect(target.state.doc.textContent).toBe('Das Fenster ');
    expect(target.view.dom.querySelector('.pw-check-corrected')?.textContent).toBe('Fenster');
    await vi.advanceTimersByTimeAsync(2000);
    expect(target.view.dom.querySelector('.pw-check-corrected')).toBeNull();
    // Typing on is a step of its own.
    vi.setSystemTime(Date.now() + 1000);
    type(target, 'ist');
    target.commands.undo();
    expect(target.state.doc.textContent).toBe('Das Fenster ');
    target.commands.undo();
    expect(target.state.doc.textContent).toBe('Das Fesnter ');
    // The next Ctrl+Z may still take the word itself back.
    await vi.advanceTimersByTimeAsync(10);
    expect(calls.rejected).toEqual([]);
    await vi.advanceTimersByTimeAsync(UNDO_PAUSE_MS);
    expect(calls.rejected).toEqual([{ word: 'Fesnter', correction: 'Fenster' }]);
    target.destroy();
  });

  it('drops a late answer when the word changed in between', async () => {
    settings(true);
    let answer: (value: unknown) => void = () => undefined;
    mockIPC((command, args) => {
      const request = (args as { request: Record<string, unknown> }).request;
      if (command === 'language_autocorrect') {
        calls.autocorrect.push({ word: String(request['word']), span: String(request['span']) });
        return new Promise((resolve) => {
          answer = resolve;
        });
      }
      return command === 'language_check' ? [] : null;
    });
    const target = editor('<p></p>');
    target.commands.setTextSelection(1);
    type(target, 'Fesnter ');
    await vi.advanceTimersByTimeAsync(1);
    target.commands.setTextSelection(3);
    type(target, 'x');
    answer({ correction: 'Fenster', blockedBy: null });
    await vi.advanceTimersByTimeAsync(10);
    expect(target.state.doc.textContent).toBe('Fexsnter ');
    target.destroy();
  });

  it('asks nothing while the autocorrect is off, for short words and in quotations', async () => {
    const target = editor('<p></p><blockquote><p></p></blockquote>');
    target.commands.setTextSelection(1);
    type(target, 'Fesnter ');
    await vi.advanceTimersByTimeAsync(10);
    expect(calls.autocorrect).toEqual([]);
    settings(true);
    type(target, 'Ei ');
    await vi.advanceTimersByTimeAsync(10);
    expect(calls.autocorrect).toEqual([]);
    // Three letters are asked: `uhr` only lacks its capital (F-72).
    type(target, 'uhr ');
    await vi.advanceTimersByTimeAsync(10);
    expect(calls.autocorrect).toEqual([{ word: 'uhr', span: 'text' }]);
    target.commands.setTextSelection(target.state.doc.content.size - 2);
    type(target, 'Fesnter.');
    // A full stop may be inside an address: the word is asked after a pause.
    await vi.advanceTimersByTimeAsync(WORD_PAUSE_MS + 10);
    expect(calls.autocorrect).toEqual([
      { word: 'uhr', span: 'text' },
      { word: 'Fesnter', span: 'quote', dot: true },
    ]);
    target.destroy();
  });

  it('waits for the end of a composition', async () => {
    settings(true);
    const target = editor('<p></p>');
    target.commands.setTextSelection(1);
    const view = target.view;
    Object.defineProperty(view, 'composing', { value: true, configurable: true });
    type(target, 'Fesnter ');
    await vi.advanceTimersByTimeAsync(10);
    expect(calls.autocorrect).toEqual([]);
    target.destroy();
  });
});

describe('corrections taken back with Ctrl+Z', () => {
  const baum = { word: 'baum', correction: 'Baum' };
  const tisch = { word: 'tisch', correction: 'Tisch' };
  let target: Editor;

  beforeEach(async () => {
    settings(true);
    corrections = { baum: 'Baum', tisch: 'Tisch' };
    target = editor('<p></p>');
    target.commands.setTextSelection(1);
    await write(target, 'ein baum und ein tisch ');
    expect(target.state.doc.textContent).toBe('ein Baum und ein Tisch ');
  });

  afterEach(() => {
    target.destroy();
  });

  it('are all remembered, not only the last one', async () => {
    target.commands.undo();
    expect(target.state.doc.textContent).toBe('ein Baum und ein tisch ');
    await vi.advanceTimersByTimeAsync(UNDO_PAUSE_MS);
    expect(calls.rejected).toEqual([tisch]);
    target.commands.undo();
    target.commands.undo();
    expect(target.state.doc.textContent).toBe('ein baum ');
    await vi.advanceTimersByTimeAsync(UNDO_PAUSE_MS);
    expect(calls.rejected).toEqual([tisch, baum]);
  });

  it('are remembered as soon as the text goes on, before the word is asked again', async () => {
    target.commands.undo();
    target.commands.setTextSelection('ein Baum und ein tisch'.length + 1);
    await write(target, ', ');
    expect(calls.rejected).toEqual([tisch]);
    expect(target.state.doc.textContent).toBe('ein Baum und ein tisch,  ');
  });

  it('are not remembered when the word goes too', async () => {
    while (target.commands.undo()) {
      await vi.advanceTimersByTimeAsync(100);
    }
    expect(target.state.doc.textContent).toBe('');
    await vi.advanceTimersByTimeAsync(UNDO_PAUSE_MS * 2);
    expect(calls.rejected).toEqual([]);
  });

  it('are not remembered when they are repeated', async () => {
    target.commands.undo();
    target.commands.redo();
    expect(target.state.doc.textContent).toBe('ein Baum und ein Tisch ');
    await vi.advanceTimersByTimeAsync(UNDO_PAUSE_MS * 2);
    await write(target, 'und');
    expect(calls.rejected).toEqual([]);
  });

  it('stay for this session when they cannot be recorded', async () => {
    mockIPC((command, args) => {
      const { word } = (args as { request: { word: string } }).request;
      if (command === 'language_autocorrect') {
        return { correction: corrections[word] ?? null, blockedBy: null };
      }
      if (command === 'language_reject') {
        throw { code: 'LIBRARY_NOT_OPEN', messageKey: 'error.libraryNotOpen' };
      }
      return command === 'language_check' ? [] : null;
    });
    target.commands.undo();
    await vi.advanceTimersByTimeAsync(UNDO_PAUSE_MS);
    target.commands.focus('end');
    await write(target, 'baum und tisch ');
    expect(target.state.doc.textContent).toBe('ein Baum und ein tisch Baum und tisch ');
  });
});

describe('which words the autocorrect is asked about', () => {
  let target: Editor;

  beforeEach(async () => {
    settings(true);
    corrections = {
      https: 'http',
      doesn: 'does',
      couldn: 'could',
      beispiel: 'Beispiel',
      projekte: 'Projekte',
      haus: 'Haus',
      baum: 'Baum',
      info: 'Info',
      docx: 'doch',
      foto: 'Foto',
      urlaub: 'Urlaub',
    };
    target = editor('<p></p>');
    await vi.advanceTimersByTimeAsync(10);
    target.commands.setTextSelection(1);
  });

  afterEach(() => {
    target.destroy();
  });

  it.each(["She doesn't go. ", 'She doesn’t go. ', "He couldn't, he says. ", "Wie geht's? "])(
    'asks a word with an apostrophe as a whole: %s',
    async (text) => {
      await write(target, text);
      await vi.advanceTimersByTimeAsync(2000);
      expect(target.state.doc.textContent).toBe(text);
      expect(calls.autocorrect.map((c) => c.word)).not.toContain('doesn');
      expect(calls.autocorrect.map((c) => c.word)).not.toContain('couldn');
    },
  );

  it.each([
    'Siehe https://www.beispiel.info/projekte/haus.html dort. ',
    'Auf www.beispiel.info oder haus.de. ',
    'An info@beispiel.de, max.haus@beispiel.de ',
    'In bericht_2024.docx, foto.jpg und C:/projekte/haus. ',
    'In C:\\projekte\\haus und haus_baum ',
    'Mit #urlaub, @haus und 5baum. ',
    'Der Befehl --info oder x=haus. ',
  ])('leaves addresses, file names and the like alone: %s', async (text) => {
    await write(target, text);
    await vi.advanceTimersByTimeAsync(2000);
    expect(target.state.doc.textContent).toBe(text);
  });

  it.each([
    ['Ein haus, ein baum; ', 'Ein Haus, ein Baum; '],
    ['Ein haus? Ein baum! ', 'Ein Haus? Ein Baum! '],
    ['„Das haus“ und "ein baum" ', '„Das Haus“ und "ein Baum" '],
    ["Das ›haus‹, der »baum« und 'haus' ", "Das ›Haus‹, der »Baum« und 'Haus' "],
    ['(im haus) und [am baum] ', '(im Haus) und [am Baum] '],
    ['Das haus: ein baum. Ja. ', 'Das Haus: ein Baum. Ja. '],
    ['Das haus… und der baum... Ja. ', 'Das Haus… und der Baum... Ja. '],
  ])('asks at punctuation, quotation marks and brackets: %s', async (text, corrected) => {
    await write(target, text);
    await vi.advanceTimersByTimeAsync(10);
    expect(target.state.doc.textContent).toBe(corrected);
  });

  it('asks the word before a full stop at the end of the text after a pause', async () => {
    await write(target, 'Ein baum.');
    // It could still become an address.
    expect(target.state.doc.textContent).toBe('Ein baum.');
    await vi.advanceTimersByTimeAsync(WORD_PAUSE_MS);
    expect(target.state.doc.textContent).toBe('Ein Baum.');
    // Enter needs no pause, and the word is asked once.
    calls.autocorrect = [];
    await write(target, ' Ein haus.');
    target.view.someProp('handleKeyDown', (f) =>
      f(target.view, new KeyboardEvent('keydown', { key: 'Enter' })),
    );
    await vi.advanceTimersByTimeAsync(WORD_PAUSE_MS * 2);
    expect(target.state.doc.textContent).toBe('Ein Baum. Ein Haus.');
    expect(calls.autocorrect.filter((c) => c.word === 'haus')).toHaveLength(1);
  });

  it('tells whether a full stop follows: `abzgl.` is an abbreviation', async () => {
    await write(target, 'Preis abzgl. Rabatt usw... und Zug.');
    await vi.advanceTimersByTimeAsync(WORD_PAUSE_MS);
    expect(calls.autocorrect.filter((c) => c.dot).map((c) => c.word)).toEqual(['abzgl', 'Zug']);
  });

  it('takes the correction back when the full stop turns out to be inside an address', async () => {
    await write(target, 'Auf haus.');
    await vi.advanceTimersByTimeAsync(WORD_PAUSE_MS);
    expect(target.state.doc.textContent).toBe('Auf Haus.');
    await write(target, 'de und ');
    expect(target.state.doc.textContent).toBe('Auf haus.de und ');
    expect(target.state.selection.from).toBe(target.state.doc.content.size - 1);
    expect(calls.rejected).toEqual([]);
  });

  it('sends the text that shows the language: the paragraph, or a longer one before', async () => {
    const english = 'We stayed at home, because the weather was cold and grey all week.';
    const target = editor(`<p>${english}</p><p>Und <span lang="fr-FR">bonjour</span></p>`);
    target.commands.setTextSelection(english.length + 1);
    await write(target, ' In winter ');
    expect(calls.shown['winter']).toBe(`${english} In winter`);
    // The last longer paragraph for a short one, none for a marked part.
    target.commands.setTextSelection(target.state.doc.child(0).nodeSize + 'Und '.length + 1);
    await write(target, 'spring ');
    expect(calls.shown['spring']).toBe(`${english} In winter `);
    target.commands.setTextSelection(target.state.doc.content.size - 2);
    await write(target, ' matin ');
    expect(calls.shown).toHaveProperty('matin', undefined);
    target.destroy();
  });

  it('sends the text below a title that has none before it', async () => {
    const english = 'We stayed at home, because the weather was cold and grey all week.';
    const target = editor(`<h1>By the</h1><p>${english}</p>`);
    target.commands.setTextSelection('By the'.length + 1);
    await write(target, ' spring ');
    expect(calls.shown['spring']).toBe(english);
    target.destroy();
  });

  it('cuts a long paragraph between two characters', async () => {
    const target = editor(`<p>${'😀'.repeat(400)}${'wort '.repeat(100)}ein</p>`);
    target.commands.setTextSelection(target.state.doc.content.size - 1);
    await write(target, 'e ');
    const text = String(calls.shown['eine']);
    expect(text.length).toBeLessThanOrEqual(1000);
    expect(encodeURIComponent(text)).toContain('%F0%9F%98%80');
    target.destroy();
  });

  it('leaves inline code alone while it is typed', async () => {
    await write(target, 'Nimm `haus baum` und haus ');
    expect(target.state.doc.textContent).toBe('Nimm haus baum und Haus ');
    expect(target.getHTML()).toContain('<code>haus baum</code>');
  });
});
