/**
 * External files in the running app (Phase 5, ADR 0015): opened with
 * Ctrl+O through the file dialog of Rust, edited and saved with Ctrl+S.
 *
 * * UTF-8, UTF-8 with BOM, UTF-16 LE/BE and Windows-1252 with LF or CRLF
 *   keep their encoding and line endings when edited.
 * * An unchanged file stays byte-identical, even after Ctrl+S.
 * * A change from outside opens the dialog: "Neu laden" shows the file's
 *   text, "Meine Fassung behalten" writes the tab's text over it.
 * * Closing a tab with changes asks; "Verwerfen" leaves the file as it was.
 * * A second start of the app with a file (what a double-click or "Öffnen
 *   mit" does while the app runs) opens it in the running app and ends.
 *
 * Code files (Phase 23, ADR 0044) open in the code editor: colours, line
 * numbers, language, indentation and position in the status bar, Ctrl+/
 * comments, Ctrl+G goes to a line, Alt+Z wraps lines, the find bar finds
 * and replaces, Ctrl+S keeps encoding and line endings. A new code file is
 * created empty; the library does not take code files. Typing in a file of
 * 10,000 lines is measured like typing in the manuscript (section 6).
 *
 * The e2e build answers the file dialog from `PW_E2E_PICK_FILES`
 * (`pickedFiles` in sandbox.ts, ADR 0008); the files lie in the test folder.
 * Runs last, in the library the earlier files left.
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { $, $$, browser, expect } from '@wdio/globals';
import { ariaProblems } from '../a11y';
import { runFromPalette } from '../editing';
import { measured } from '../measurements';
import { application, pickedFiles, secondStartFile } from '../sandbox';
import { closeSettings, pinMainWindow } from '../session';
import { measureTyping, percentile, summary, TYPING_LIMIT_MS, TYPING_TARGET_MS } from '../typing';

const BOM_UTF8 = Buffer.from([0xef, 0xbb, 0xbf]);
const BOM_UTF16LE = Buffer.from([0xff, 0xfe]);
const BOM_UTF16BE = Buffer.from([0xfe, 0xff]);

function utf16be(text: string): Buffer {
  const bytes = Buffer.from(text, 'utf16le');
  for (let index = 0; index + 1 < bytes.length; index += 2) {
    const low = bytes[index] ?? 0;
    bytes[index] = bytes[index + 1] ?? 0;
    bytes[index + 1] = low;
  }
  return bytes;
}

/** Windows-1252 for Latin-1 text plus the en dash and the euro sign. */
function windows1252(text: string): Buffer {
  const special: Record<string, number> = { '–': 0x96, '€': 0x80 };
  return Buffer.from(
    Array.from(text, (character) => {
      const code = special[character] ?? character.charCodeAt(0);
      if (code > 0xff || (code >= 0x80 && code <= 0x9f && !(character in special))) {
        throw new Error(`not in the test table: ${character}`);
      }
      return code;
    }),
  );
}

interface Sample {
  file: string;
  encoding: string;
  lineEnding: 'lf' | 'crlf';
  text: string;
  bytes: (text: string) => Buffer;
}

const crlf = (text: string) => text.replace(/\n/g, '\r\n');

const SAMPLES: Sample[] = [
  {
    file: pickedFiles.utf8,
    encoding: 'utf8',
    lineEnding: 'lf',
    text: 'Erste Zeile\nZweite Zeile',
    bytes: (text) => Buffer.from(text, 'utf8'),
  },
  {
    file: pickedFiles.utf8Bom,
    encoding: 'utf8Bom',
    lineEnding: 'crlf',
    text: 'Größe\nMaß',
    bytes: (text) => Buffer.concat([BOM_UTF8, Buffer.from(crlf(text), 'utf8')]),
  },
  {
    file: pickedFiles.utf16le,
    encoding: 'utf16Le',
    lineEnding: 'crlf',
    text: 'Grüße\nausUTF-16',
    bytes: (text) => Buffer.concat([BOM_UTF16LE, Buffer.from(crlf(text), 'utf16le')]),
  },
  {
    file: pickedFiles.utf16be,
    encoding: 'utf16Be',
    lineEnding: 'lf',
    text: 'Zeile eins\nZeile zwei',
    bytes: (text) => Buffer.concat([BOM_UTF16BE, utf16be(text)]),
  },
  {
    file: pickedFiles.windows1252,
    encoding: 'windows1252',
    lineEnding: 'crlf',
    text: 'Straße – Maß\nÄrger für 5 €',
    bytes: (text) => windows1252(crlf(text)),
  },
];

/** The tab of an external file: its tooltip starts with the file name. */
const tabSelector = (name: string) =>
  `[data-testid="tabs"] [role="tab"][data-tab^="ext:"][title^="${name} "]`;

/** Types into the focused writing surface like the embedded WebDriver (see editor.e2e.ts). */
async function typeText(text: string) {
  await browser.execute(async (keys: string) => {
    for (const character of keys) {
      const target = document.activeElement ?? document.body;
      const options = { key: character, bubbles: true, cancelable: true, composed: true };
      if (target.dispatchEvent(new KeyboardEvent('keydown', options))) {
        // eslint-disable-next-line @typescript-eslint/no-deprecated -- the path the WebDriver types on
        document.execCommand('insertText', false, character);
      }
      target.dispatchEvent(new KeyboardEvent('keyup', options));
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  }, text);
}

/** The visible writing surface of the active tab. */
async function activeEditor() {
  for (const surface of await $$('[role="tabpanel"]:not([hidden]) [data-testid="editor"]').getElements()) {
    if (await surface.isDisplayed()) {
      return surface;
    }
  }
  throw new Error('no visible writing surface');
}

/** Ctrl+O: the dialog answers with the next file of `pickedFiles`. */
async function openNext(file: string) {
  const name = path.basename(file);
  await browser.keys(['Control', 'o']);
  const tab = $(tabSelector(name));
  await tab.waitForExist({ timeout: 20_000, timeoutMsg: `${name} did not open` });
  await browser.waitUntil(async () => (await tab.getAttribute('aria-selected')) === 'true');
  await (await activeEditor()).waitForDisplayed();
  return tab;
}

/**
 * Appends text at the end of the active document. The caret goes there
 * through the DOM selection, which ProseMirror follows; WebKitGTK's
 * WebDriver does not move it with Ctrl+End.
 */
async function appendText(text: string) {
  await (await activeEditor()).click();
  await browser.execute(() => {
    const editor = document.querySelector<HTMLElement>(
      '[role="tabpanel"]:not([hidden]) [data-testid="editor"]',
    );
    if (!editor) {
      throw new Error('no writing surface');
    }
    editor.focus();
    const range = document.createRange();
    range.selectNodeContents(editor);
    range.collapse(false);
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
  });
  await browser.pause(100);
  await typeText(text);
}

async function saveAndWait(file: string, expected: Buffer) {
  await browser.keys(['Control', 's']);
  await browser.waitUntil(() => fs.readFileSync(file).equals(expected), {
    timeout: 10_000,
    timeoutMsg: `${path.basename(file)} was not written as expected`,
  });
  await browser.waitUntil(
    async () => (await $(tabSelector(path.basename(file))).getAttribute('data-unsaved')) === null,
  );
}

async function closeActiveTab() {
  await browser.keys(['Control', 'w']);
}

/** The code editor of the active tab (ADR 0044). */
const codeEditor = () => $('[role="tabpanel"]:not([hidden]) [data-testid="code-editor"]');

/** Ctrl+O with a code file next in `pickedFiles`: it opens in the code editor. */
async function openCode(file: string) {
  const name = path.basename(file);
  await browser.keys(['Control', 'o']);
  const tab = $(tabSelector(name));
  await tab.waitForExist({ timeout: 20_000, timeoutMsg: `${name} did not open` });
  await browser.waitUntil(async () => (await tab.getAttribute('aria-selected')) === 'true');
  await codeEditor().waitForDisplayed({ timeout: 20_000, timeoutMsg: `${name} shows no code editor` });
  return tab;
}

/** The lines CodeMirror shows; in a short file, all of them. */
async function codeLines(): Promise<string[]> {
  return browser.execute(() =>
    [
      ...document.querySelectorAll('[role="tabpanel"]:not([hidden]) [data-testid="code-editor"] .cm-line'),
    ].map((line) => line.textContent),
  );
}

async function statusText(testId: string): Promise<string> {
  return (await $(`[data-testid="${testId}"]`).getText()).trim();
}

/** Ctrl+G, then `target` (line or line:column) and Enter. */
async function goToLine(target: string) {
  await browser.keys(['Control', 'g']);
  const input = $('[data-testid="go-to-line-input"]');
  await input.waitForDisplayed({ timeoutMsg: 'Ctrl+G opened no dialog' });
  await input.setValue(target);
  await browser.keys('Enter');
  await $('[data-testid="go-to-line-dialog"]').waitForExist({ reverse: true });
}

const PYTHON =
  '# Rechner für Summen\ndef summe(werte):\n    gesamt = 0\n    for wert in werte:\n' +
  '        gesamt += wert\n    return gesamt\n\n\nprint(summe([1, 2, 3]))\n';

/** About 10,000 lines of TypeScript for the typing measurement. */
function largeTypeScript(): string {
  const parts = ['// Viele Funktionen, um das Tippen in langen Dateien zu messen.'];
  for (let index = 0; index < 1_250; index += 1) {
    parts.push(
      `export function rechne${String(index)}(werte: number[]): number {`,
      '  let summe = 0;',
      '  for (const wert of werte) {',
      `    summe += wert * ${String(index % 7)};`,
      '  }',
      '  return summe;',
      '}',
      '',
    );
  }
  return `${parts.join('\n')}\n`;
}

/**
 * Typed into the large file at the top level. Each line ends with a sign,
 * so no completion is open at Enter; brackets typed after their
 * automatically closed partner step over it, so the file gets these lines.
 */
const CODE_TYPED =
  'const gesamt = rechne1([1, 2, 3]) + rechne2([4, 5]);\n' +
  'const doppelt = gesamt * 2;\n' +
  'console.log(gesamt, doppelt);\n' +
  'export const fertig = doppelt > 10;\n';

describe('External files (Phase 5)', () => {
  before(async () => {
    await pinMainWindow();
    await closeSettings();
    fs.mkdirSync(path.dirname(pickedFiles.utf8), { recursive: true });
    for (const sample of SAMPLES) {
      fs.writeFileSync(sample.file, sample.bytes(sample.text));
    }
    fs.writeFileSync(pickedFiles.unchanged, Buffer.concat([BOM_UTF16BE, utf16be('Bleibt\r\nwie es ist')]));
    fs.writeFileSync(pickedFiles.outside, 'Vorher');
    fs.writeFileSync(pickedFiles.draft, 'Entwurf');
    await $('[data-testid="workbench"]').waitForDisplayed({ timeout: 30_000 });
  });

  it('keeps encoding and line endings of every kind while editing', async () => {
    for (const sample of SAMPLES) {
      await openNext(sample.file);
      expect(await $('[data-testid="status-encoding"]').getValue()).toBe(sample.encoding);
      expect(await $('[data-testid="status-line-ending"]').getValue()).toBe(sample.lineEnding);
      await appendText(' Ende');
      await browser.waitUntil(
        async () =>
          (await $(tabSelector(path.basename(sample.file))).getAttribute('data-unsaved')) === 'true',
        { timeoutMsg: 'the tab does not show its change' },
      );
      // Not saved before Ctrl+S.
      expect(fs.readFileSync(sample.file).equals(sample.bytes(sample.text))).toBe(true);
      await saveAndWait(sample.file, sample.bytes(`${sample.text} Ende`));
      await closeActiveTab();
      await $(tabSelector(path.basename(sample.file))).waitForExist({ reverse: true });
    }
  });

  it('leaves an unchanged file byte-identical, even after Ctrl+S', async () => {
    const before = fs.readFileSync(pickedFiles.unchanged);
    const modified = fs.statSync(pickedFiles.unchanged).mtimeMs;
    await openNext(pickedFiles.unchanged);
    expect(await $('[data-testid="status-encoding"]').getValue()).toBe('utf16Be');
    await browser.keys(['Control', 's']);
    await browser.pause(1500);
    await closeActiveTab();
    await $(tabSelector(path.basename(pickedFiles.unchanged))).waitForExist({ reverse: true });
    expect(await $('[data-testid="unsaved-prompt"]').isExisting()).toBe(false);
    expect(fs.readFileSync(pickedFiles.unchanged).equals(before)).toBe(true);
    expect(fs.statSync(pickedFiles.unchanged).mtimeMs).toBe(modified);
  });

  it('asks after a change from outside: reload, or keep my version', async () => {
    await openNext(pickedFiles.outside);
    fs.writeFileSync(pickedFiles.outside, 'Von außen');
    // A new element each time: the dialog of the second change is another one.
    const dialog = () => $('[data-testid="outside-change"]');
    await dialog().waitForDisplayed({
      timeout: 10_000,
      timeoutMsg: 'no dialog after the change from outside',
    });
    await $('[data-testid="outside-change"] [data-choice="reload"]').click();
    await dialog().waitForExist({ reverse: true });
    await browser.waitUntil(async () => (await (await activeEditor()).getText()).includes('Von außen'), {
      timeoutMsg: 'the reloaded text is not shown',
    });

    await appendText(', meine Fassung');
    fs.writeFileSync(pickedFiles.outside, 'Zweite Änderung von außen');
    await dialog().waitForDisplayed({ timeout: 10_000 });
    await $('[data-testid="outside-change"] [data-choice="keepMine"]').click();
    await dialog().waitForExist({ reverse: true });
    await saveAndWait(pickedFiles.outside, Buffer.from('Von außen, meine Fassung', 'utf8'));
    await closeActiveTab();
  });

  it('asks before closing a tab with changes; Discard leaves the file alone', async () => {
    await openNext(pickedFiles.draft);
    await appendText(' verworfen');
    const prompt = () => $('[data-testid="unsaved-prompt"]');
    await closeActiveTab();
    await prompt().waitForDisplayed();
    await $('[data-testid="unsaved-prompt"] [data-choice="cancel"]').click();
    await prompt().waitForExist({ reverse: true });
    expect(await $(tabSelector(path.basename(pickedFiles.draft))).isExisting()).toBe(true);

    await closeActiveTab();
    await prompt().waitForDisplayed();
    await $('[data-testid="unsaved-prompt"] [data-choice="discard"]').click();
    await $(tabSelector(path.basename(pickedFiles.draft))).waitForExist({ reverse: true });
    expect(fs.readFileSync(pickedFiles.draft, 'utf8')).toBe('Entwurf');
  });

  it('opens a file passed to a second start in the running app', async () => {
    fs.writeFileSync(secondStartFile, '# Aus dem zweiten Start\n');
    // The second instance hands the file over and ends at once.
    const second = spawnSync(application, [secondStartFile], { env: process.env, timeout: 60_000 });
    expect(second.error).toBeUndefined();
    expect(second.status).toBe(0);
    const tab = $(tabSelector(path.basename(secondStartFile)));
    await tab.waitForExist({ timeout: 20_000, timeoutMsg: 'the file of the second start did not open' });
    await browser.waitUntil(async () => (await tab.getAttribute('aria-selected')) === 'true');
    await browser.waitUntil(async () =>
      (await (await activeEditor()).getText()).includes('Aus dem zweiten Start'),
    );
    await closeActiveTab();
    await tab.waitForExist({ reverse: true });
  });

  it('lists the files under "Zuletzt verwendet"', async () => {
    const recent = $$('[data-recent-file]');
    await browser.waitUntil(async () => (await recent.length) >= 5, {
      timeoutMsg: 'external files are missing in "Zuletzt verwendet"',
    });
  });

  it('opens a code file in the code editor with colours, line numbers and its language', async () => {
    fs.writeFileSync(pickedFiles.codePython, crlf(PYTHON), 'utf8');
    await openCode(pickedFiles.codePython);
    // The language loads with the file; then keywords have their colour.
    await browser.waitUntil(
      async () =>
        browser.execute(() => {
          const content = document.querySelector(
            '[role="tabpanel"]:not([hidden]) [data-testid="code-editor"]',
          );
          const keyword = [...(content?.querySelectorAll('.cm-line span') ?? [])].find(
            (span) => span.textContent === 'def',
          );
          if (!keyword) {
            return false;
          }
          const probe = document.createElement('span');
          probe.style.color = 'var(--pw-color-cluster-violet)';
          document.body.append(probe);
          const violet = getComputedStyle(probe).color;
          probe.remove();
          return getComputedStyle(keyword).color === violet;
        }),
      { timeout: 20_000, timeoutMsg: 'the Python syntax is not coloured' },
    );
    const colours = await browser.execute(() => {
      const spans = document.querySelectorAll(
        '[role="tabpanel"]:not([hidden]) [data-testid="code-editor"] .cm-line span',
      );
      return new Set([...spans].map((span) => getComputedStyle(span).color)).size;
    });
    expect(colours).toBeGreaterThanOrEqual(3);
    expect(
      await $$('[role="tabpanel"]:not([hidden]) .cm-lineNumbers .cm-gutterElement').length,
    ).toBeGreaterThanOrEqual(10);
    expect(await codeLines()).toEqual(PYTHON.split('\n'));
    // No language check in code (ADR 0044): no marks, no spelling of the webview.
    expect(await codeEditor().getAttribute('spellcheck')).toBe('false');
    expect(await $$('[role="tabpanel"]:not([hidden]) [class*="pw-check"]').length).toBe(0);

    expect(await statusText('status-code-language')).toBe('Python');
    expect(await statusText('status-code-indentation')).toBe('Leerzeichen: 4');
    expect(await statusText('status-code-position')).toBe('Z. 1, Sp. 1');
    expect(await $('[data-testid="status-encoding"]').getValue()).toBe('utf8');
    expect(await $('[data-testid="status-line-ending"]').getValue()).toBe('crlf');
    expect(await ariaProblems('[role="tabpanel"]:not([hidden])')).toEqual([]);
  });

  it('comments with Ctrl+/, goes to a line with Ctrl+G and saves with encoding and line endings kept', async () => {
    await codeEditor().click();
    await goToLine('3');
    await browser.waitUntil(async () => (await statusText('status-code-position')) === 'Z. 3, Sp. 1', {
      timeoutMsg: 'Ctrl+G did not go to line 3',
    });
    // In the code editor Ctrl+/ comments; it does not switch a view.
    await browser.keys(['Control', '/']);
    await browser.waitUntil(async () => (await codeLines())[2] === '    # gesamt = 0', {
      timeoutMsg: 'Ctrl+/ did not comment line 3',
    });
    // The end of the last line, through line:column.
    await goToLine('9:24');
    await browser.waitUntil(async () => (await statusText('status-code-position')) === 'Z. 9, Sp. 24');
    await typeText('  # sechs');
    const name = path.basename(pickedFiles.codePython);
    await browser.waitUntil(
      async () => (await $(tabSelector(name)).getAttribute('data-unsaved')) === 'true',
      {
        timeoutMsg: 'the code tab does not show its change',
      },
    );
    // Code files save on Ctrl+S, as other files outside the library.
    expect(fs.readFileSync(pickedFiles.codePython, 'utf8')).toBe(crlf(PYTHON));
    const expected = PYTHON.replace('    gesamt = 0', '    # gesamt = 0').replace(
      'print(summe([1, 2, 3]))',
      'print(summe([1, 2, 3]))  # sechs',
    );
    await saveAndWait(pickedFiles.codePython, Buffer.from(crlf(expected), 'utf8'));
  });

  it('wraps long lines with Alt+Z and finds and replaces with the find bar', async () => {
    const wrapping = () => $('[role="tabpanel"]:not([hidden]) .cm-content.cm-lineWrapping');
    await codeEditor().click();
    await browser.keys(['Alt', 'z']);
    await wrapping().waitForExist({ timeoutMsg: 'Alt+Z did not wrap lines' });
    await browser.keys(['Alt', 'z']);
    await wrapping().waitForExist({ reverse: true, timeoutMsg: 'Alt+Z did not stop wrapping' });

    await browser.keys(['Control', 'h']);
    const term = $('[role="tabpanel"]:not([hidden]) [data-testid="find-term"]');
    await term.waitForDisplayed({ timeoutMsg: 'Ctrl+H opened no find bar' });
    await term.setValue('gesamt');
    await expect($('[role="tabpanel"]:not([hidden]) [data-testid="find-count"]')).toHaveText('1 von 3');
    // The hits are marked in the code like in other documents.
    expect(await $$('[role="tabpanel"]:not([hidden]) .cm-content .find-and-replace-result').length).toBe(3);
    await $('[role="tabpanel"]:not([hidden]) [data-testid="find-replacement"]').setValue('summe_alle');
    await $('[role="tabpanel"]:not([hidden]) [data-testid="find-replace-all"]').click();
    await browser.waitUntil(async () => (await codeLines()).join('\n').split('summe_alle').length === 4, {
      timeoutMsg: 'Replace all did not replace the three hits',
    });
    await expect($('[role="tabpanel"]:not([hidden]) [data-testid="find-count"]')).toHaveText('Keine Treffer');
    await browser.keys('Escape');
    // Discarded: the file keeps what Ctrl+S wrote.
    const saved = fs.readFileSync(pickedFiles.codePython);
    await closeActiveTab();
    await $('[data-testid="unsaved-prompt"]').waitForDisplayed();
    await $('[data-testid="unsaved-prompt"] [data-choice="discard"]').click();
    await $(tabSelector(path.basename(pickedFiles.codePython))).waitForExist({ reverse: true });
    expect(fs.readFileSync(pickedFiles.codePython).equals(saved)).toBe(true);
  });

  it('creates a new code file, which the library does not take', async () => {
    fs.rmSync(pickedFiles.codeNew, { force: true });
    await runFromPalette('document.newCode');
    const name = path.basename(pickedFiles.codeNew);
    await $(tabSelector(name)).waitForExist({
      timeout: 20_000,
      timeoutMsg: 'the new code file did not open',
    });
    await codeEditor().waitForDisplayed();
    expect(fs.readFileSync(pickedFiles.codeNew, 'utf8')).toBe('');
    expect(await statusText('status-code-language')).toBe('Shell');
    await browser.waitUntil(
      async () => browser.execute(() => document.activeElement?.closest('.cm-editor') !== null),
      {
        timeoutMsg: 'the new code file did not get the focus',
      },
    );
    await typeText('echo "Hallo"');
    await saveAndWait(pickedFiles.codeNew, Buffer.from('echo "Hallo"', 'utf8'));

    await browser.keys(['Control', 'Shift', 'p']);
    await $('[data-testid="command-palette"] [data-command="code.goToLine"]').waitForExist();
    expect(
      await $('[data-testid="command-palette"] [data-command="document.takeIntoLibrary"]').isExisting(),
    ).toBe(false);
    expect(await $('[data-testid="command-palette"] [data-command="editor.toggleSource"]').isExisting()).toBe(
      false,
    );
    await browser.keys('Escape');
    await $('[data-testid="command-palette"]').waitForExist({ reverse: true });
    await closeActiveTab();
    await $(tabSelector(name)).waitForExist({ reverse: true });
  });

  it('offers the words of the file while typing in a short code file', async () => {
    // Under Windows the page hung in the large file once the completion
    // opened (F-78); here the same completion opens in a short file.
    const source = largeTypeScript().split('\n').slice(0, 25).join('\n') + '\n';
    fs.writeFileSync(pickedFiles.codeShort, source, 'utf8');
    await openCode(pickedFiles.codeShort);
    await browser.waitUntil(async () => (await statusText('status-code-language')) === 'TypeScript');
    const id = (await $(tabSelector(path.basename(pickedFiles.codeShort))).getAttribute('data-tab')) ?? '';
    await browser.setTimeout({ script: 90_000 });
    // At the start of line 1; "rechne0" to "rechne2" are words of the file.
    await measureTyping(id, 'rechne', 'code');
    await browser.waitUntil(
      async () => browser.execute(() => document.querySelectorAll('.cm-tooltip-autocomplete li').length > 0),
      { timeoutMsg: 'no completion opened' },
    );
    await browser.keys('Escape');
    await $('.cm-tooltip-autocomplete').waitForExist({ reverse: true });
    await saveAndWait(pickedFiles.codeShort, Buffer.from(`rechne${source}`, 'utf8'));
    await closeActiveTab();
    await $(tabSelector(path.basename(pickedFiles.codeShort))).waitForExist({ reverse: true });
  });

  it('offers keywords and constants in a short code file', async () => {
    // "con" brings keywords and constants of the language, whose marks
    // CodeMirror draws with a fallback font; under Windows the page hung
    // there (F-78). The marks are now letters of the code font.
    const source = largeTypeScript().split('\n').slice(0, 25).join('\n') + '\n';
    fs.writeFileSync(pickedFiles.codeKeywords, source, 'utf8');
    await openCode(pickedFiles.codeKeywords);
    await browser.waitUntil(async () => (await statusText('status-code-language')) === 'TypeScript');
    const id = (await $(tabSelector(path.basename(pickedFiles.codeKeywords))).getAttribute('data-tab')) ?? '';
    await browser.setTimeout({ script: 90_000 });
    await measureTyping(id, 'con', 'code');
    await browser.waitUntil(
      async () =>
        browser.execute(() =>
          [...document.querySelectorAll('.cm-tooltip-autocomplete li')].some(
            (item) => item.querySelector('.cm-completionIcon-keyword') !== null,
          ),
        ),
      { timeoutMsg: 'no keyword offered' },
    );
    const mark = await browser.execute(() => {
      const icon = document.querySelector('.cm-tooltip-autocomplete .cm-completionIcon-keyword');
      return icon ? getComputedStyle(icon, '::after').content : '';
    });
    expect(mark).toBe('"kw"');
    await browser.keys('Escape');
    await $('.cm-tooltip-autocomplete').waitForExist({ reverse: true });
    await saveAndWait(pickedFiles.codeKeywords, Buffer.from(`con${source}`, 'utf8'));
    await closeActiveTab();
    await $(tabSelector(path.basename(pickedFiles.codeKeywords))).waitForExist({ reverse: true });
  });

  it('offers the words of the file at the top of a code file of 10,000 lines', async () => {
    // F-78: the short file passed under Windows (CI run 157) and the large
    // one hung at line 5001; this tells the size from the scrolled place.
    const source = largeTypeScript();
    fs.writeFileSync(pickedFiles.codeLargeTop, source, 'utf8');
    await openCode(pickedFiles.codeLargeTop);
    await browser.waitUntil(async () => (await statusText('status-code-language')) === 'TypeScript');
    const id = (await $(tabSelector(path.basename(pickedFiles.codeLargeTop))).getAttribute('data-tab')) ?? '';
    await browser.setTimeout({ script: 90_000 });
    await measureTyping(id, 'rechne', 'code');
    await browser.waitUntil(
      async () => browser.execute(() => document.querySelectorAll('.cm-tooltip-autocomplete li').length > 0),
      { timeoutMsg: 'no completion opened' },
    );
    await browser.keys('Escape');
    await $('.cm-tooltip-autocomplete').waitForExist({ reverse: true });
    await saveAndWait(pickedFiles.codeLargeTop, Buffer.from(`rechne${source}`, 'utf8'));
    await closeActiveTab();
    await $(tabSelector(path.basename(pickedFiles.codeLargeTop))).waitForExist({ reverse: true });
  });

  /**
   * Types `typed` at the start of `line` of a fresh copy of the large file,
   * waits for the completion and closes it, then checks what was saved.
   */
  async function completeInLargeFile(file: string, line: number, typed: string) {
    const source = largeTypeScript();
    fs.writeFileSync(file, source, 'utf8');
    await openCode(file);
    await browser.waitUntil(async () => (await statusText('status-code-language')) === 'TypeScript');
    const id = (await $(tabSelector(path.basename(file))).getAttribute('data-tab')) ?? '';
    if (line > 1) {
      await goToLine(String(line));
    }
    await browser.setTimeout({ script: 90_000 });
    await measureTyping(id, typed, 'code');
    await browser.waitUntil(
      async () => browser.execute(() => document.querySelectorAll('.cm-tooltip-autocomplete li').length > 0),
      { timeoutMsg: 'no completion opened' },
    );
    await browser.keys('Escape');
    await $('.cm-tooltip-autocomplete').waitForExist({ reverse: true });
    const lines = source.split('\n');
    lines[line - 1] = `${typed}${lines[line - 1] ?? ''}`;
    await saveAndWait(file, Buffer.from(lines.join('\n'), 'utf8'));
    await closeActiveTab();
    await $(tabSelector(path.basename(file))).waitForExist({ reverse: true });
  }

  // F-78 (CI run 159): "con" worked in a short file, the measurement at
  // line 5001 still hung and no renderer was left. These two tell the
  // words offered from the place in the large file.
  it('offers keywords at the top of a code file of 10,000 lines', async () => {
    await completeInLargeFile(pickedFiles.codeLargeKeywords, 1, 'con');
  });

  it('offers the words of the file at line 5001 of a code file of 10,000 lines', async () => {
    await completeInLargeFile(pickedFiles.codeLargeMiddle, 5001, 'rechne');
  });

  it('keeps the typing latency within the target in a code file of 10,000 lines', async () => {
    const source = largeTypeScript();
    fs.writeFileSync(pickedFiles.codeLarge, source, 'utf8');
    const started = Date.now();
    await openCode(pickedFiles.codeLarge);
    await browser.waitUntil(async () => (await statusText('status-code-language')) === 'TypeScript');
    const opened = Date.now() - started;
    const id = (await $(tabSelector(path.basename(pickedFiles.codeLarge))).getAttribute('data-tab')) ?? '';
    await goToLine('5001');
    // Numbers are formatted for the language of the interface.
    await browser.waitUntil(async () => (await statusText('status-code-position')) === 'Z. 5.001, Sp. 1');
    // About 30 s of typing; the script ends before the test's 120 s.
    await browser.setTimeout({ script: 90_000 });
    const latencies = await measureTyping(id, CODE_TYPED, 'code');
    expect(latencies).toHaveLength(CODE_TYPED.length);
    const lines = source.split('\n').length - 1;
    measured(
      `Code-Datei (${process.platform}, ${String(lines)} Zeilen): Öffnen bis Sprache ${String(opened)} ms`,
    );
    measured(
      `Code-Datei (${process.platform}): Tippen, ${String(latencies.length)} Anschläge (Ziel: 95 % ≤ ${String(TYPING_TARGET_MS)} ms): ${summary(latencies)}`,
    );
    // Everything typed arrived, in this order, at line 5001.
    const typedLines = CODE_TYPED.split('\n').slice(0, -1);
    const expected = source.split('\n');
    expected.splice(5000, 0, ...typedLines);
    await saveAndWait(pickedFiles.codeLarge, Buffer.from(expected.join('\n'), 'utf8'));
    expect(percentile(latencies, 0.95)).toBeLessThan(TYPING_LIMIT_MS);
    await closeActiveTab();
  });
});
