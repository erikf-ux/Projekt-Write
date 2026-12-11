/**
 * Media in the running app (Phase 8, ADR 0019). The acceptance criteria of
 * section 25:
 *
 * * originals stay byte for byte the same (checksums before and after);
 * * an aborted import leaves neither files nor rows;
 * * an SVG with script runs nothing; a test PDF after the pattern of
 *   CVE-2024-4367 runs nothing.
 *
 * Besides: folder import with subnets, refused files with their reason,
 * duplicates, the gallery, the image and the PDF view, and media in the
 * editor: inserted from the library, a PDF reference opened on its page,
 * pasted images imported (a duplicate reuses the existing medium).
 *
 * The import dialogs answer from `PW_E2E_PICK_MEDIA` (see sandbox.ts).
 * Runs after structure.e2e.ts in the same library.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { $, $$, browser, expect } from '@wdio/globals';
import {
  activeDocumentId,
  appendText,
  documentFile,
  libraryRoot,
  newDocument,
  renameActive,
  runFromPalette,
} from '../editing';
import { cvePdf, docx, pdf, png, SCRIPT_SVG } from '../fixtures';
import { longGermanText } from '../longText';
import { measured } from '../measurements';
import { mediaOriginals, pickedMedia } from '../sandbox';
import { pinMainWindow } from '../session';

function sha256(file: string): string {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

/** Every file below `dir` with its checksum and modification time. */
function snapshot(dir: string): Map<string, { sha: string; mtime: number }> {
  const files = new Map<string, { sha: string; mtime: number }>();
  for (const entry of fs.readdirSync(dir, { recursive: true, withFileTypes: true })) {
    if (entry.isFile()) {
      const file = path.join(entry.parentPath, entry.name);
      files.set(path.relative(dir, file), { sha: sha256(file), mtime: fs.statSync(file).mtimeMs });
    }
  }
  return files;
}

function write(file: string, content: Buffer | string) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
}

/** Files in the media folders of the library. */
function mediaFiles(): string[] {
  const found: string[] = [];
  for (const kind of ['images', 'pdf', 'attachments']) {
    const dir = path.join(libraryRoot, 'media', kind);
    if (fs.existsSync(dir)) {
      found.push(...fs.readdirSync(dir).map((name) => `${kind}/${name}`));
    }
  }
  return found.sort();
}

function importLeftovers(): string[] {
  const dir = path.join(libraryRoot, 'tmp');
  return fs.existsSync(dir) ? fs.readdirSync(dir).filter((name) => name.startsWith('import-')) : [];
}

/** The tab panel in front; the other media tabs stay in the DOM, hidden. */
const SHOWN = '[role="tabpanel"]:not([hidden])';

async function galleryTiles() {
  return $$('[data-testid="gallery-list"] [data-media]').getElements();
}

async function openTile(kind: string, title: string) {
  const tile = $(
    `//*[@data-testid="gallery-list"]//*[@data-media-kind="${kind}"][.//span[normalize-space()="${title}"]]`,
  );
  await tile.waitForDisplayed();
  // Select it and open it with the keyboard (Enter in the list box); a
  // WebDriver double click does not reach WebKitGTK as one dblclick.
  await tile.click();
  await browser.waitUntil(async () => (await tile.getAttribute('aria-selected')) === 'true');
  await browser.keys('Enter');
  await $(`${SHOWN} [data-testid="media-view"][data-kind="${kind}"]`).waitForDisplayed();
}

/** The id of a medium by its tile in the gallery. */
async function mediumId(kind: string, title: string): Promise<string> {
  await runFromPalette('media.gallery');
  const tile = $(
    `//*[@data-testid="gallery-list"]//*[@data-media-kind="${kind}"][.//span[normalize-space()="${title}"]]`,
  );
  await tile.waitForDisplayed();
  return (await tile.getAttribute('data-media')) ?? '';
}

/** Ctrl+click on a link of the visible document (see documents.e2e.ts). */
async function ctrlClick(href: string) {
  await browser.execute((address: string) => {
    const anchor = document.querySelector<HTMLElement>(
      `[role="tabpanel"]:not([hidden]) [data-testid="editor"] a[href="${address}"]`,
    );
    if (!anchor) {
      throw new Error(`no link to ${address}`);
    }
    const box = anchor.getBoundingClientRect();
    const options = {
      bubbles: true,
      cancelable: true,
      view: window,
      button: 0,
      clientX: box.left + box.width / 2,
      clientY: box.top + box.height / 2,
      ctrlKey: true,
    };
    anchor.dispatchEvent(new MouseEvent('mousedown', { ...options, buttons: 1 }));
    anchor.dispatchEvent(new MouseEvent('mouseup', options));
    anchor.dispatchEvent(new MouseEvent('click', options));
  }, href);
}

/** Pastes a file into the visible writing surface, as a screenshot would come. */
async function pasteFile(name: string, content: Buffer, type: string) {
  await browser.execute(
    (fileName: string, base64: string, mime: string) => {
      const bytes = Uint8Array.from(atob(base64), (character) => character.charCodeAt(0));
      const data = new DataTransfer();
      data.items.add(new File([bytes], fileName, { type: mime }));
      const editor = document.querySelector('[role="tabpanel"]:not([hidden]) [data-testid="editor"]');
      const event = new Event('paste', { bubbles: true, cancelable: true });
      Object.defineProperty(event, 'clipboardData', { value: data });
      editor?.dispatchEvent(event);
    },
    name,
    content.toString('base64'),
    type,
  );
}

/** Markers the hostile files try to set. */
async function markers() {
  return browser.execute(() => ({
    svg: (window as unknown as { __pwSvg?: number }).__pwSvg ?? null,
    cve: (window as unknown as { __pwCve?: number }).__pwCve ?? null,
    title: document.title,
  }));
}

const originals = {
  ankunft: path.join(pickedMedia.folder, 'Ankunft.png'),
  skript: path.join(pickedMedia.folder, 'Skript.svg'),
  studie: path.join(pickedMedia.folder, 'Tag 1', 'Studie.pdf'),
  cve: path.join(pickedMedia.folder, 'Tag 1', 'cve-2024-4367.pdf'),
  brief: path.join(pickedMedia.folder, 'Tag 1', 'Abend', 'Brief.docx'),
};

describe('Media (Phase 8)', () => {
  let originalsBefore: Map<string, { sha: string; mtime: number }>;
  let titleBefore: string;

  before(async () => {
    await pinMainWindow();
    await $('[data-testid="workbench"]').waitForDisplayed({ timeout: 60_000 });
    fs.rmSync(mediaOriginals, { recursive: true, force: true });
    write(originals.ankunft, png(320, 200, [40, 120, 200]));
    write(originals.skript, SCRIPT_SVG);
    // Text only on page 3: the search opens the PDF there (Phase 18).
    write(originals.studie, pdf(3, 'Studie Seite', { 3: 'Gletscherschmelze im Sommer' }));
    write(originals.cve, cvePdf());
    write(originals.brief, docx(false, ['Einladung zum Sommerfest am Seeufer']));
    // Refused, each with its reason.
    write(path.join(pickedMedia.folder, 'Makro.docm'), docx(true));
    write(
      path.join(pickedMedia.folder, 'Programm.png'),
      Buffer.from('MZ\x90\x00\x03 not an image', 'latin1'),
    );
    write(path.join(pickedMedia.folder, 'Notiz.md'), '# Notiz\n');
    write(path.join(pickedMedia.folder, '.versteckt.png'), png(4, 4, [0, 0, 0]));
    write(pickedMedia.duplicate, fs.readFileSync(originals.ankunft));
    write(path.join(pickedMedia.cancelled, 'Eins.png'), png(30, 30, [200, 50, 50]));
    write(path.join(pickedMedia.cancelled, 'Zwei.png'), png(30, 30, [50, 200, 50]));
    originalsBefore = snapshot(mediaOriginals);
    titleBefore = await browser.getTitle();
  });

  it('imports a folder with subnets, names what it refuses and keeps the originals byte for byte', async () => {
    await runFromPalette('media.gallery');
    await $('[data-testid="gallery"]').waitForDisplayed();
    expect(await galleryTiles()).toHaveLength(0);
    await $('[data-testid="gallery-import-folder"]').click();
    const dialog = $('[data-testid="media-import"]');
    await dialog.waitForDisplayed({ timeout: 30_000 });
    const names: string[] = [];
    for (const item of await $$('[data-testid="media-import-items"] [data-import-item]').getElements()) {
      names.push((await item.getAttribute('data-import-item')) ?? '');
    }
    expect(names.sort()).toEqual([
      'Ankunft.png',
      'Brief.docx',
      'Skript.svg',
      'Studie.pdf',
      'cve-2024-4367.pdf',
    ]);
    const reason = (name: string) => $(`[data-skipped="${name}"] [data-reason]`).getAttribute('data-reason');
    await $('[data-testid="media-import-skipped"] summary').click();
    expect(await reason('Makro.docm')).toBe('macro');
    expect(await reason('Programm.png')).toBe('type');
    expect(await reason('Notiz.md')).toBe('document');
    expect(await $('[data-skipped=".versteckt.png"]').isExisting()).toBe(false);
    expect(await $('[data-testid="media-import-from-folders"]').isSelected()).toBe(true);
    await $('[data-testid="media-import-confirm"]').click();
    await dialog.waitForExist({ reverse: true, timeout: 30_000 });
    await browser.waitUntil(async () => (await galleryTiles()).length === 5, { timeout: 30_000 });

    // Byte for byte: every original as before, every copy equal to its original.
    expect(snapshot(mediaOriginals)).toEqual(originalsBefore);
    const copies = mediaFiles();
    expect(copies).toHaveLength(5);
    const copySums = copies.map((file) => sha256(path.join(libraryRoot, 'media', file))).sort();
    const originalSums = Object.values(originals)
      .map((file) => sha256(file))
      .sort();
    expect(copySums).toEqual(originalSums);
    expect(importLeftovers()).toEqual([]);

    // The folders became subnets: Reise › Tag 1 › Abend.
    for (const name of ['Reise', 'Tag 1', 'Abend']) {
      const row = $(`//*[@data-subnet][.//span[normalize-space()="${name}"]]`);
      await row.waitForExist();
      if ((await row.getAttribute('aria-expanded')) === 'false') {
        await row.click();
        await browser.waitUntil(async () => (await row.getAttribute('aria-expanded')) === 'true');
      }
    }
    const subnetOf = async (title: string) =>
      $(
        `//*[@data-testid="explorer"]//*[@data-media][@data-subnet-member][.//span[normalize-space()="${title}"]]`,
      ).getAttribute('data-subnet-member');
    const subnetNamed = async (name: string) =>
      $(`//*[@data-subnet][.//span[normalize-space()="${name}"]]`).getAttribute('data-subnet');
    expect(await subnetOf('Ankunft')).toBe(await subnetNamed('Reise'));
    expect(await subnetOf('Studie')).toBe(await subnetNamed('Tag 1'));
    expect(await subnetOf('Brief')).toBe(await subnetNamed('Abend'));
  });

  it('shows an SVG with script as an image that runs nothing', async () => {
    await openTile('image', 'Skript');
    const image = $(`${SHOWN} [data-testid="media-image"]`);
    await browser.waitUntil(async () => Number(await image.getProperty('naturalWidth')) > 0, {
      timeoutMsg: 'the SVG was not shown',
    });
    // Time for an onload or a script to run if they could.
    await browser.pause(500);
    const after = await markers();
    expect(after.svg).toBeNull();
    expect(after.title).toBe(titleBefore);
    // The image is an image source, never part of the DOM.
    expect(await $('svg[onload]').isExisting()).toBe(false);
    expect(await image.getAttribute('src')).toMatch(/pwmedia/);
  });

  it('opens a PDF with pages, text and links, and the CVE-2024-4367 test PDF runs nothing', async () => {
    await runFromPalette('media.gallery');
    await openTile('pdf', 'Studie');
    const view = $(`${SHOWN} [data-testid="pdf-view"]`);
    await browser.waitUntil(async () => (await view.getAttribute('data-pages')) === '3', {
      timeout: 30_000,
      timeoutMsg: 'the PDF did not load',
    });
    await browser.waitUntil(
      async () => (await $(`${SHOWN} [data-testid="pdf-text"]`).getText()).includes('Studie Seite 1'),
      {
        timeoutMsg: 'no text layer',
      },
    );
    // An inner link jumps to its page; page buttons work.
    await $(`${SHOWN} [data-pdf-link="page:3"]`).click();
    await browser.waitUntil(async () => (await view.getAttribute('data-page')) === '3');
    await $(`${SHOWN} [data-testid="pdf-previous"]`).click();
    await browser.waitUntil(async () => (await view.getAttribute('data-page')) === '2');
    // A web link asks first; cancelling opens nothing.
    await $(`${SHOWN} [data-testid="pdf-page"]`).setValue('1');
    await browser.keys('Enter');
    await browser.waitUntil(async () => (await view.getAttribute('data-page')) === '1');
    await $(`${SHOWN} [data-pdf-link="https://example.org/quelle"]`).click();
    const prompt = $('[data-testid="pdf-link-prompt"]');
    await prompt.waitForDisplayed();
    await browser.keys('Escape');
    await prompt.waitForExist({ reverse: true });

    await runFromPalette('media.gallery');
    await openTile('pdf', 'cve-2024-4367');
    // Shown (its font refused or replaced) or refused as a whole: either way
    // nothing of the FontMatrix may run.
    await browser.waitUntil(
      () =>
        browser.execute(
          (shown) =>
            document.querySelector(`${shown} [data-testid="pdf-view"]`)?.getAttribute('data-pages') === '1' ||
            document.querySelector(`${shown} [data-testid="pdf-failed"]`) !== null,
          SHOWN,
        ),
      { timeout: 30_000, timeoutMsg: 'the CVE test PDF neither loaded nor failed' },
    );
    await browser.pause(1000);
    const after = await markers();
    expect(after.cve).toBeNull();
    expect(after.title).toBe(titleBefore);
  });

  it('offers the existing medium for a duplicate', async () => {
    await runFromPalette('media.gallery');
    await $('[data-testid="gallery-import"]').click();
    const dialog = $('[data-testid="media-import"]');
    await dialog.waitForDisplayed({ timeout: 30_000 });
    await $('[data-duplicate]').waitForDisplayed();
    expect(await $('[data-testid="media-import-duplicates"]').getValue()).toBe('useExisting');
    await $('[data-testid="media-import-confirm"]').click();
    await dialog.waitForExist({ reverse: true });
    await browser.pause(300);
    expect(await galleryTiles()).toHaveLength(5);
    expect(mediaFiles()).toHaveLength(5);
  });

  it('leaves neither files nor rows when an import is cancelled', async () => {
    const filesBefore = mediaFiles();
    await $('[data-testid="gallery-import-folder"]').click();
    const dialog = $('[data-testid="media-import"]');
    await dialog.waitForDisplayed({ timeout: 30_000 });
    expect(await $$('[data-testid="media-import-items"] [data-import-item]').getElements()).toHaveLength(2);
    // The copies wait in tmp/ while the dialog asks.
    expect(importLeftovers()).toHaveLength(1);
    await $('[data-testid="media-import-cancel"]').click();
    await dialog.waitForExist({ reverse: true });
    await browser.waitUntil(() => importLeftovers().length === 0, { timeoutMsg: 'copies left in tmp/' });
    expect(mediaFiles()).toEqual(filesBefore);
    expect(await galleryTiles()).toHaveLength(5);
    expect(snapshot(mediaOriginals)).toEqual(originalsBefore);
  });

  it('inserts an image and a PDF reference, shows them and opens the reference on its page', async () => {
    const arrival = await mediumId('image', 'Ankunft');
    const study = await mediumId('pdf', 'Studie');
    const id = await newDocument();
    await renameActive('Reisebericht');
    await appendText('Ankunft ');
    await runFromPalette('format.image');
    const picker = $('[data-testid="media-picker"]');
    await picker.waitForDisplayed();
    await $('[data-testid="media-picker-search"]').setValue('Ankunft');
    await $(`[data-testid="media-picker-list"] [data-media="${arrival}"]`).waitForDisplayed();
    await browser.keys('Enter');
    await picker.waitForExist({ reverse: true });
    // Shown through the media handler, in its own size.
    const picture = $(`${SHOWN} [data-pw-media-image="${arrival}"] img`);
    await browser.waitUntil(async () => Number(await picture.getProperty('naturalWidth')) === 320, {
      timeoutMsg: 'the image was not shown in the text',
    });

    await appendText(' Quelle ');
    await runFromPalette('format.pdfReference');
    // A new element: the first dialog is gone, and WebKitGTK reports a
    // handle to it as hidden instead of looking again.
    const pdfPicker = $('[data-testid="media-picker"]');
    await pdfPicker.waitForDisplayed();
    await $('[data-testid="media-picker-search"]').setValue('Studie');
    await $(`[data-testid="media-picker-list"] [data-media="${study}"]`).waitForDisplayed();
    await $('[data-testid="media-picker-page"]').setValue('2');
    await $('[data-testid="media-picker-insert"]').click();
    await pdfPicker.waitForExist({ reverse: true });
    const reference = `pwmedia://${study}#page=2`;
    await $(`${SHOWN} [data-testid="editor"] a[href="${reference}"]`).waitForExist();

    // Saved as Markdown with the media addresses, never a path.
    await browser.waitUntil(
      () => {
        const file = documentFile(id, 'md');
        const text = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
        // A new image floats left, the text beside it (Phase 16, ADR 0034).
        return (
          text.includes(`<img src="pwmedia://${arrival}" alt="Ankunft" align="left">`) &&
          text.includes(`](${reference})`)
        );
      },
      { timeout: 10_000, timeoutMsg: 'the media were not saved in the document' },
    );

    // Ctrl+click opens the PDF on the page of the reference.
    await ctrlClick(reference);
    await browser.waitUntil(async () => (await activeDocumentId()) === `view:media:${study}`, {
      timeoutMsg: 'Ctrl+click did not open the PDF',
    });
    const view = $(`${SHOWN} [data-testid="pdf-view"]`);
    await browser.waitUntil(async () => (await view.getAttribute('data-page')) === '2', {
      timeoutMsg: 'the PDF did not open on page 2',
    });
    // "Verwendet in" names the document.
    await expect($(`${SHOWN} [data-testid="media-uses"]`)).toHaveText(
      expect.stringContaining('Reisebericht'),
    );
  });

  it('imports pasted images and inserts them; a pasted duplicate uses the existing medium', async () => {
    const arrival = await mediumId('image', 'Ankunft');
    const id = await newDocument();
    await appendText('Eingefügt ');
    const before = mediaFiles();
    await pasteFile('Bildschirmfoto.png', fs.readFileSync(originals.ankunft), 'image/png');
    await $(`${SHOWN} [data-pw-media-image="${arrival}"]`).waitForExist({
      timeoutMsg: 'the pasted duplicate was not inserted as the existing medium',
    });
    expect(mediaFiles()).toEqual(before);

    await pasteFile('image.png', png(48, 32, [220, 160, 40]), 'image/png');
    await browser.waitUntil(() => mediaFiles().length === before.length + 1, {
      timeoutMsg: 'the pasted image was not imported',
    });
    const insertedImages = () =>
      browser.execute(() =>
        [
          ...document.querySelectorAll(
            '[role="tabpanel"]:not([hidden]) [data-testid="editor"] [data-pw-media-image]',
          ),
        ].map((element) => element.getAttribute('data-pw-media-image')),
      );
    // The file lands before the image is inserted (Phase 14 run: checked
    // in between, one image was still missing).
    await browser
      .waitUntil(async () => (await insertedImages()).length === 2, { timeout: 5_000 })
      .catch(() => undefined);
    const inserted = await insertedImages();
    expect(inserted).toHaveLength(2);
    expect(inserted[0]).toBe(arrival);
    await browser.waitUntil(
      () => {
        const file = documentFile(id, 'md');
        return (
          fs.existsSync(file) && (fs.readFileSync(file, 'utf8').match(/pwmedia:\/\//g) ?? []).length === 2
        );
      },
      { timeout: 10_000, timeoutMsg: 'the pasted images were not saved' },
    );
    expect(importLeftovers()).toEqual([]);

    // "Bild bearbeiten": caption and display size of the selected image.
    const pasted = inserted[1] ?? '';
    await $(`${SHOWN} [data-pw-media-image="${pasted}"]`).click();
    await runFromPalette('format.imageEdit');
    const dialog = $('[data-testid="image-dialog"]');
    await dialog.waitForDisplayed();
    await $('[data-testid="image-caption"]').setValue('Bunte Streifen');
    // As a choice in the list arrives (WebDriver's option click does not
    // reach the change handler in WebKitGTK).
    await browser.execute(() => {
      const size = document.querySelector<HTMLSelectElement>('[data-testid="image-size"]');
      if (size) {
        size.value = '50%';
        size.dispatchEvent(new Event('change', { bubbles: true }));
      }
    });
    await $('[data-testid="image-apply"]').click();
    await dialog.waitForExist({ reverse: true });
    const figure = $(`${SHOWN} [data-pw-media-image="${pasted}"]`);
    await expect(figure.$('.pw-media-caption')).toHaveText('Bunte Streifen');
    expect(await figure.getAttribute('style')).toContain('width: 50%');
    await browser.waitUntil(
      () =>
        new RegExp(
          `<img src="pwmedia://${pasted}" alt="[^"]*" title="Bunte Streifen" width="50%" align="left">`,
        ).test(fs.readFileSync(documentFile(id, 'md'), 'utf8')),
      { timeout: 10_000, timeoutMsg: 'caption and size were not saved in the allowed HTML subset' },
    );
  });

  it('resizes a library image by dragging a corner and with Alt+Shift+arrow keys, one undo step each', async () => {
    const arrival = await mediumId('image', 'Ankunft');
    const id = await newDocument();
    await appendText('Bild ');
    await runFromPalette('format.image');
    await $('[data-testid="media-picker"]').waitForDisplayed();
    await $('[data-testid="media-picker-search"]').setValue('Ankunft');
    await $(`[data-testid="media-picker-list"] [data-media="${arrival}"]`).waitForDisplayed();
    await browser.keys('Enter');
    const figure = $(`${SHOWN} [data-pw-media-image="${arrival}"]`);
    await browser.waitUntil(async () => Number(await figure.$('img').getProperty('naturalWidth')) === 320);
    const saved = () => {
      const file = documentFile(id, 'md');
      return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
    };
    const savedWidth = async (width: string | null) =>
      browser.waitUntil(
        () =>
          width === null
            ? saved().includes(`<img src="pwmedia://${arrival}" alt="Ankunft" align="left">`)
            : saved().includes(
                `<img src="pwmedia://${arrival}" alt="Ankunft" width="${width}" align="left">`,
              ),
        { timeout: 10_000, timeoutMsg: `the width ${String(width)} was not saved` },
      );

    // Drag the lower right corner to half the line, as the pointer does it.
    const live = await browser.execute((shown: string) => {
      const box = document.querySelector<HTMLElement>(shown);
      const handle = box?.querySelector<HTMLElement>('.pw-resize-handle[data-corner="se"]');
      const line = box?.parentElement;
      if (!box || !handle || !line) {
        throw new Error('no handle');
      }
      const start = handle.getBoundingClientRect();
      const x = start.left + start.width / 2;
      const y = start.top + start.height / 2;
      const target = line.clientWidth * 0.5 - box.getBoundingClientRect().width;
      const pointer = (type: string, dx: number) =>
        new PointerEvent(type, {
          bubbles: true,
          cancelable: true,
          composed: true,
          pointerId: 1,
          isPrimary: true,
          pointerType: 'mouse',
          button: 0,
          buttons: type === 'pointerup' ? 0 : 1,
          clientX: x + dx,
          clientY: y,
        });
      handle.dispatchEvent(pointer('pointerdown', 0));
      handle.dispatchEvent(pointer('pointermove', target / 2));
      handle.dispatchEvent(pointer('pointermove', target));
      const during = box.style.width;
      handle.dispatchEvent(pointer('pointerup', target));
      return during;
    }, `${SHOWN} [data-pw-media-image="${arrival}"]`);
    // Shown while dragging, saved when let go.
    expect(live).toBe('50%');
    await savedWidth('50%');
    expect(await figure.getAttribute('style')).toContain('width: 50%');

    // Selected (or next to the cursor), Alt+Shift+Left makes it 5 % narrower.
    await figure.click();
    await browser.keys(['Alt', 'Shift', 'ArrowLeft']);
    await savedWidth('45%');
    // Each change is one step of the undo history.
    await browser.keys(['Control', 'z']);
    await savedWidth('50%');
    await browser.keys(['Control', 'z']);
    await savedWidth(null);
  });

  it('lets the text flow beside an image over its whole height, left or right (Phase 16)', async () => {
    const arrival = await mediumId('image', 'Ankunft');
    const id = await newDocument();
    await runFromPalette('format.image');
    await $('[data-testid="media-picker"]').waitForDisplayed();
    await $('[data-testid="media-picker-search"]').setValue('Ankunft');
    await $(`[data-testid="media-picker-list"] [data-media="${arrival}"]`).waitForDisplayed();
    await browser.keys('Enter');
    const figure = $(`${SHOWN} [data-pw-media-image="${arrival}"]`);
    await browser.waitUntil(async () => Number(await figure.$('img').getProperty('naturalWidth')) === 320);
    expect(await figure.getAttribute('data-align')).toBe('left');
    // Several paragraphs typed after the image.
    for (let n = 1; n <= 4; n += 1) {
      await appendText(`Zeile ${String(n)} neben dem Bild.`);
      await browser.keys('Enter');
    }
    const layout = async () =>
      browser.execute((selector: string) => {
        const image = document.querySelector(selector)?.getBoundingClientRect();
        const surface = document.querySelector(selector)?.closest('.pw-surface');
        const lines = [...(surface?.querySelectorAll('p') ?? [])]
          .filter((p) => p.textContent.startsWith('Zeile'))
          .map((p) => {
            // The text only: the paragraph with the image holds the picture too.
            const walker = document.createTreeWalker(p, NodeFilter.SHOW_TEXT);
            const text = walker.nextNode();
            const range = document.createRange();
            if (text) {
              range.selectNodeContents(text);
            }
            const rect = range.getClientRects()[0];
            return { left: rect?.left ?? 0, right: rect?.right ?? 0, top: rect?.top ?? 0 };
          });
        return {
          image: { left: image?.left ?? 0, right: image?.right ?? 0, bottom: image?.bottom ?? 0 },
          lines,
        };
      }, `${SHOWN} [data-pw-media-image="${arrival}"]`);
    let shown = await layout();
    // Every line typed next to the image begins to its right, at its height.
    const beside = shown.lines.filter((line) => line.top < shown.image.bottom);
    expect(beside.length).toBeGreaterThanOrEqual(3);
    expect(beside.every((line) => line.left >= shown.image.right - 1)).toBe(true);

    // Selected as a mouse selects it: the embedded driver's click is only a
    // `click` event, the image selects itself on `mousedown`.
    const select = async () => {
      await browser.execute(
        (element: HTMLElement) => {
          element.scrollIntoView({ block: 'center' });
          const rect = element.getBoundingClientRect();
          const at = { clientX: rect.left + rect.width / 2, clientY: rect.top + rect.height / 2 };
          const target = document.elementFromPoint(at.clientX, at.clientY) ?? element;
          for (const type of ['mousedown', 'mouseup', 'click']) {
            target.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, ...at }));
          }
        },
        await figure.getElement(),
      );
      await browser.waitUntil(async () =>
        ((await figure.getAttribute('class')) ?? '').includes('ProseMirror-selectednode'),
      );
    };
    // Right instead: the image to the right, the text to its left.
    await select();
    await runFromPalette('format.imageFloatRight');
    await browser.waitUntil(async () => (await figure.getAttribute('data-align')) === 'right');
    shown = await layout();
    expect(
      shown.lines
        .filter((line) => line.top < shown.image.bottom)
        .every((line) => line.right <= shown.image.left + 1),
    ).toBe(true);
    await browser.waitUntil(
      () => {
        const file = documentFile(id, 'md');
        return (fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '').includes(
          `<img src="pwmedia://${arrival}" alt="Ankunft" align="right">`,
        );
      },
      { timeout: 10_000, timeoutMsg: 'the flow to the right was not saved' },
    );
    // Back into the line, then undone.
    await select();
    await runFromPalette('format.imageInline');
    await browser.waitUntil(async () => (await figure.getAttribute('data-align')) === null);
    await browser.keys(['Control', 'z']);
    await browser.waitUntil(async () => (await figure.getAttribute('data-align')) === 'right', {
      timeoutMsg: 'undo did not bring the flow back',
    });
  });

  it('shows a PDF reference as a card that opens with a click, with its pages in the document', async () => {
    const study = await mediumId('pdf', 'Studie');
    const id = await newDocument();
    await renameActive('Seitenschau');
    await appendText('Anhang: ');
    await runFromPalette('format.pdfReference');
    const picker = $('[data-testid="media-picker"]');
    await picker.waitForDisplayed();
    await $('[data-testid="media-picker-search"]').setValue('Studie');
    await $(`[data-testid="media-picker-list"] [data-media="${study}"]`).waitForDisplayed();
    await $('[data-testid="media-picker-page"]').setValue('2');
    // As a choice in the list arrives (WebDriver's option click does not
    // reach the change handler in WebKitGTK).
    const choose = (testId: string, value: string) =>
      browser.execute(
        (selector: string, chosen: string) => {
          const select = document.querySelector<HTMLSelectElement>(selector);
          if (!select) {
            throw new Error(`no ${selector}`);
          }
          select.value = chosen;
          select.dispatchEvent(new Event('change', { bubbles: true }));
        },
        `[data-testid="${testId}"]`,
        value,
      );
    await choose('pdf-pages-show', 'selection');
    await $('[data-testid="pdf-pages-selection"]').setValue('2-3');
    await choose('pdf-pages-width', '50%');
    await $('[data-testid="media-picker-insert"]').click();
    await picker.waitForExist({ reverse: true });

    // A card with file name and page, and the two pages drawn below it.
    const card = $(`${SHOWN} [data-pw-pdf-ref="${study}"]`);
    await card.waitForExist();
    await expect(card.$('.pw-pdf-meta')).toHaveText(expect.stringContaining('Seite 2 von 3'));
    const drawnPages = () =>
      browser.execute(
        (shown: string) =>
          [...document.querySelectorAll<HTMLElement>(`${shown} .pw-pdf-page`)].map((page) => ({
            page: page.getAttribute('data-page'),
            drawn: page.hasAttribute('data-drawn') && (page.querySelector('canvas')?.width ?? 0) > 0,
          })),
        SHOWN,
      );
    await browser.waitUntil(
      async () => {
        const pages = await drawnPages();
        return pages.length === 2 && pages.every((page) => page.drawn);
      },
      { timeout: 30_000, timeoutMsg: 'the pages of the PDF were not drawn in the document' },
    );
    expect((await drawnPages()).map((page) => page.page)).toEqual(['2', '3']);
    const reference = `pwmedia://${study}#page=2&pages=2-3&width=50`;
    await browser.waitUntil(
      () => fs.readFileSync(documentFile(id, 'md'), 'utf8').includes(`](${reference})`),
      {
        timeout: 10_000,
        timeoutMsg: 'the reference with its pages was not saved',
      },
    );

    // A plain click opens the PDF on the page of the reference.
    await card.$('a.pw-pdf-chip').click();
    await browser.waitUntil(async () => (await activeDocumentId()) === `view:media:${study}`, {
      timeoutMsg: 'a click on the card did not open the PDF',
    });
    const view = $(`${SHOWN} [data-testid="pdf-view"]`);
    await browser.waitUntil(async () => (await view.getAttribute('data-page')) === '2');

    // "PDF-Verweis bearbeiten …": all pages instead of the selection.
    await $(`[data-testid="tabs"] [data-tab="${id}"]`).click();
    await browser.waitUntil(async () => (await activeDocumentId()) === id);
    await runFromPalette('format.pdfReferenceEdit');
    const dialog = $('[data-testid="pdf-reference-dialog"]');
    await dialog.waitForDisplayed();
    await choose('pdf-pages-show', 'all');
    await $('[data-testid="pdf-reference-apply"]').click();
    await dialog.waitForExist({ reverse: true });
    await browser.waitUntil(async () => (await drawnPages()).filter((page) => page.drawn).length === 3, {
      timeout: 30_000,
      timeoutMsg: 'not all pages were drawn after the edit',
    });
    await browser.waitUntil(
      () =>
        fs
          .readFileSync(documentFile(id, 'md'), 'utf8')
          .includes(`](pwmedia://${study}#page=2&pages=all&width=50)`),
      { timeout: 10_000, timeoutMsg: 'the edited reference was not saved' },
    );
  });

  it('keeps the typing latency within the target next to shown PDF pages (50,000 words)', async () => {
    const study = await mediumId('pdf', 'Studie');
    const blocks = longGermanText(50_000).markdown.trimEnd().split('\n\n');
    const middle = Math.floor(blocks.length / 2);
    blocks.splice(
      middle,
      0,
      'Vor den Seiten der Studie schreibt sie weiter.',
      `[Studie](pwmedia://${study}#pages=all)`,
    );
    const created = await browser.execute(
      async (markdown: string) => {
        const internals = (
          window as unknown as {
            __TAURI_INTERNALS__: { invoke: (c: string, a: unknown) => Promise<unknown> };
          }
        ).__TAURI_INTERNALS__;
        const document = (await internals.invoke('document_create', {
          request: { title: 'Seitenleistung', format: 'md' },
        })) as { id: string };
        await internals.invoke('document_save', { request: { id: document.id, text: markdown } });
        return document.id;
      },
      `${blocks.join('\n\n')}\n`,
    );
    // Opened over the search, the way a user finds it.
    await browser.keys(['Control', 'Shift', 'f']);
    await $('[data-testid="search-field"]').waitForDisplayed();
    await browser.execute(() => {
      const field = document.querySelector<HTMLInputElement>('[data-testid="search-field"]');
      field?.focus();
      field?.select();
      // eslint-disable-next-line @typescript-eslint/no-deprecated -- the path the WebDriver types on
      document.execCommand('insertText', false, 'Seiten der Studie schreibt');
    });
    const hit = $(`[data-testid="search-results"] [data-hit="${created}"]`);
    await hit.waitForDisplayed({ timeout: 20_000, timeoutMsg: 'the long document was not found' });
    await hit.click();
    await browser.waitUntil(async () => (await activeDocumentId()) === created, { timeout: 20_000 });
    await browser.setTimeout({ script: 180_000 });
    const typed =
      ' Die Seiten liegen darunter, und sie tippt in Ruhe weiter, Wort für Wort, bis der Absatz fertig ist';
    const latencies = await browser.execute(
      async (documentId: string, keys: string) => {
        const panel = document.getElementById(`pw-panel-${documentId}`);
        const editor = [...(panel?.querySelectorAll<HTMLElement>('[data-testid="editor"]') ?? [])].find(
          (element) => element.getClientRects().length > 0,
        );
        const target = editor?.querySelector('.pw-pdf-ref')?.closest('p')?.previousElementSibling;
        if (!editor || !target) {
          throw new Error('no paragraph before the reference');
        }
        const drawn = () =>
          new Promise<void>((resolve) => {
            requestAnimationFrame(() => {
              const channel = new MessageChannel();
              channel.port1.onmessage = () => {
                resolve();
              };
              channel.port2.postMessage(null);
            });
          });
        const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
        // Opened at the place found, the found word is selected once the
        // editor is ready; the cursor is placed after that, or the first key
        // would replace the word.
        for (let waited = 0; window.getSelection()?.isCollapsed !== false && waited < 5000; waited += 50) {
          await sleep(50);
        }
        // The pages below are in view while typing: they are drawn meanwhile.
        target.scrollIntoView({ block: 'start' });
        editor.focus();
        const range = document.createRange();
        range.selectNodeContents(target);
        range.collapse(false);
        window.getSelection()?.removeAllRanges();
        window.getSelection()?.addRange(range);
        await drawn();
        const result: number[] = [];
        for (const character of keys) {
          const options = { key: character, bubbles: true, cancelable: true, composed: true };
          const start = performance.now();
          const active = document.activeElement ?? editor;
          if (active.dispatchEvent(new KeyboardEvent('keydown', options))) {
            // eslint-disable-next-line @typescript-eslint/no-deprecated -- the path the WebDriver types on
            document.execCommand('insertText', false, character);
          }
          active.dispatchEvent(new KeyboardEvent('keyup', options));
          await drawn();
          result.push(performance.now() - start);
          await sleep(Math.max(0, (character === ' ' ? 180 : 110) - (performance.now() - start)));
        }
        return result;
      },
      created,
      typed,
    );
    const sorted = [...latencies].sort((a, b) => a - b);
    const at = (share: number) => sorted[Math.max(0, Math.ceil(share * sorted.length) - 1)] ?? Number.NaN;
    const pages = await browser.execute(
      (shown: string) => document.querySelectorAll(`${shown} .pw-pdf-page[data-drawn]`).length,
      SHOWN,
    );
    measured(
      `Tippen neben gezeigten PDF-Seiten (${process.platform}, 50.000 Wörter, ${String(latencies.length)} Anschläge, ${String(pages)} Seiten gezeichnet): median ${at(0.5).toFixed(1)} ms, 95 % ${at(0.95).toFixed(1)} ms, max ${Math.max(...latencies).toFixed(1)} ms`,
    );
    expect(latencies).toHaveLength(typed.length);
    // The page in view is drawn while typing; pages further down wait (lazy).
    expect(pages).toBeGreaterThanOrEqual(1);
    // CI shows the trend only (section 6): only a gross regression fails.
    expect(at(0.95)).toBeLessThan(500);
    await browser.waitUntil(
      async () => (await $('[data-testid="status-save"]').getAttribute('data-state')) === 'saved',
      { timeout: 20_000, timeoutMsg: 'the typed text was not saved' },
    );
    expect(fs.readFileSync(documentFile(created, 'md'), 'utf8')).toContain(
      `Vor den Seiten der Studie schreibt sie weiter.${typed}\n\n[Studie](pwmedia://${study}#pages=all)`,
    );
    // Closed (its search hits stay out of later specs), back to the Explorer.
    await $(`[data-testid="tabs"] [role="tab"][data-tab="${created}"] button`).click();
    await $(`[data-testid="tabs"] [role="tab"][data-tab="${created}"]`).waitForExist({ reverse: true });
    await browser.keys(['Control', 'Shift', 'e']);
    await $('[data-testid="explorer"]').waitForDisplayed();
  });
});
