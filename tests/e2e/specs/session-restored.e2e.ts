/**
 * Stage 1, "Sitzung" (ADR 0016, decision 10), second half: after the
 * restart the tabs of the last session are open again, in their order,
 * with the active tab and each tab's selection.
 *
 * Runs in a new app process after session-quit.e2e.ts.
 */
import fs from 'node:fs';
import { $, $$, browser, expect } from '@wdio/globals';
import { activeDocumentId } from '../editing';
import { measureStartAndIdleMemory } from '../processes';
import { handover } from '../sandbox';
import { pinMainWindow } from '../session';

describe('Session after a restart (stage 1)', () => {
  before(async () => {
    await pinMainWindow();
    await $('[data-testid="workbench"]').waitForDisplayed({ timeout: 60_000 });
    // Section 6: the cold start with the tabs of the last session (processes.ts).
    await measureStartAndIdleMemory('tabs of the last session restored', { memory: false });
  });

  it('opens the tabs of the last session again, with the active tab and the selection', async () => {
    const saved = JSON.parse(fs.readFileSync(handover, 'utf8')) as {
      first: string;
      second: string;
      library: string[];
      external: number;
      study: string;
    };
    await browser.waitUntil(async () => (await activeDocumentId()) === saved.second, {
      timeout: 60_000,
      timeoutMsg: 'the active tab of the last session is not active again',
    });
    const open: string[] = [];
    for (const tab of await $$('[data-testid="tabs"] [role="tab"]').getElements()) {
      open.push((await tab.getAttribute('data-tab')) ?? '');
    }
    expect(open.filter((id) => !id.startsWith('ext:') && !id.startsWith('view:'))).toEqual(saved.library);
    expect(open.filter((id) => id.startsWith('ext:'))).toHaveLength(saved.external);
    // The gallery and the PDF (Phase 17): back in their place, the PDF at
    // the page it showed once it is shown.
    expect(open).toContain('view:gallery');
    expect(open).toContain(`view:media:${saved.study}`);
    await $(`[data-testid="tabs"] [data-tab="view:media:${saved.study}"]`).click();
    const pdf = $('[role="tabpanel"]:not([hidden]) [data-testid="pdf-view"]');
    await pdf.waitForDisplayed();
    await browser.waitUntil(async () => (await pdf.getAttribute('data-page')) === '2', {
      timeoutMsg: 'the PDF is not at the page of the last session',
    });
    // A normal end leaves nothing to recover.
    expect(await $('[data-testid="recovery-dialog"]').isExisting()).toBe(false);

    // The selection of the first document ("Mitte") is back.
    await $(`[data-testid="tabs"] [data-tab="${saved.first}"]`).click();
    await browser.waitUntil(async () => (await activeDocumentId()) === saved.first);
    await expect($('[data-testid="status-words"]')).toHaveText('Wörter: 1 von 3');
  });
});
