/**
 * Phase 15, package E (ADR 0032) in the real app: the context menu of the
 * writing surface (formatting on a selection, links, keyboard), opening a
 * link in a new tab and in place of the current one, web links to the
 * system browser, the line width as a setting with a live preview and
 * from the palette, all tags at once in the tag field, and the webview's
 * own menu suppressed outside text fields.
 *
 * The embedded WebDriver sends synthetic events (ADR 0003): a right click
 * is a `contextmenu` event at the place, selections are set in the page.
 *
 * Runs after language.e2e.ts in the same library.
 */
import fs from 'node:fs';
import path from 'node:path';
import { $, $$, browser, expect } from '@wdio/globals';
import { ariaProblems } from '../a11y';
import {
  activeDocumentId,
  activeEditor,
  appendText,
  newDocument,
  renameActive,
  runFromPalette,
} from '../editing';
import { appDirs, openedLinks } from '../sandbox';
import { closeSettings, openSettings, pinMainWindow } from '../session';

const MENU = '[data-testid="context-menu"]';
const SURFACE = '[role="tabpanel"]:not([hidden]) [data-testid="editor"]';

function readSettings(): Record<string, unknown> {
  return JSON.parse(fs.readFileSync(path.join(appDirs, 'config', 'settings.json'), 'utf8')) as Record<
    string,
    unknown
  >;
}

/** Selects the first occurrence of `text` in the visible writing surface. */
async function selectText(text: string): Promise<void> {
  await browser.execute(
    (surface: string, wanted: string) => {
      const editor = document.querySelector<HTMLElement>(surface);
      if (!editor) {
        throw new Error('no writing surface');
      }
      editor.focus();
      const walker = document.createTreeWalker(editor, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const at = node.textContent?.indexOf(wanted) ?? -1;
        if (at >= 0) {
          const range = document.createRange();
          range.setStart(node, at);
          range.setEnd(node, at + wanted.length);
          const selection = window.getSelection();
          selection?.removeAllRanges();
          selection?.addRange(range);
          document.dispatchEvent(new Event('selectionchange'));
          return;
        }
      }
      throw new Error(`no ${wanted}`);
    },
    SURFACE,
    text,
  );
  await browser.pause(150);
}

/** A right click in the middle of the first occurrence of `text` (or of a link with it). */
async function rightClickOn(text: string): Promise<boolean> {
  const prevented = await browser.execute(
    (surface: string, wanted: string) => {
      const editor = document.querySelector<HTMLElement>(surface);
      const walker = document.createTreeWalker(editor ?? document.body, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const at = node.textContent?.indexOf(wanted) ?? -1;
        if (at >= 0) {
          const range = document.createRange();
          range.setStart(node, at);
          range.setEnd(node, at + wanted.length);
          const box = range.getBoundingClientRect();
          const event = new MouseEvent('contextmenu', {
            bubbles: true,
            cancelable: true,
            button: 2,
            clientX: box.left + box.width / 2,
            clientY: box.top + box.height / 2,
          });
          node.parentElement?.dispatchEvent(event);
          return event.defaultPrevented;
        }
      }
      throw new Error(`no ${wanted}`);
    },
    SURFACE,
    text,
  );
  await $(MENU).waitForDisplayed({ timeoutMsg: 'the context menu did not open' });
  return prevented;
}

async function menuItems(scope = MENU): Promise<string[]> {
  return browser.execute(
    (selector: string) =>
      [...document.querySelectorAll(`${selector} [data-item]`)].map(
        (item) => item.getAttribute('data-item') ?? '',
      ),
    scope,
  );
}

async function choose(item: string): Promise<void> {
  await $(`${MENU} [data-item="${item}"]`).click();
  await $(MENU).waitForExist({ reverse: true });
}

async function waitSaved(): Promise<void> {
  await browser.waitUntil(
    async () => (await $('[data-testid="status-save"]').getAttribute('data-state')) === 'saved',
    { timeout: 10_000, timeoutMsg: 'the text was not saved' },
  );
}

async function tabIds(): Promise<string[]> {
  return browser.execute(() =>
    [...document.querySelectorAll('[data-testid="tabs"] [role="tab"]')].map(
      (tab) => tab.getAttribute('data-tab') ?? '',
    ),
  );
}

/** Shows the tab of a document and waits until it is in front. */
async function showTab(id: string): Promise<void> {
  await browser.execute((tab: string) => {
    document.querySelector<HTMLElement>(`[data-testid="tabs"] [data-tab="${tab}"]`)?.click();
  }, id);
  await browser.waitUntil(async () => (await activeDocumentId()) === id, {
    timeoutMsg: `tab ${id} not shown`,
  });
}

/** Inserts a link at the cursor with "Link …" (Ctrl+K): its text is the address. */
async function insertLink(address: string): Promise<void> {
  await browser.keys(['Control', 'k']);
  const field = $('[data-testid="link-address"]');
  await field.waitForDisplayed();
  await field.setValue(address);
  // A synthetic Enter submits no form (ADR 0003): the button does.
  await $('[data-testid="link-dialog"] button[type="submit"]').click();
  await $('[data-testid="link-dialog"]').waitForExist({ reverse: true });
}

/**
 * Chooses the style of the sheet. The WebDriver of WebKitGTK changes a
 * select without the change event React listens to, so the value is set
 * the way the user's choice sets it.
 */
async function chooseSurfaceStyle(value: string): Promise<void> {
  await browser.execute((style: string) => {
    const select = document.querySelector<HTMLSelectElement>('[data-testid="surface-style"]');
    if (select) {
      // eslint-disable-next-line @typescript-eslint/unbound-method
      const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set;
      setter?.call(select, style);
      select.dispatchEvent(new Event('change', { bubbles: true }));
    }
  }, value);
}

/** Width of the text column: the writing surface without its padding. */
async function textWidth(): Promise<number> {
  return browser.execute((surface: string) => {
    const editor = document.querySelector<HTMLElement>(surface);
    if (!editor) {
      return -1;
    }
    const style = getComputedStyle(editor);
    return editor.clientWidth - Number.parseFloat(style.paddingLeft) - Number.parseFloat(style.paddingRight);
  }, SURFACE);
}

/** Width of the editor host, the area the writing surface lies in. */
async function hostWidth(): Promise<number> {
  return browser.execute(
    (surface: string) => document.querySelector(surface)?.closest('[data-surface]')?.clientWidth ?? -1,
    SURFACE,
  );
}

describe('Context menu, links, line width and tags (Phase 15, ADR 0032)', () => {
  let target = '';

  before(async () => {
    await pinMainWindow();
    await $('[data-testid="workbench"]').waitForDisplayed({ timeout: 60_000 });
    await closeSettings();
    // Shortcuts from the Explorer, as accessibility.e2e.ts does.
    await browser.execute(() => {
      document.getElementById('pw-explorer-list')?.focus();
    });
    // `newDocument()` starts from an open tab (the files before this one leave one).
    if ((await tabIds()).length === 0) {
      await browser.keys(['Control', 'n']);
      await $('[data-testid="tabs"] [role="tab"][aria-selected="true"]').waitForExist();
    }
  });

  afterEach(async () => {
    for (let attempt = 0; attempt < 3 && (await $(MENU).isExisting()); attempt += 1) {
      await browser.keys('Escape');
    }
  });

  it('offers cut, copy, paste and the formatting for selected text, and applies it', async () => {
    await newDocument();
    await (await activeEditor()).click();
    await appendText('Fett und normal.');
    await waitSaved();
    await selectText('Fett');
    expect(await rightClickOn('Fett')).toBe(true);
    const items = await menuItems();
    for (const item of [
      'cut',
      'copy',
      'paste',
      'pastePlain',
      'selectAll',
      'format.bold',
      'format.italic',
      'blockFormat',
    ]) {
      expect(items).toContain(item);
    }
    expect(await $(`${MENU} [data-item="format.bold"]`).getAttribute('role')).toBe('menuitemcheckbox');
    expect(await ariaProblems(MENU)).toEqual([]);
    await choose('format.bold');
    await browser.waitUntil(
      () =>
        browser.execute(
          (surface: string) => document.querySelector(`${surface} strong`)?.textContent,
          SURFACE,
        ),
      { timeoutMsg: 'the selection did not become bold' },
    );
    expect(
      await browser.execute(
        (surface: string) => document.querySelector(`${surface} strong`)?.textContent,
        SURFACE,
      ),
    ).toBe('Fett');
  });

  it('opens from the keyboard, has a submenu for the paragraph format and gives the focus back', async () => {
    await browser.execute((surface: string) => {
      document.querySelector<HTMLElement>(surface)?.focus();
    }, SURFACE);
    await browser.waitUntil(() =>
      browser.execute(() => document.activeElement?.getAttribute('data-testid') === 'editor'),
    );
    // Tiptap focuses in the next animation frame (F-58); the bold command of
    // the test before must not take the focus from the menu.
    await browser.execute(
      () =>
        new Promise<void>((resolve) => {
          requestAnimationFrame(() => {
            requestAnimationFrame(() => {
              resolve();
            });
          });
        }),
    );
    await browser.keys(['Shift', 'F10']);
    await $(MENU).waitForDisplayed({ timeoutMsg: 'Shift+F10 did not open the menu of the writing surface' });
    expect(await browser.execute(() => document.activeElement?.getAttribute('role'))).toMatch(/^menuitem/);
    await browser.keys('End');
    await browser.waitUntil(
      async () =>
        (await browser.execute(() => document.activeElement?.getAttribute('data-item'))) === 'blockFormat',
      {
        timeout: 3_000,
        timeoutMsg: `End did not reach the last item (focus on ${String(
          await browser.execute(() => document.activeElement?.outerHTML.slice(0, 120)),
        )})`,
      },
    );
    await browser.keys('ArrowRight');
    await $('[data-testid="context-submenu"]').waitForDisplayed();
    expect(await menuItems('[data-testid="context-submenu"]')).toEqual(
      expect.arrayContaining([
        'format.paragraph',
        'format.heading1',
        'format.bulletList',
        'format.blockquote',
      ]),
    );
    expect(await ariaProblems('[data-testid="context-submenu"]')).toEqual([]);
    await browser.keys('ArrowLeft');
    await $('[data-testid="context-submenu"]').waitForExist({ reverse: true });
    await browser.keys('Escape');
    await $(MENU).waitForExist({ reverse: true });
    expect(await browser.execute(() => document.activeElement?.getAttribute('data-testid'))).toBe('editor');
  });

  it('opens an internal link in a new tab and in place of the current one', async () => {
    target = await newDocument();
    await renameActive('Linkziel');
    await (await activeEditor()).click();
    await appendText('Hier ist das Ziel.');
    await waitSaved();
    const source = await newDocument();
    await (await activeEditor()).click();
    await appendText('Siehe ');
    await insertLink(`pwrite://${target}`);
    await waitSaved();
    // Only the source stays open.
    await showTab(target);
    await browser.keys(['Control', 'w']);
    await browser.waitUntil(async () => !(await tabIds()).includes(target));
    await showTab(source);

    await rightClickOn(`pwrite://${target}`);
    expect(await menuItems()).toEqual(
      expect.arrayContaining(['linkOpen', 'linkOpenTab', 'linkEdit', 'linkCopy', 'linkRemove']),
    );
    await choose('linkOpenTab');
    await browser.waitUntil(async () => (await activeDocumentId()) === target, {
      timeoutMsg: '"In neuem Tab öffnen" did not open the document',
    });
    expect(await tabIds()).toEqual(expect.arrayContaining([source, target]));
    await expect($(SURFACE)).toHaveText(expect.stringContaining('Hier ist das Ziel.'));

    // "Link öffnen" replaces the (saved) current tab.
    await browser.keys(['Control', 'w']);
    await browser.waitUntil(async () => !(await tabIds()).includes(target));
    await showTab(source);
    const before = await tabIds();
    await rightClickOn(`pwrite://${target}`);
    await choose('linkOpen');
    // The linked document is shown at once and takes the place of the
    // current tab only once it is read (links.ts, openInPlace).
    await browser.waitUntil(
      async () => (await activeDocumentId()) === target && !(await tabIds()).includes(source),
      { timeoutMsg: '"Link öffnen" did not replace the current tab' },
    );
    expect((await tabIds()).indexOf(target)).toBe(before.indexOf(source));
  });

  it('opens a web link in the system browser', async () => {
    await newDocument();
    await (await activeEditor()).click();
    await appendText('Web: ');
    await insertLink('https://example.org/phase-15');
    await rightClickOn('https://example.org/phase-15');
    expect(await $(`${MENU} [data-item="linkOpen"]`).getText()).toContain('Browser');
    expect(await menuItems()).not.toContain('linkOpenTab');
    await choose('linkOpen');
    await browser.waitUntil(
      () =>
        fs.existsSync(openedLinks) &&
        fs.readFileSync(openedLinks, 'utf8').split('\n').includes('https://example.org/phase-15'),
      { timeoutMsg: 'the web link was not handed to the system' },
    );
  });

  it('suppresses the webview menu outside text fields and keeps it in them', async () => {
    const result = await browser.execute(() => {
      const fire = (element: Element | null) => {
        const event = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2 });
        element?.dispatchEvent(event);
        return event.defaultPrevented;
      };
      return {
        toolbar: fire(document.querySelector('[data-testid="toolbar"]')),
        explorer: fire(document.getElementById('explorer-title')),
      };
    });
    expect(result).toEqual({ toolbar: true, explorer: true });
    await $('[data-testid="explorer-filter-toggle"]').click();
    const field = await browser.execute(() => {
      const event = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2 });
      document.querySelector('[data-testid="explorer-filter-text"]')?.dispatchEvent(event);
      return event.defaultPrevented;
    });
    expect(field).toBe(false);
    await $('[data-testid="explorer-filter-toggle"]').click();
  });

  it('changes the line width in the settings with a live preview, and to the full width', async () => {
    await showTab(target);
    const start = await textWidth();
    expect(readSettings()['lineWidth'] ?? 90).toBe(90);
    await openSettings('general');
    const field = $('[data-testid="line-width"]');
    await field.setValue('60');
    await browser.waitUntil(async () => (await textWidth()) < start - 40, {
      timeoutMsg: 'the writing surface did not get narrower',
    });
    await browser.keys('Enter');
    await browser.waitUntil(() => readSettings()['lineWidth'] === 60, {
      timeoutMsg: 'the width was not saved',
    });
    // Full width: the sheet (Phase 16) all across, but for its edges.
    await $('[data-testid="limit-line-width"]').click();
    await browser.waitUntil(async () => (await textWidth()) > (await hostWidth()) - 140, {
      timeoutMsg: 'the full width was not applied',
    });
    expect(await ariaProblems('[data-testid="settings-general"]')).toEqual([]);
    await $('[data-testid="limit-line-width"]').click();
    await closeSettings();

    // From the palette, in steps of ten.
    await runFromPalette('lineWidth.wider');
    await browser.waitUntil(() => readSettings()['lineWidth'] === 70);
    await openSettings('general');
    await $('[data-testid="line-width"]').setValue('90');
    await browser.keys('Enter');
    await browser.waitUntil(() => readSettings()['lineWidth'] === 90);
    await closeSettings();
    await browser.waitUntil(async () => Math.abs((await textWidth()) - start) < 1, {
      timeoutMsg: 'the width did not come back',
    });
  });

  it('shows the writing area as a sheet whose colour can be chosen and stays readable (Phase 16)', async () => {
    await showTab(target);
    const sheet = async () =>
      browser.execute((surface: string) => {
        const editor = document.querySelector<HTMLElement>(surface);
        const host = editor?.closest<HTMLElement>('[data-surface]');
        if (!editor || !host) {
          return null;
        }
        const style = getComputedStyle(editor);
        return {
          mode: host.getAttribute('data-surface'),
          background: style.backgroundColor,
          around: getComputedStyle(host).backgroundColor,
          border: style.borderTopWidth,
          color: style.color,
        };
      }, SURFACE);
    // By default a sheet with a frame, set off from what is around it.
    let shown = await sheet();
    expect(shown?.mode).toBe('both');
    expect(shown?.border).toBe('1px');
    expect(shown?.background).not.toBe(shown?.around);

    // A dark blue of one's own: the text turns white to stay readable.
    await openSettings('general');
    await $('[data-testid="surface-color"]').waitForDisplayed();
    await browser.execute(() => {
      const input = document.querySelector<HTMLInputElement>('[data-testid="surface-color"]');
      if (input) {
        // React watches the property on the element: the prototype's setter
        // changes the value the way the colour picker does.
        // eslint-disable-next-line @typescript-eslint/unbound-method
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
        setter?.call(input, '#1a3a6b');
        input.dispatchEvent(new Event('input', { bubbles: true }));
        input.dispatchEvent(new Event('change', { bubbles: true }));
      }
    });
    await browser.waitUntil(async () => (await sheet())?.background === 'rgb(26, 58, 107)', {
      timeoutMsg: 'the sheet did not take the colour',
    });
    expect((await sheet())?.color).toBe('rgb(255, 255, 255)');
    await $('[data-testid="surface-readable"]').waitForDisplayed();
    await browser.waitUntil(
      () => {
        const surface = readSettings()['surface'] as { color?: string } | undefined;
        return surface?.color === '#1a3a6b';
      },
      { timeoutMsg: 'the colour was not saved' },
    );
    // Only a frame, then not at all.
    await chooseSurfaceStyle('border');
    await browser.waitUntil(async () => (await sheet())?.mode === 'border');
    await chooseSurfaceStyle('none');
    await browser.waitUntil(async () => (await sheet())?.border === '0px');
    expect(await ariaProblems('[data-testid="settings-general"]')).toEqual([]);
    // Back to the default for the later tests.
    await chooseSurfaceStyle('both');
    await $('[data-testid="surface-color-reset"]').click();
    await browser.waitUntil(
      () => {
        const surface = readSettings()['surface'] as { style?: string; color?: string | null } | undefined;
        return surface?.style === 'both' && surface.color === null;
      },
      { timeoutMsg: 'the default was not restored' },
    );
    await closeSettings();
    shown = await sheet();
    expect(shown?.color).not.toBe('rgb(255, 255, 255)');
  });

  it('lists every existing tag as soon as the tag field opens, and takes one by keyboard', async () => {
    await runFromPalette('document.tags');
    await $('[data-testid="tags-dialog"]').waitForDisplayed();
    await $('[data-testid="tags-input"]').setValue('Phase15');
    await browser.keys('Enter');
    await $('[data-testid="tags-current"] [data-tag]').waitForExist();
    await browser.keys('Escape');
    await browser.keys('Escape');
    await $('[data-testid="tags-dialog"]').waitForExist({ reverse: true });

    await newDocument();
    await runFromPalette('document.tags');
    await $('[data-testid="tags-dialog"]').waitForDisplayed();
    // Nothing typed: the list is there with every tag and its count.
    const list = $('[data-testid="tags-suggestions"]');
    await list.waitForDisplayed({ timeoutMsg: 'no tags listed on opening' });
    const offered = await $$('[data-testid="tags-suggestions"] [data-tag-suggestion]').map((option) =>
      option.getText(),
    );
    expect(offered.some((text) => text.includes('# Phase15'))).toBe(true);
    expect(await $('[data-testid="tags-input"]').getAttribute('aria-expanded')).toBe('true');
    expect(await ariaProblems('[data-testid="tags-dialog"]')).toEqual([]);
    // Typing filters; ArrowDown and Enter take the first.
    await $('[data-testid="tags-input"]').setValue('hase1');
    await browser.waitUntil(
      async () => (await $$('[data-testid="tags-suggestions"] [data-tag-suggestion]').length) === 1,
    );
    await browser.keys('ArrowDown');
    await browser.keys('Enter');
    await browser.waitUntil(
      async () => (await $('[data-testid="tags-current"]').getText()).includes('Phase15'),
      { timeoutMsg: 'the tag was not added' },
    );
    for (let press = 0; press < 3 && (await $('[data-testid="tags-dialog"]').isExisting()); press += 1) {
      await browser.keys('Escape');
      await browser.pause(200);
    }
  });
});
