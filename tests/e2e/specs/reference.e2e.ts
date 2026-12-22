/**
 * Phase 7, "Der Explorer bleibt mit der Referenzbibliothek flüssig" (ADR
 * 0017, decision 17), measured in the running app with the library that
 * reference-prepare.e2e.ts built. The targets:
 *
 * * the tree stands at most 1 s after the library begins to open (the app
 *   sets two performance marks);
 * * opening and closing a subnet and a tag filter show within 100 ms;
 * * scrolling through a large open tree keeps 95 % of the frames below
 *   33 ms (at least 30 frames per second, the target of the Mesh).
 *
 * The values are logged and reported (bericht-phase-7.md). Opening and
 * closing is checked against its target. Opening the library, the filter
 * and scrolling depend on the machine (F-28: met on one container, missed
 * on another): they are checked against limits that catch a regression,
 * until the targets are confirmed on the reference device.
 *
 * Phase 8 adds the gallery with the 5,000 media of the reference library
 * (section 17: "Galerie, virtualisiert, mit Vorschaubildern"): it shows its
 * first tiles, keeps only the visible rows in the DOM and scrolls, once
 * through thumbnails it has not loaded yet and once more through the same
 * stretch; the values are logged for the report.
 *
 * Phase 9 measures the global search: from typing a query to its hits on
 * screen, against the target of section 6 (300 ms).
 *
 * Phase 14 measures the cold start and the idle memory there first
 * (section 6, processes.ts).
 *
 * Phase 19 (ADR 0039) adds 30,000 confirmed connections to the Mesh and
 * opens a rich-text document of the library and types in it.
 *
 * Runs in a new app process after reference-prepare.e2e.ts.
 */
import { $, browser, expect } from '@wdio/globals';
import { appendText, newDocument, runFromPalette } from '../editing';
import { measured } from '../measurements';
import { measureMemory, measureStartAndIdleMemory } from '../processes';
import { pinMainWindow } from '../session';
import { measureTyping, TYPING_LIMIT_MS, TYPING_TARGET_MS } from '../typing';

/** 100 key presses with one Enter (as in the performance test of the source view). */
const TYPED_WHILE_READING =
  ' Nachts las sie den Text noch einmal, Satz für Satz, und strich, was zu laut war.\nDann schlief Anna.';

/** Targets (ADR 0017, decision 17). */
const REACTION_MS = 100;
/** Regression limits while the targets wait for the reference device. */
const READY_LIMIT_MS = 1_500;
const FILTER_LIMIT_MS = 200;
const FRAME_LIMIT_MS = 50;
/** Gallery, first pass through not yet loaded thumbnails (Phase 8). */
const GALLERY_FIRST_PASS_LIMIT_MS = 150;
/** Global search, first hits (section 6: 300 ms; Phase 9). */
const SEARCH_LIMIT_MS = 300;
/** The pause of the search field after the last keystroke (searchStore.ts). */
const SEARCH_DELAY_MS = 60;

function percentile(values: number[], share: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil(share * sorted.length) - 1)] ?? 0;
}

function format(values: number[]): string {
  const sorted = [...values].sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)] ?? 0;
  return `median ${median.toFixed(1)} ms, 95 % ${percentile(values, 0.95).toFixed(1)} ms, max ${(sorted[sorted.length - 1] ?? 0).toFixed(1)} ms`;
}

describe('Explorer with the reference library (Phase 7)', () => {
  before(async () => {
    await pinMainWindow();
    await $('[data-testid="workbench"]').waitForDisplayed({ timeout: 120_000 });
    await $('[data-testid="explorer"] [data-subnet]').waitForExist({ timeout: 120_000 });
    // Section 6: cold start and idle memory with the reference library (processes.ts).
    await measureStartAndIdleMemory('reference library, 10,000 documents');
  });

  it('shows the tree after the library begins to open (target 1 s)', async () => {
    const samples: number[] = [];
    for (let run = 0; run < 3; run += 1) {
      // A reload opens the library in the interface again.
      await browser.refresh();
      await $('[data-testid="explorer"] [data-subnet]').waitForExist({ timeout: 60_000 });
      await browser.waitUntil(() =>
        browser.execute(() => performance.getEntriesByName('pw:explorer-ready').length > 0),
      );
      samples.push(
        await browser.execute(() => {
          const opening = performance.getEntriesByName('pw:library-opening')[0];
          const ready = performance.getEntriesByName('pw:explorer-ready')[0];
          return (ready?.startTime ?? 0) - (opening?.startTime ?? 0);
        }),
      );
    }
    const counts = await browser.execute(() => ({
      subnets: document.querySelectorAll('[data-testid="explorer"] [data-subnet][aria-level="1"]').length,
      unassigned: document.querySelector('[data-group="unassigned"]')?.textContent ?? '',
    }));
    measured(
      `Explorer of the reference library (${process.platform}): ready after ${samples.map((ms) => ms.toFixed(0)).join(', ')} ms; ${String(counts.subnets)} subnets on the top level shown; ${counts.unassigned}`,
    );
    expect(Math.max(...samples)).toBeLessThanOrEqual(READY_LIMIT_MS);
  });

  it('opens and closes subnets within 100 ms and filters by a tag (target 100 ms)', async () => {
    const toggles = await browser.execute(async () => {
      const frame = () =>
        new Promise<void>((resolve) => {
          requestAnimationFrame(() => {
            resolve();
          });
        });
      const times: number[] = [];
      for (let round = 0; round < 10; round += 1) {
        const rows = [
          ...document.querySelectorAll<HTMLElement>('[data-testid="explorer"] [data-subnet][aria-level="1"]'),
        ];
        const row = rows[round % rows.length];
        if (!row) {
          break;
        }
        for (let click = 0; click < 2; click += 1) {
          const start = performance.now();
          row.click();
          await frame();
          await frame();
          times.push(performance.now() - start);
        }
      }
      return times;
    });

    await $('[data-testid="explorer-filter-toggle"]').click();
    await $('[data-testid="explorer-filter-tags"]').click();
    await $('[data-testid="explorer-filter-tag-list"] [data-tag-choice]').waitForExist();
    const filter = await browser.execute(async () => {
      const frame = () =>
        new Promise<void>((resolve) => {
          requestAnimationFrame(() => {
            resolve();
          });
        });
      const times: number[] = [];
      for (let round = 0; round < 5; round += 1) {
        const choice = document.querySelectorAll<HTMLElement>('[data-tag-choice]')[round];
        if (!choice) {
          break;
        }
        const start = performance.now();
        choice.click();
        await frame();
        await frame();
        times.push(performance.now() - start);
        // Off again, for the next tag.
        document.querySelector<HTMLElement>('[data-testid="explorer-filter-clear"]')?.click();
        await frame();
      }
      return times;
    });
    console.log(`Explorer: open or close a subnet ${format(toggles)}; tag filter ${format(filter)}`);
    expect(toggles.length).toBeGreaterThanOrEqual(10);
    expect(filter.length).toBe(5);
    expect(percentile(toggles, 0.95)).toBeLessThanOrEqual(REACTION_MS);
    expect(Math.max(...filter)).toBeLessThanOrEqual(FILTER_LIMIT_MS);
  });

  it('scrolls through a large open tree (target 30 frames per second)', async () => {
    // A title filter opens every subnet with a match: a long tree.
    const result = await browser.execute(async () => {
      const frame = () =>
        new Promise<number>((resolve) => {
          requestAnimationFrame((time) => {
            resolve(time);
          });
        });
      const input = document.querySelector<HTMLInputElement>('[data-testid="explorer-filter-text"]');
      if (!input) {
        throw new Error('no filter field');
      }
      // Typed the way the WebDriver types (see editing.ts).
      input.focus();
      // eslint-disable-next-line @typescript-eslint/no-deprecated -- the path the WebDriver types on
      document.execCommand('insertText', false, 'Kapitel');
      await frame();
      await frame();
      const list = document.getElementById('pw-explorer-list');
      if (!list) {
        throw new Error('no Explorer list');
      }
      const height = list.scrollHeight;
      // The machine's own pace first: frames without any work.
      const idle: number[] = [];
      let previous = await frame();
      for (let step = 0; step < 90; step += 1) {
        const now = await frame();
        idle.push(now - previous);
        previous = now;
      }
      // Fast scrolling, 80 px a frame (about 4,800 px/s), and a hard fling at 240 px.
      const scrolled = async (pixels: number) => {
        const intervals: number[] = [];
        let last = await frame();
        for (let step = 0; step < 180; step += 1) {
          list.scrollTop = (list.scrollTop + pixels) % Math.max(1, height - list.clientHeight);
          const now = await frame();
          intervals.push(now - last);
          last = now;
        }
        return intervals;
      };
      const deltas = await scrolled(80);
      const fling = await scrolled(240);
      // The floor of this machine for scrolling: a plain list of the same
      // size and place, without React, scrolled the same way.
      const plain = document.createElement('div');
      const rect = list.getBoundingClientRect();
      plain.style.cssText = `position:fixed;left:${String(rect.left)}px;top:${String(rect.top)}px;width:${String(rect.width)}px;height:${String(rect.height)}px;overflow-y:auto;z-index:99;background:var(--pw-color-sidebar)`;
      const inner = document.createElement('div');
      inner.style.cssText = `position:relative;height:${String(height)}px`;
      for (let row = 0; row < Math.round(height / 26); row += 1) {
        const item = document.createElement('div');
        item.className = 'text-ui';
        item.style.cssText = `position:absolute;left:0;right:0;top:${String(row * 26)}px;height:26px;padding-left:28px`;
        item.textContent = `Kapitel ${String(row)}`;
        inner.append(item);
      }
      plain.append(inner);
      document.body.append(plain);
      const floor: number[] = [];
      let before = await frame();
      for (let step = 0; step < 180; step += 1) {
        plain.scrollTop = (plain.scrollTop + 240) % Math.max(1, height - plain.clientHeight);
        const now = await frame();
        floor.push(now - before);
        before = now;
      }
      plain.remove();
      return { deltas, fling, idle, floor, rows: Math.round(height / 26) };
    });
    console.log(
      `Explorer: scrolling through ${String(result.rows)} rows at 80 px a frame ${format(result.deltas)}; at 240 px ${format(result.fling)}; without work ${format(result.idle)}; a plain list without React at 240 px ${format(result.floor)}`,
    );
    expect(result.rows).toBeGreaterThan(500);
    expect(percentile(result.deltas, 0.95)).toBeLessThanOrEqual(FRAME_LIMIT_MS);
  });
});

describe('Gallery with the reference library (Phase 8)', () => {
  it('shows 5,000 media virtualised and scrolls through them', async () => {
    const started = await browser.execute(() => performance.now());
    await runFromPalette('media.gallery');
    await $('[data-testid="gallery-list"] [data-media]').waitForDisplayed({ timeout: 30_000 });
    const shown = await browser.execute(() => performance.now());
    const result = await browser.execute(async () => {
      const list = document.querySelector<HTMLElement>('[data-testid="gallery-list"]');
      if (!list) {
        throw new Error('no gallery');
      }
      const frame = () =>
        new Promise<number>((resolve) => {
          requestAnimationFrame(() => {
            resolve(performance.now());
          });
        });
      // 120 frames at 240 px: a fast fling through about 170 rows.
      const pass = async () => {
        const deltas: number[] = [];
        let before = await frame();
        for (let step = 0; step < 120; step += 1) {
          list.scrollTop += 240;
          const now = await frame();
          deltas.push(now - before);
          before = now;
        }
        return deltas;
      };
      const tilesBefore = list.querySelectorAll('[data-media]').length;
      // First pass: every thumbnail is loaded and decoded for the first time.
      const first = await pass();
      const tilesAfter = list.querySelectorAll('[data-media]').length;
      // The same stretch again, the thumbnails now in the webview's cache.
      list.scrollTop = 0;
      await new Promise((resolve) => setTimeout(resolve, 1_500));
      const again = await pass();
      return { tilesBefore, tilesAfter, height: list.scrollHeight, first, again };
    });
    measured(
      `Gallery of the reference library: first tiles after ${(shown - started).toFixed(0)} ms (palette included); ${String(result.tilesBefore)} tiles in the DOM, ${String(result.tilesAfter)} after scrolling; scrolling at 240 px a frame, first pass ${format(result.first)}; same stretch again ${format(result.again)}`,
    );
    // Virtualised: a screenful of tiles, not 5,000.
    expect(result.tilesBefore).toBeGreaterThan(0);
    expect(result.tilesBefore).toBeLessThan(400);
    expect(result.tilesAfter).toBeLessThan(400);
    expect(result.height).toBeGreaterThan(20_000);
    // The master prompt names no target for the gallery: the cached pass keeps the
    // Explorer's limit, the first pass (loading and decoding every
    // thumbnail) a limit that catches a regression (bericht-phase-8.md).
    expect(percentile(result.again, 0.95)).toBeLessThanOrEqual(FRAME_LIMIT_MS);
    expect(percentile(result.first, 0.95)).toBeLessThanOrEqual(GALLERY_FIRST_PASS_LIMIT_MS);
  });
});

describe('Search with the reference library (Phase 9)', () => {
  it('shows the first hits within 300 ms (section 6)', async () => {
    await browser.keys(['Control', 'Shift', 'f']);
    await $('[data-testid="search-field"]').waitForDisplayed();
    const queries = [
      'Krankenhaus',
      'haus',
      'Muller',
      'Mueller',
      'Strasse',
      'C++',
      'Kapitel',
      'e',
      'zuerich',
      'Literatur Quelle Zitat',
    ];
    const samples = await browser.execute(async (texts: string[]) => {
      const field = document.querySelector<HTMLInputElement>('[data-testid="search-field"]');
      if (!field) {
        throw new Error('no search field');
      }
      // Only the marks for this text: the panel opened with the hits of the
      // last search, and their mark may come late (CI run 146).
      const shown = (text: string) =>
        performance
          .getEntriesByName('pw:search-shown')
          .filter((mark) => ((mark as PerformanceMark).detail as { query?: string } | null)?.query === text);
      const results: { query: string; ms: number; hits: number }[] = [];
      // Twice: the first round also warms SQLite's page cache.
      for (let round = 0; round < 2; round += 1) {
        for (const text of texts) {
          const before = shown(text).length;
          field.focus();
          field.select();
          const start = performance.now();
          // eslint-disable-next-line @typescript-eslint/no-deprecated -- the path the WebDriver types on
          document.execCommand('insertText', false, text);
          const until = start + 10_000;
          while (shown(text).length === before && performance.now() < until) {
            await new Promise((resolve) => setTimeout(resolve, 2));
          }
          const mark = shown(text)[before];
          if (round === 1) {
            results.push({
              query: text,
              ms: mark ? mark.startTime - start : Number.POSITIVE_INFINITY,
              hits: document.querySelectorAll('[data-testid="search-results"] [data-hit]').length,
            });
          }
        }
      }
      return results;
    }, queries);
    measured(
      `Search in the reference library (${process.platform}), from typing to hits on screen (${String(SEARCH_DELAY_MS)} ms pause included): ${samples
        .map((sample) => `${sample.query} ${sample.ms.toFixed(0)} ms (${String(sample.hits)})`)
        .join('; ')}`,
    );
    for (const sample of samples) {
      expect(sample.hits).toBeGreaterThan(0);
    }
    expect(Math.max(...samples.map((sample) => sample.ms))).toBeLessThanOrEqual(SEARCH_LIMIT_MS);
  });
});

/** Section 6: "Mesh beim Zoomen und Verschieben ≥ 30 Bilder pro Sekunde". */
const MESH_FRAME_TARGET_MS = 1000 / 30;

describe('Mesh with the reference library (Phase 11 load test, one network since Phase 15)', () => {
  it('draws the whole network and zooms and pans it (target 30 frames per second)', async () => {
    // The first layout of 15,000 nodes and the measurement take longer than
    // the default 30 s for a script.
    await browser.setTimeout({ script: 300_000 });
    const started = await browser.execute(() => performance.now());
    await runFromPalette('mesh.open');
    const surface = $('[data-testid="mesh-surface"]');
    await surface.waitForDisplayed({ timeout: 60_000 });
    await browser.waitUntil(async () => Number(await surface.getAttribute('data-nodes')) > 0, {
      timeout: 120_000,
      timeoutMsg: 'the network was not drawn',
    });
    const drawn = await browser.execute(() => performance.now());
    // The physics settles by itself (ADR 0029); then nothing runs any more.
    await browser.waitUntil(async () => (await surface.getAttribute('data-settled')) === 'true', {
      timeout: 240_000,
      interval: 500,
      timeoutMsg: 'the network did not settle',
    });
    const settledAt = await browser.execute(() => performance.now());
    const graph = (await browser.execute(async () => {
      const internals = (
        window as unknown as { __TAURI_INTERNALS__: { invoke: (c: string, a: unknown) => Promise<unknown> } }
      ).__TAURI_INTERNALS__;
      return internals.invoke('mesh_graph', { request: {} });
    })) as { nodes: unknown[]; edges: unknown[]; hidden: number };
    const result = await browser.execute(async () => {
      const canvas = document.querySelector<HTMLCanvasElement>('[data-testid="mesh-surface"]');
      if (!canvas) {
        throw new Error('no Mesh canvas');
      }
      const frame = () =>
        new Promise<number>((resolve) => {
          requestAnimationFrame(() => {
            resolve(performance.now());
          });
        });
      const box = canvas.getBoundingClientRect();
      const cx = box.left + box.width / 2;
      const cy = box.top + box.height / 2;
      // Rest after a gesture: the full frame (with lines) is drawn then.
      const settle = async () => {
        await new Promise((resolve) => setTimeout(resolve, 400));
        for (let i = 0; i < 10; i += 1) {
          await frame();
        }
      };
      const facts = () => ({
        nodes: Number(canvas.dataset['nodes']),
        lines: Number(canvas.dataset['lines']),
        zoom: Number(canvas.dataset['zoom']),
        full: Number(canvas.dataset['full']),
      });
      /** One wheel step a frame, in and out again (ctrlKey: a touchpad pinch). */
      const wheel = async (delta: number, ctrlKey: boolean) => {
        const deltas: number[] = [];
        let before = await frame();
        for (let step = 0; step < 120; step += 1) {
          canvas.dispatchEvent(
            new WheelEvent('wheel', {
              deltaY: step < 60 ? -delta : delta,
              ctrlKey,
              clientX: cx,
              clientY: cy,
              bubbles: true,
              cancelable: true,
            }),
          );
          const now = await frame();
          deltas.push(now - before);
          before = now;
        }
        return deltas;
      };
      /** Drag the background 12 px a frame, there and back (from a corner, away from the nodes). */
      const pan = async () => {
        const x0 = box.left + 6;
        const y0 = box.top + 6;
        const deltas: number[] = [];
        const event = (type: string, x: number, y: number, buttons: number) =>
          new PointerEvent(type, {
            pointerId: 7,
            pointerType: 'mouse',
            button: 0,
            buttons,
            clientX: x,
            clientY: y,
            bubbles: true,
            cancelable: true,
          });
        canvas.dispatchEvent(event('pointerdown', x0, y0, 1));
        let before = await frame();
        for (let step = 0; step < 120; step += 1) {
          const offset = step < 60 ? step * 12 : (120 - step) * 12;
          canvas.dispatchEvent(event('pointermove', x0 + offset, y0 + offset / 2, 1));
          const now = await frame();
          deltas.push(now - before);
          before = now;
        }
        canvas.dispatchEvent(event('pointerup', x0, y0, 0));
        return deltas;
      };
      await settle();
      // The whole network in view, as it opens.
      const whole = facts();
      const zoom = await wheel(60, false);
      await settle();
      const pinch = await wheel(6, true);
      await settle();
      const panned = await pan();
      await settle();
      // Closer, where labels show (zoom about 1).
      for (let step = 0; step < 40 && facts().zoom < 1; step += 1) {
        canvas.dispatchEvent(
          new WheelEvent('wheel', {
            deltaY: -100,
            clientX: cx,
            clientY: cy,
            bubbles: true,
            cancelable: true,
          }),
        );
        await frame();
      }
      await settle();
      const close = facts();
      const zoomClose = await wheel(30, false);
      await settle();
      const panClose = await pan();
      await settle();
      // The same frames without work, for comparison.
      const idle: number[] = [];
      let before = await frame();
      for (let step = 0; step < 60; step += 1) {
        const now = await frame();
        idle.push(now - before);
        before = now;
      }
      return {
        whole,
        close,
        zoom,
        pinch,
        panned,
        zoomClose,
        panClose,
        idle,
        pageScale: window.visualViewport?.scale ?? 1,
      };
    });
    measured(
      `Mesh of the reference library (${process.platform}): ${String(graph.nodes.length)} nodes and ${String(graph.edges.length)} edges sent, ${String(graph.hidden)} hidden; first drawing ${(drawn - started).toFixed(0)} ms, settled after ${(settledAt - started).toFixed(0)} ms; whole network in view: ${String(result.whole.nodes)} nodes and ${String(result.whole.lines)} lines drawn (full frame ${result.whole.full.toFixed(0)} ms; during a gesture the last full frame, moved), zoom ${format(result.zoom)}, pinch ${format(result.pinch)}, pan ${format(result.panned)}; up close (zoom ${result.close.zoom.toFixed(2)}, ${String(result.close.nodes)} nodes, ${String(result.close.lines)} lines, full frame ${result.close.full.toFixed(0)} ms): zoom ${format(result.zoomClose)}, pan ${format(result.panClose)}; without work ${format(result.idle)}`,
    );
    // The whole network is in view at first.
    expect(result.whole.nodes).toBeGreaterThanOrEqual(10_000);
    expect(graph.hidden).toBe(0);
    // Pinching zoomed the network, never the page.
    expect(result.pageScale).toBe(1);
    const all = [result.zoom, result.pinch, result.panned, result.zoomClose, result.panClose];
    measured(
      `Mesh target 30 frames per second (${MESH_FRAME_TARGET_MS.toFixed(1)} ms, 95 %): ${[
        'zoom',
        'pinch',
        'pan',
        'zoom up close',
        'pan up close',
      ]
        .map(
          (name, i) => `${name} ${percentile(all[i] ?? [], 0.95) <= MESH_FRAME_TARGET_MS ? 'met' : 'missed'}`,
        )
        .join(', ')}`,
    );
  });
});

describe('Memory after the load tests (Phase 14)', () => {
  it('logs the memory of the app with the whole Mesh open', async () => {
    await measureMemory('reference library, after Explorer, gallery, search and Mesh');
  });
});

/** PDFs whose text the interface has still to read. */
async function pendingPdfTexts(): Promise<number> {
  return browser.execute(async () => {
    const internals = (
      window as unknown as { __TAURI_INTERNALS__: { invoke: (c: string, a: unknown) => Promise<unknown> } }
    ).__TAURI_INTERNALS__;
    const answer = (await internals.invoke('media_text_pending', { request: { limit: 1 } })) as {
      total: number;
    };
    return answer.total;
  });
}

describe('Text of PDFs in the background (Phase 18)', () => {
  it('keeps the typing latency within the target while PDFs are read', async () => {
    const before = await pendingPdfTexts();
    expect(before).toBeGreaterThan(0);
    const id = await newDocument();
    await appendText('Ein erster Satz, an dessen Ende sie weiterschreibt.');
    await browser.setTimeout({ script: 180_000 });
    const latencies = await measureTyping(id, TYPED_WHILE_READING);
    const after = await pendingPdfTexts();
    console.log(
      `Typing while PDFs are read (${process.platform}, reference library), ${String(latencies.length)} keys (target 95 % <= ${String(TYPING_TARGET_MS)} ms): ${format(latencies)}; ${String(before - after)} PDFs read in the pauses`,
    );
    // The queue waits while the user types; it reads on in the pauses.
    expect(after).toBeLessThanOrEqual(before);
    expect(percentile(latencies, 0.95)).toBeLessThan(TYPING_LIMIT_MS);
  });

  it('logs how many PDFs the interface has read since the start', async () => {
    const { pending, seconds } = await browser.execute(async () => {
      const internals = (
        window as unknown as { __TAURI_INTERNALS__: { invoke: (c: string, a: unknown) => Promise<unknown> } }
      ).__TAURI_INTERNALS__;
      const answer = (await internals.invoke('media_text_pending', { request: { limit: 1 } })) as {
        total: number;
      };
      return { pending: answer.total, seconds: performance.now() / 1000 };
    });
    const pdfs = await browser.execute(async () => {
      const internals = (
        window as unknown as { __TAURI_INTERNALS__: { invoke: (c: string, a: unknown) => Promise<unknown> } }
      ).__TAURI_INTERNALS__;
      // The list answers field by field (Phase 22).
      const media = (await internals.invoke('media_list', { request: {} })) as { kind: string[] };
      return media.kind.filter((kind) => kind === 'pdf').length;
    });
    console.log(
      `Text of PDFs (${process.platform}, reference library): ${String(pdfs - pending)} of ${String(pdfs)} PDFs read ${seconds.toFixed(0)} s after the page loaded, during the load tests`,
    );
    expect(pending).toBeLessThan(pdfs);
  });
});

/** A few sentences typed into a rich-text document of the reference library. */
const TYPED_IN_RICH_TEXT = ' Am Rand stand eine Notiz zur Quelle, die sie noch prüfen wollte.';

describe('Rich text of the reference library (Phase 19)', () => {
  it('opens a large .pwrite document from the search and types in it', async () => {
    // The list answers field by field (Phase 22).
    const columns = (await browser.execute(async () => {
      const internals = (
        window as unknown as { __TAURI_INTERNALS__: { invoke: (c: string, a: unknown) => Promise<unknown> } }
      ).__TAURI_INTERNALS__;
      return internals.invoke('documents_list', { request: {} });
    })) as { id: string[]; title: string[]; format: string[]; sizeBytes: number[] };
    const candidates = columns.id.map((id, index) => ({
      id,
      title: columns.title[index] ?? '',
      format: columns.format[index] ?? '',
      sizeBytes: columns.sizeBytes[index] ?? 0,
    }));
    const richText = candidates.filter((document) => document.format === 'pwrite');
    // ADR 0039: a fifth of the documents is rich text.
    expect(richText.length).toBeGreaterThan(candidates.length / 10);
    // A numbered title (unique) finds the document as the first hit.
    const target = richText
      .filter((document) => /^\S+ \d+$/.test(document.title))
      .sort((a, b) => b.sizeBytes - a.sizeBytes)[0];
    if (!target) {
      throw new Error('no rich-text document with a numbered title');
    }

    await browser.keys(['Control', 'Shift', 'f']);
    const field = $('[data-testid="search-field"]');
    await field.waitForDisplayed();
    await field.setValue(target.title);
    const hit = $(`[data-testid="search-results"] [data-hit="${target.id}"]`);
    await hit.waitForDisplayed({ timeout: 10_000 });
    const opening = await browser.execute(() => performance.now());
    await hit.click();
    const editor = $(`#pw-panel-${target.id} [data-testid="editor"]`);
    await editor.waitForDisplayed({ timeout: 20_000 });
    await browser.waitUntil(
      async () =>
        browser.execute(
          (id: string) =>
            (document.querySelector(`#pw-panel-${id} [data-testid="editor"]`)?.childElementCount ?? 0) > 3,
          target.id,
        ),
      { timeout: 20_000, timeoutMsg: 'the rich text did not appear' },
    );
    const shown = await browser.execute(
      (id: string, started: number) => {
        const surface = document.querySelector(`#pw-panel-${id} [data-testid="editor"]`);
        return {
          ms: performance.now() - started,
          heading: surface?.querySelector('h1')?.textContent ?? '',
          blocks: surface?.childElementCount ?? 0,
          editable: surface?.getAttribute('contenteditable') === 'true',
        };
      },
      target.id,
      opening,
    );
    // Content the editor refuses would open as one empty paragraph.
    expect(shown.heading).toBe(target.title);
    expect(shown.editable).toBe(true);

    await browser.setTimeout({ script: 180_000 });
    const latencies = await measureTyping(target.id, TYPED_IN_RICH_TEXT);
    console.log(
      `Rich text of the reference library (${process.platform}): ${String(richText.length)} of ${String(candidates.length)} documents; "${target.title}" (${String(Math.round(target.sizeBytes / 1024))} KB, ${String(shown.blocks)} blocks) shown ${shown.ms.toFixed(0)} ms after the click; typing ${String(latencies.length)} keys (target 95 % <= ${String(TYPING_TARGET_MS)} ms): ${format(latencies)}`,
    );
    expect(percentile(latencies, 0.95)).toBeLessThan(TYPING_LIMIT_MS);
  });
});
