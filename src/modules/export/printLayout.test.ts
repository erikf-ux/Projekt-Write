import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PrintTemplate } from '@/types/generated/PrintTemplate';
import { layOutSheets, mergeSpans, paginate, PX_PER_MM, SHEET_SLACK_MM, type Span } from './printLayout';
import { DEFAULT_PRINT_SETTINGS, type PrintValues } from './printTemplate';

const line = (top: number, bottom: number, keep = false): Span => ({ top, bottom, keep });

describe('cutting into pages', () => {
  it('joins overlapping spans', () => {
    expect(mergeSpans([line(30, 50), line(0, 20), line(10, 25), line(50, 60, true)])).toEqual([
      line(0, 25),
      line(30, 50),
      line(50, 60, true),
    ]);
  });

  it('cuts between lines, never through one', () => {
    const lines = Array.from({ length: 30 }, (_, n) => line(n * 20, n * 20 + 18));
    const pages = paginate(lines, 600, 250);
    // 250 px hold 12 full lines (0–238); the 13th starts at 240.
    expect(pages[0]).toEqual({ start: 0, end: 240 });
    expect(pages[1]).toEqual({ start: 240, end: 480 });
    expect(pages.at(-1)?.end).toBe(600);
    for (const page of pages) {
      expect(page.end - page.start).toBeLessThanOrEqual(250);
      for (const span of lines) {
        expect(span.top < page.end && span.bottom > page.end).toBe(false);
      }
    }
  });

  it('takes a heading to the next page with the text after it', () => {
    const spans = [line(0, 90), line(100, 140), line(150, 170, true), line(175, 195, true), line(200, 260)];
    expect(paginate(spans, 260, 230)).toEqual([
      { start: 0, end: 150 },
      { start: 150, end: 260 },
    ]);
  });

  it('cuts through an element only when it alone is taller than a page', () => {
    expect(paginate([line(0, 20), line(30, 700)], 700, 300)).toEqual([
      { start: 0, end: 30 },
      { start: 30, end: 330 },
      { start: 330, end: 630 },
      { start: 630, end: 700 },
    ]);
  });

  it('cuts in empty space at the page height', () => {
    expect(paginate([line(0, 100), line(500, 600)], 600, 300)).toEqual([
      { start: 0, end: 300 },
      { start: 300, end: 600 },
    ]);
  });

  it('gives an empty copy one page', () => {
    expect(paginate([], 0, 300)).toEqual([{ start: 0, end: 0 }]);
  });
});

describe('sheets', () => {
  const values: PrintValues = {
    title: 'Hafenchronik',
    date: '24.11.2026',
    time: '10:15',
    library: 'Schreibtisch',
    subnet: '',
    author: 'Anna',
  };
  const template: PrintTemplate = {
    ...structuredClone(DEFAULT_PRINT_SETTINGS.templates[0] as PrintTemplate),
    header: { left: '{Titel}', center: '', right: '{Autor}', line: true },
    footer: { left: '', center: 'Seite {Seite} von {Seiten}', right: '', line: false },
  };
  const bodyHeight = (297 - SHEET_SLACK_MM - 40) * PX_PER_MM;

  beforeEach(() => {
    // jsdom lays nothing out: positions come from data-y and data-h.
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      const y = Number(this.getAttribute('data-y') ?? 0);
      const h = Number(this.getAttribute('data-h') ?? 0);
      return { top: y, bottom: y + h, left: 0, right: 600, width: 600, height: h, x: 0, y } as DOMRect;
    });
    // Each text has lines of 20 px from the top of its element.
    Range.prototype.getClientRects = function (this: Range) {
      const element = this.startContainer.parentElement;
      const y = Number(element?.getAttribute('data-y') ?? 0);
      const h = Number(element?.getAttribute('data-h') ?? 0);
      return Array.from({ length: Math.ceil(h / 20) }, (_, n) => ({
        top: y + n * 20,
        bottom: y + n * 20 + 18,
      })) as unknown as DOMRectList;
    };
  });

  afterEach(() => {
    vi.restoreAllMocks();
    document.body.innerHTML = '';
  });

  it('puts header, footer and the right part of the copy on each sheet', async () => {
    const root = document.createElement('div');
    const flow = document.createElement('div');
    const total = 40 + 3 * 410;
    flow.setAttribute('data-h', String(total));
    const title = document.createElement('p');
    title.className = 'pw-print-title';
    title.textContent = 'Hafenchronik';
    title.setAttribute('data-h', '30');
    const surface = document.createElement('div');
    surface.className = 'pw-surface pw-rich';
    for (let n = 0; n < 3; n += 1) {
      const paragraph = document.createElement('p');
      paragraph.textContent = `Absatz ${String(n + 1)}`;
      paragraph.setAttribute('data-y', String(40 + n * 410));
      paragraph.setAttribute('data-h', '400');
      surface.append(paragraph);
    }
    flow.append(title, surface);
    root.append(flow);
    document.body.append(root);

    const pages = await layOutSheets(root, flow, surface, template, values);
    const sheets = [...root.querySelectorAll<HTMLElement>('.pw-print-sheet')];
    expect(pages).toBe(2);
    expect(sheets).toHaveLength(2);
    expect(root.querySelector('.pw-print-flow, :scope > div:not(.pw-print-sheet)')).toBeNull();
    expect(root.getAttribute('data-layout')).toBe('sheets');
    // The cut lies on a line of the third paragraph.
    const cut = Number.parseFloat(
      sheets[0]?.querySelector<HTMLElement>('.pw-print-body')?.style.height ?? '',
    );
    expect(cut).toBeLessThanOrEqual(bodyHeight);
    expect((cut - 860) % 20).toBe(0);
    expect(sheets[0]?.textContent).toContain('Absatz 1');
    expect(sheets[0]?.textContent).toContain('Absatz 3');
    expect(sheets[1]?.textContent).not.toContain('Absatz 1');
    expect(sheets[1]?.textContent).toContain('Absatz 3');
    // Placed in the copy's own element where measured, shifted by the cut.
    const third = [...(sheets[1]?.querySelectorAll<HTMLElement>('.pw-surface > p') ?? [])].find((p) =>
      p.textContent.includes('Absatz 3'),
    );
    expect(Number.parseFloat(third?.style.top ?? '')).toBe(860 - cut);
    for (const [index, sheet] of sheets.entries()) {
      expect(sheet.style.width).toBe('210mm');
      expect(sheet.style.height).toBe(`${String(297 - SHEET_SLACK_MM)}mm`);
      expect(sheet.querySelector('[data-testid="print-header"]')?.textContent).toBe('HafenchronikAnna');
      expect(sheet.querySelector('[data-testid="print-footer"]')?.textContent).toBe(
        `Seite ${String(index + 1)} von 2`,
      );
    }
    expect(
      sheets[0]?.querySelector<HTMLElement>('[data-testid="print-header"]')?.style.borderBottom,
    ).toContain('solid');
  });

  it('leaves the first sheet without header and footer when asked', async () => {
    const root = document.createElement('div');
    const flow = document.createElement('div');
    const surface = document.createElement('div');
    const paragraph = document.createElement('p');
    paragraph.textContent = 'Kurz';
    paragraph.setAttribute('data-h', '20');
    surface.append(paragraph);
    flow.append(surface);
    root.append(flow);
    document.body.append(root);
    expect(await layOutSheets(root, flow, surface, { ...template, firstPage: false }, values)).toBe(1);
    expect(root.querySelector('[data-testid="print-header"]')).toBeNull();
    expect(root.querySelector('[data-testid="print-footer"]')).toBeNull();
    expect(root.textContent).toContain('Kurz');
  });
});
