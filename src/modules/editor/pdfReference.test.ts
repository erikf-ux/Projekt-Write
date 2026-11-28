/**
 * PDF references and image sizes (ADR 0031): the page selection, the
 * Markdown and `.pwrite` forms (also of older files), the card in the
 * writing surface, inserting and editing, the print copy, and resizing
 * library images.
 */
import type { JSONContent } from '@tiptap/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { pwriteContent } from './formats';
import { parseMarkdown, serializeMarkdown } from './markdown/adapter';
import { pagesAttributes, pagesChoice, selectedPdfReference } from './PdfReferenceDialog';
import { clampPercent, resizedPercent, setImageWidth, steppedPercent } from './schema/image';
import {
  normalizePageSelection,
  normalizeWidth,
  parsePageSelection,
  selectedPages,
  MAX_SHOWN_PAGES,
} from './schema/pageSelection';
import {
  parseReferenceDestination,
  pdfReferencesFromLinks,
  referenceDestination,
} from './schema/pdfReference';
import { setPdfReferenceHost, type PdfReferenceHost } from './schema/pdfReferenceView';
import { closeAllSessions, openSession, type SessionOptions } from './session';
import { preparePrintCopy } from '@/modules/media/pdfPages';

// No PDF.js in jsdom: every page fails to load, the print copy still gets its links.
vi.mock('@/modules/media/pdf', () => ({ loadPdf: () => Promise.reject(new Error('no PDF.js here')) }));

const PDF = '7a1e2b3c-4d5e-4f60-8172-93a4b5c6d7e8';
const IMAGE = '0b6d3c9e-2f41-4a7e-9c55-1d2e3f405162';
const REF = `pwmedia://${PDF}`;

function session(format: 'md' | 'pwrite', text: string, extra: Partial<SessionOptions> = {}) {
  const created = openSession({
    id: `doc-${format}-${String(Math.random())}`,
    format,
    text,
    label: 'Schreibfläche: Test',
    editable: true,
    onChange: () => undefined,
    onBlur: () => undefined,
    ...extra,
  });
  document.body.append(created.root);
  return created;
}

function host(extra: Partial<PdfReferenceHost> = {}): PdfReferenceHost {
  return {
    medium: (id) =>
      id === PDF ? { kind: 'pdf', title: 'Studie', originalName: 'Studie.pdf', pageCount: 12 } : null,
    subscribe: () => () => undefined,
    open: vi.fn(),
    pages: null,
    ...extra,
  };
}

/** The inline content of the first block. */
function inline(content: JSONContent): JSONContent[] {
  return content.content?.[0]?.content ?? [];
}

afterEach(() => {
  closeAllSessions();
  setPdfReferenceHost(null);
});

describe('page selections', () => {
  it('reads all pages, numbers and ranges, and refuses anything else', () => {
    expect(parsePageSelection('all')).toBe('all');
    expect(parsePageSelection(' Alle ')).toBe('all');
    expect(parsePageSelection('1-3, 5')).toEqual([
      [1, 3],
      [5, 5],
    ]);
    expect(parsePageSelection('2–4')).toEqual([[2, 4]]);
    for (const bad of ['', '0', '3-1', '1,,2', 'eins', '1-', '-2', '1;2', '100001']) {
      expect(parsePageSelection(bad), bad).toBeNull();
    }
    expect(normalizePageSelection(' 1 - 3 ,5,7-7')).toBe('1-3,5,7');
    expect(normalizePageSelection('alle')).toBe('all');
    expect(normalizePageSelection('x')).toBeNull();
  });

  it('expands a selection in its order, each page once, within the PDF', () => {
    expect(selectedPages('all', 4)).toEqual([1, 2, 3, 4]);
    expect(selectedPages('3,1-2,2,9', 4)).toEqual([3, 1, 2]);
    expect(selectedPages('5-8', 4)).toEqual([]);
    expect(selectedPages(null, 4)).toEqual([]);
    expect(selectedPages('all', 10_000)).toHaveLength(MAX_SHOWN_PAGES);
  });

  it('keeps widths as whole shares of the line, the whole line as none', () => {
    expect(normalizeWidth('50')).toBe('50%');
    expect(normalizeWidth('33%')).toBe('33%');
    expect(normalizeWidth('100%')).toBeNull();
    expect(normalizeWidth('5%')).toBeNull();
    expect(normalizeWidth('50.5%')).toBeNull();
    expect(normalizeWidth(null)).toBeNull();
  });

  it('turns the fields of the dialogs into attributes and back', () => {
    expect(pagesAttributes({ show: 'none', selection: '1', width: '50%' })).toEqual({
      pages: null,
      width: null,
    });
    expect(pagesAttributes({ show: 'all', selection: '', width: '' })).toEqual({ pages: 'all', width: null });
    expect(pagesAttributes({ show: 'selection', selection: '1-3, 5', width: '50%' })).toEqual({
      pages: '1-3,5',
      width: '50%',
    });
    expect(pagesAttributes({ show: 'selection', selection: 'drei', width: '' })).toBeNull();
    expect(pagesChoice('1-3,5', '50%')).toEqual({ show: 'selection', selection: '1-3, 5', width: '50%' });
    expect(pagesChoice(null, null).show).toBe('none');
  });
});

describe('PDF references in Markdown and .pwrite', () => {
  it('puts the options into the fragment of the link and reads them back strictly', () => {
    const attributes = { href: `${REF}#page=2`, text: 'S', pages: '1-3,5', width: '50%' };
    expect(referenceDestination(attributes)).toBe(`${REF}#page=2&pages=1-3,5&width=50`);
    expect(referenceDestination({ ...attributes, href: REF, width: null })).toBe(`${REF}#pages=1-3,5`);
    expect(referenceDestination({ ...attributes, pages: null })).toBe(`${REF}#page=2`);
    expect(parseReferenceDestination(`${REF}#page=2&pages=1-3,5&width=50`)).toEqual({
      href: `${REF}#page=2`,
      pages: '1-3,5',
      width: '50%',
    });
    expect(parseReferenceDestination(`${REF}#pages=all&page=4`)).toEqual({
      href: `${REF}#page=4`,
      pages: 'all',
      width: null,
    });
    expect(parseReferenceDestination(REF)).toEqual({ href: REF, pages: null, width: null });
    for (const bad of [
      `${REF}#page=0`,
      `${REF}#page=02`,
      `${REF}#zoom=2`,
      `${REF}#page=2&page=3`,
      `${REF}#pages=1 - 3`,
      `${REF}#width=50`,
      `${REF}#pages=all&width=5`,
      'pwmedia://kein-medium',
      'https://example.org/a.pdf',
    ]) {
      expect(parseReferenceDestination(bad), bad).toBeNull();
    }
  });

  it('reads a link to a medium with plain text as a reference and writes it back the same', () => {
    const markdown = `Siehe [Studie (Seite 2)](${REF}#page=2) und [Alle](${REF}#pages=all&width=50).\n`;
    const { body } = parseMarkdown(markdown);
    const [, first, , second] = inline(body);
    expect(first).toEqual({
      type: 'pdfReference',
      attrs: { href: `${REF}#page=2`, text: 'Studie (Seite 2)', pages: null, width: null },
    });
    expect(second?.attrs).toEqual({ href: REF, text: 'Alle', pages: 'all', width: '50%' });
    expect(serializeMarkdown({ frontMatter: '', body })).toBe(markdown);
  });

  it('keeps links with formatting inside, a title or another address as links', () => {
    for (const markdown of [
      `[Bericht *neu*](${REF})\n`,
      `[mit Titel](${REF} "Titel")\n`,
      `[Web](https://example.org)\n`,
    ]) {
      const { body } = parseMarkdown(markdown);
      expect(JSON.stringify(body), markdown).not.toContain('pdfReference');
      expect(serializeMarkdown({ frontMatter: '', body })).toBe(markdown);
    }
    // Formatting around the link is formatting of its text, too.
    expect(JSON.stringify(parseMarkdown(`**[fett](${REF})**\n`).body)).not.toContain('pdfReference');
  });

  it('escapes the text of a reference as link text', () => {
    const markdown = `[Teil \\*1\\* &#91;a&#93;](${REF})\n`;
    const { body } = parseMarkdown(markdown);
    expect(inline(body)[0]?.attrs?.['text']).toBe('Teil *1* [a]');
    expect(serializeMarkdown({ frontMatter: '', body })).toBe(markdown);
  });

  it('turns the links to media of older .pwrite files into references, joining split text', () => {
    const link = {
      type: 'link',
      attrs: { href: `${REF}#page=3`, target: null, rel: 'noopener', class: null },
    };
    const other = { type: 'link', attrs: { href: `${REF}#page=4` } };
    const old: JSONContent = {
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [
            { type: 'text', text: 'Siehe ' },
            { type: 'text', text: 'Stu', marks: [link] },
            { type: 'text', text: 'die', marks: [link] },
            { type: 'text', text: ' und ' },
            { type: 'text', text: 'halb ', marks: [other] },
            { type: 'text', text: 'fett', marks: [{ type: 'bold' }, other] },
          ],
        },
      ],
    };
    const migrated = pdfReferencesFromLinks(old);
    expect(inline(migrated)).toEqual([
      { type: 'text', text: 'Siehe ' },
      { type: 'pdfReference', attrs: { href: `${REF}#page=3`, text: 'Studie', pages: null, width: null } },
      { type: 'text', text: ' und ' },
      // A link with formatting in part of its text stays a link.
      { type: 'text', text: 'halb ', marks: [other] },
      { type: 'text', text: 'fett', marks: [{ type: 'bold' }, other] },
    ]);
    // Opening a file of version 2 does the same; nothing else changes.
    expect(pwriteContent(JSON.stringify(old))).toEqual(migrated);
    const plain: JSONContent = { type: 'doc', content: [{ type: 'paragraph' }] };
    expect(pdfReferencesFromLinks(plain)).toBe(plain);
  });

  it('round-trips a reference with shown pages through .pwrite', () => {
    const content: JSONContent = {
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [
            { type: 'pdfReference', attrs: { href: `${REF}#page=2`, text: 'S', pages: '2-4', width: '75%' } },
          ],
        },
      ],
    };
    const editor = session('pwrite', JSON.stringify(content));
    expect(JSON.parse(editor.text())).toEqual(content);
    expect(editor.losses()).toEqual([]);
  });
});

describe('PDF references in the writing surface', () => {
  it('shows a card with text, file name and page that opens on a click', () => {
    const open = vi.fn();
    setPdfReferenceHost(host({ open }));
    const markdown = session('md', `Siehe [Studie (Seite 2)](${REF}#page=2).\n`);
    const card = markdown.root.querySelector<HTMLElement>(`[data-pw-pdf-ref="${PDF}"]`);
    expect(card?.querySelector('.pw-pdf-text')?.textContent).toBe('Studie (Seite 2)');
    expect(card?.querySelector('.pw-pdf-meta')?.textContent).toMatch(
      /Studie\.pdf · (Seite|Page) 2 (von|of) 12/,
    );
    const chip = card?.querySelector<HTMLAnchorElement>('a.pw-pdf-chip');
    expect(chip?.getAttribute('href')).toBe(`${REF}#page=2`);
    const click = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 });
    chip?.dispatchEvent(click);
    // Opened in the app; the webview does not follow the link.
    expect(open).toHaveBeenCalledWith(`${REF}#page=2`);
    expect(click.defaultPrevented).toBe(true);
    expect(markdown.text()).toBe(`Siehe [Studie (Seite 2)](${REF}#page=2).\n`);
  });

  it('opens the selected reference with Enter instead of replacing it', () => {
    const open = vi.fn();
    setPdfReferenceHost(host({ open }));
    const markdown = session('md', `Vor [Studie](${REF}) nach\n`);
    markdown.editor.commands.setNodeSelection(5);
    expect(selectedPdfReference(markdown.id)).toBe(5);
    markdown.editor.view.dom.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
    );
    expect(open).toHaveBeenCalledWith(REF);
    expect(markdown.text()).toBe(`Vor [Studie](${REF}) nach\n`);
    // Next to the cursor it counts as selected too (as images do).
    markdown.editor.commands.setTextSelection(6);
    expect(selectedPdfReference(markdown.id)).toBe(5);
    markdown.editor.commands.setTextSelection(2);
    expect(selectedPdfReference(markdown.id)).toBeNull();
  });

  it('names a medium that is gone', () => {
    setPdfReferenceHost(host({ medium: () => null }));
    const markdown = session('md', `[Weg](${REF})\n`);
    const card = markdown.root.querySelector('[data-pw-pdf-ref]');
    expect(card?.hasAttribute('data-missing')).toBe(true);
    expect(card?.querySelector('.pw-pdf-meta')?.textContent).toMatch(/Medium fehlt|Medium missing/);
  });

  it('shows a sheet with label for every chosen page, drawn only through the host', () => {
    const pageCount = vi.fn(() => Promise.resolve(12));
    setPdfReferenceHost(host({ pages: { pageCount, paint: vi.fn(() => Promise.resolve(1.4)) } }));
    const markdown = session('md', `[Studie](${REF}#pages=1-2,5&width=50)\n`);
    const card = markdown.root.querySelector<HTMLElement>('[data-pw-pdf-ref]');
    expect(card?.hasAttribute('data-shows-pages')).toBe(true);
    const pages = [...(card?.querySelectorAll<HTMLElement>('.pw-pdf-page') ?? [])];
    expect(pages.map((page) => page.getAttribute('data-page'))).toEqual(['1', '2', '5']);
    expect(pages[0]?.style.width).toBe('50%');
    expect(pages[2]?.querySelector('.pw-pdf-page-label')?.textContent).toMatch(
      /Studie\.pdf – (Seite|page) 5 (von|of) 12/,
    );
    // The page count came from the library; no PDF was loaded for it.
    expect(pageCount).not.toHaveBeenCalled();
  });

  it('opens the PDF on a page that is clicked', () => {
    const open = vi.fn();
    setPdfReferenceHost(host({ open }));
    const markdown = session('md', `[Studie](${REF}#pages=3-4)\n`);
    const page = markdown.root.querySelector('.pw-pdf-page[data-page="4"] .pw-pdf-sheet');
    page?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 }));
    expect(open).toHaveBeenCalledWith(`${REF}#page=4`);
  });

  it('inserts references as cards, with shown pages, and over selected text', () => {
    const markdown = session('md', 'Siehe die Studie.\n');
    markdown.editor.commands.setTextSelection({ from: 11, to: 17 });
    markdown.insertMedia([{ kind: 'link', id: PDF, text: 'unused', page: 2, pages: '1-3', width: '50%' }]);
    expect(markdown.text()).toBe(`Siehe die [Studie](${REF}#page=2&pages=1-3&width=50).\n`);
    // Undo restores the text in one step.
    markdown.editor.commands.undo();
    expect(markdown.text()).toBe('Siehe die Studie.\n');
  });

  it('changes a reference with one step of the undo history', () => {
    const markdown = session('md', `[Studie](${REF})\n`);
    markdown.editor
      .chain()
      .setNodeSelection(1)
      .updateAttributes('pdfReference', { pages: 'all', width: '33%', href: `${REF}#page=4` })
      .run();
    expect(markdown.text()).toBe(`[Studie](${REF}#page=4&pages=all&width=33)\n`);
    expect(markdown.losses()).toEqual([]);
    markdown.editor.commands.undo();
    expect(markdown.text()).toBe(`[Studie](${REF})\n`);
  });

  it('makes references links to their printed pages, and gives no address without pages', async () => {
    setPdfReferenceHost(host());
    const markdown = session('md', `[Eins](${REF}#page=3&pages=2-3) und [Zwei](${REF})\n`);
    const copy = markdown.editor.view.dom.cloneNode(true) as HTMLElement;
    await preparePrintCopy(copy);
    const [withPages, without] = [...copy.querySelectorAll<HTMLAnchorElement>('a.pw-pdf-chip')];
    expect(withPages?.getAttribute('href')).toBe('#pw-print-pdf-1-3');
    expect(copy.querySelector('#pw-print-pdf-1-3')?.getAttribute('data-page')).toBe('3');
    expect(copy.querySelector('#pw-print-pdf-1-2')).not.toBeNull();
    // A label, but no address that would lead nowhere or name a path.
    expect(without?.hasAttribute('href')).toBe(false);
    expect(without?.textContent).toContain('Zwei');
    expect(copy.querySelectorAll('.pw-pdf-page canvas')).toHaveLength(2);
  });
});

describe('resizing images', () => {
  it('computes the share of the line from a corner drag, keeping the aspect ratio', () => {
    const start = { width: 200, height: 100 };
    expect(resizedPercent(start, 'se', 100, 0, 600)).toBe(50);
    expect(resizedPercent(start, 'sw', 100, 0, 600)).toBe(17);
    expect(resizedPercent(start, 'nw', -100, 0, 600)).toBe(50);
    // Downwards on a lower corner: twice the movement in width (2:1 picture).
    expect(resizedPercent(start, 'se', 0, 50, 600)).toBe(50);
    expect(resizedPercent(start, 'se', 2000, 0, 600)).toBe(100);
    expect(resizedPercent(start, 'se', -2000, 0, 600)).toBe(5);
    expect(clampPercent(42.4)).toBe(42);
  });

  it('steps by 5 % from any width', () => {
    expect(steppedPercent(50, 1)).toBe(55);
    expect(steppedPercent(50, -1)).toBe(45);
    expect(steppedPercent(42, 1)).toBe(45);
    expect(steppedPercent(42, -1)).toBe(40);
    expect(steppedPercent(100, 1)).toBe(100);
    expect(steppedPercent(5, -1)).toBe(5);
  });

  it('stores a new width as a share of the line, in one undo step, also over a size in pixels', () => {
    const text = `Vor <img src="pwmedia://${IMAGE}" alt="Hafen" width="320"> nach\n`;
    const markdown = session('md', text);
    expect(setImageWidth(markdown.editor.view, 5, 42)).toBe(true);
    expect(markdown.text()).toBe(`Vor <img src="pwmedia://${IMAGE}" alt="Hafen" width="42%"> nach\n`);
    expect(markdown.root.querySelector<HTMLElement>('[data-pw-media-image]')?.style.width).toBe('42%');
    markdown.editor.commands.undo();
    expect(markdown.text()).toBe(text);
  });

  it('resizes with Alt+Shift+arrow keys and a corner drag', () => {
    const markdown = session('md', `Vor ![Hafen](pwmedia://${IMAGE}) nach\n`);
    markdown.editor.commands.setNodeSelection(5);
    const key = (name: string) =>
      markdown.editor.view.dom.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: name,
          altKey: true,
          shiftKey: true,
          bubbles: true,
          cancelable: true,
        }),
      );
    // jsdom has no layout: without a width the image counts as the whole line.
    key('ArrowLeft');
    expect(markdown.text()).toBe(`Vor <img src="pwmedia://${IMAGE}" alt="Hafen" width="95%"> nach\n`);
    key('ArrowLeft');
    expect(markdown.text()).toContain('width="90%"');

    const figure = markdown.root.querySelector<HTMLElement>('[data-pw-media-image]');
    const handle = figure?.querySelector<HTMLElement>('.pw-resize-handle[data-corner="se"]');
    expect(figure?.querySelectorAll('.pw-resize-handle')).toHaveLength(4);
    vi.spyOn(figure as HTMLElement, 'getBoundingClientRect').mockReturnValue({
      width: 300,
      height: 150,
    } as DOMRect);
    vi.spyOn(figure?.parentElement as HTMLElement, 'clientWidth', 'get').mockReturnValue(600);
    const pointer = (type: string, clientX: number) =>
      new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX, clientY: 0 });
    handle?.dispatchEvent(pointer('pointerdown', 100));
    window.dispatchEvent(pointer('pointermove', 160));
    // Live: the box follows, the document waits for the end.
    expect(figure?.style.width).toBe('60%');
    expect(markdown.text()).toContain('width="90%"');
    window.dispatchEvent(pointer('pointerup', 160));
    expect(markdown.text()).toContain('width="60%"');
    markdown.editor.commands.undo();
    expect(markdown.text()).toContain('width="90%"');

    // Escape puts the old size back.
    handle?.dispatchEvent(pointer('pointerdown', 100));
    window.dispatchEvent(pointer('pointermove', 400));
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    expect(markdown.text()).toContain('width="90%"');
    expect(figure?.style.width).toBe('90%');
  });

  it('offers no resizing in read-only text', () => {
    const markdown = session('md', `![Hafen](pwmedia://${IMAGE})\n`, { editable: false });
    const handle = markdown.root.querySelector<HTMLElement>('.pw-resize-handle');
    handle?.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, cancelable: true, button: 0 }));
    window.dispatchEvent(new MouseEvent('pointerup', { bubbles: true }));
    expect(markdown.text()).toBe(`![Hafen](pwmedia://${IMAGE})\n`);
  });
});
