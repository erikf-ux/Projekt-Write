/**
 * The card of a PDF reference in the writing surface (ADR 0031), and the
 * pages it shows in the document.
 *
 * * Card: icon, text, file name and page count (or the page it opens on).
 *   A click or Enter (on the selected card) opens the medium in its tab,
 *   on the page of the reference; a right click selects it for the context
 *   menu. The webview never follows the link itself.
 * * Pages: one sheet per page with its label; the sheets keep their size
 *   from the start, and only sheets near the visible part are drawn (lazy,
 *   virtualised). Drawing goes through the host (`src/modules/media/
 *   pdfPages.ts`: PDF.js, a cache and one page at a time), never in the
 *   path of a key press.
 *
 * The editor module sets the host (`setPdfReferenceHost`); without it the
 * card shows its text only (tests, the bare schema).
 */
import type { NodeViewRendererProps } from '@tiptap/core';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import { NodeSelection } from '@tiptap/pm/state';
import type { NodeView } from '@tiptap/pm/view';
import { translate, useLocale, type MessageKey } from '@/i18n';
import { parseMediaReference } from '@/modules/media/mediaUrl';
import { stringAttribute } from './attributes';
import { selectedPages } from './pageSelection';

/** What the card shows of a medium of the library. */
export interface ReferencedMedium {
  kind: 'image' | 'pdf' | 'attachment';
  title: string;
  originalName: string;
  pageCount: number | null;
}

/** Draws PDF pages (PDF.js, cached); see `src/modules/media/pdfPages.ts`. */
export interface PdfPageSource {
  /** The number of pages of a PDF. */
  pageCount: (id: string) => Promise<number>;
  /**
   * Draws a page into `canvas`, `cssWidth` CSS pixels wide; resolves with
   * the ratio height / width of the page. Rejects if `signal` aborts first.
   */
  paint: (
    id: string,
    page: number,
    canvas: HTMLCanvasElement,
    cssWidth: number,
    signal: AbortSignal,
  ) => Promise<number>;
}

export interface PdfReferenceHost {
  medium: (id: string) => ReferencedMedium | null;
  /** Calls `listener` when media change (titles, page counts); returns the unsubscribe. */
  subscribe: (listener: () => void) => () => void;
  /** Opens a reference (`pwmedia://<id>#page=<n>`) as a link would. */
  open: (href: string) => void;
  pages: PdfPageSource | null;
}

const NO_HOST: PdfReferenceHost = {
  medium: () => null,
  subscribe: () => () => undefined,
  open: () => undefined,
  pages: null,
};

let host: PdfReferenceHost = NO_HOST;

export function setPdfReferenceHost(next: PdfReferenceHost | null): void {
  host = next ?? NO_HOST;
}

/** Opens what a reference points to (Enter, click). */
export function openPdfReference(reference: { href: string }): void {
  host.open(reference.href);
}

/** Height / width of a sheet before its page is known: A4. */
const DEFAULT_RATIO = Math.SQRT2;

function t(key: MessageKey, params?: Record<string, string | number>): string {
  return translate(useLocale.getState().locale, key, params);
}

const SVG = 'http://www.w3.org/2000/svg';

/** Lucide's `file-text` and `paperclip` (ISC), drawn without React. */
function icon(kind: 'pdf' | 'attachment'): SVGSVGElement {
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('class', 'pw-pdf-icon');
  const paths =
    kind === 'pdf'
      ? [
          'M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z',
          'M14 2v4a2 2 0 0 0 2 2h4',
          'M16 13H8',
          'M16 17H8',
          'M10 9H8',
        ]
      : [
          'm21.44 11.05-9.19 9.19a6 6 0 0 1-8.49-8.49l8.57-8.57A4 4 0 1 1 18 8.84l-8.59 8.57a2 2 0 0 1-2.83-2.83l8.49-8.48',
        ];
  for (const d of paths) {
    const path = document.createElementNS(SVG, 'path');
    path.setAttribute('d', d);
    svg.append(path);
  }
  return svg;
}

interface Shown {
  href: string;
  text: string;
  pages: string | null;
  width: string | null;
}

function shownOf(node: ProseMirrorNode): Shown {
  const json = { type: node.type.name, attrs: node.attrs };
  return {
    href: stringAttribute(json, 'href') ?? '',
    text: stringAttribute(json, 'text') ?? '',
    pages: stringAttribute(json, 'pages'),
    width: stringAttribute(json, 'width'),
  };
}

/** The nearest ancestor that scrolls, the root of the page observer. */
function scrollParent(element: HTMLElement): HTMLElement | null {
  for (let parent = element.parentElement; parent; parent = parent.parentElement) {
    const { overflowY } = getComputedStyle(parent);
    if (overflowY === 'auto' || overflowY === 'scroll') {
      return parent;
    }
  }
  return null;
}

/**
 * The shown pages of one reference: sheets with labels, drawn while they
 * are near the visible part and released when they are far from it.
 */
class PdfPagesView {
  readonly dom: HTMLElement;
  private observer: IntersectionObserver | null = null;
  private readonly drawn = new Map<HTMLElement, AbortController>();
  private destroyed = false;
  private frame = 0;

  constructor(
    private readonly id: string,
    private readonly selection: string,
    private readonly width: string | null,
    private readonly label: string,
  ) {
    this.dom = document.createElement('span');
    this.dom.className = 'pw-pdf-pages';
    this.dom.setAttribute('data-pw-pdf-pages', selection);
    this.dom.setAttribute('role', 'group');
    this.dom.setAttribute('aria-label', t('editor.pdf.pagesOf', { name: label }));
    const known = host.medium(id)?.pageCount ?? null;
    if (known !== null) {
      this.build(known);
    } else if (host.pages) {
      host.pages.pageCount(id).then(
        (count) => {
          if (!this.destroyed) this.build(count);
        },
        () => {
          if (!this.destroyed) this.note(t('editor.pdf.pagesFailed'));
        },
      );
    }
  }

  private note(text: string): void {
    const note = document.createElement('span');
    note.className = 'pw-pdf-pages-note';
    note.textContent = text;
    this.dom.replaceChildren(note);
  }

  private build(pageCount: number): void {
    const pages = selectedPages(this.selection, pageCount);
    if (pages.length === 0) {
      this.note(t('editor.pdf.noPages'));
      return;
    }
    const sheets = pages.map((page) => {
      const figure = document.createElement('span');
      figure.className = 'pw-pdf-page';
      figure.setAttribute('data-media', this.id);
      figure.setAttribute('data-page', String(page));
      if (this.width !== null) {
        figure.style.width = this.width;
      }
      const sheet = document.createElement('span');
      sheet.className = 'pw-pdf-sheet';
      sheet.style.aspectRatio = `1 / ${String(DEFAULT_RATIO)}`;
      const caption = document.createElement('span');
      caption.className = 'pw-pdf-page-label';
      caption.textContent = t('editor.pdf.pageLabel', { name: this.label, page, count: pageCount });
      figure.append(sheet, caption);
      return figure;
    });
    this.dom.replaceChildren(...sheets);
    this.observe();
  }

  /** Starts watching the sheets once the card is in the document. */
  private observe(): void {
    if (typeof IntersectionObserver === 'undefined' || !host.pages) {
      return;
    }
    if (!this.dom.isConnected) {
      this.frame = requestAnimationFrame(() => {
        if (!this.destroyed) this.observe();
      });
      return;
    }
    this.observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const figure = entry.target as HTMLElement;
          if (entry.isIntersecting) {
            this.draw(figure);
          } else {
            this.release(figure);
          }
        }
      },
      // About a screen above and below: drawn before they scroll in.
      { root: scrollParent(this.dom), rootMargin: '100% 0px' },
    );
    for (const figure of this.dom.querySelectorAll<HTMLElement>('.pw-pdf-page')) {
      this.observer.observe(figure);
    }
  }

  private draw(figure: HTMLElement): void {
    const source = host.pages;
    const sheet = figure.querySelector<HTMLElement>('.pw-pdf-sheet');
    if (!source || !sheet || this.drawn.has(figure)) {
      return;
    }
    const page = Number(figure.getAttribute('data-page'));
    const canvas = document.createElement('canvas');
    canvas.className = 'pw-pdf-canvas';
    const controller = new AbortController();
    this.drawn.set(figure, controller);
    source.paint(this.id, page, canvas, Math.max(1, sheet.clientWidth), controller.signal).then(
      (ratio) => {
        if (controller.signal.aborted) return;
        sheet.style.aspectRatio = `1 / ${String(ratio)}`;
        sheet.replaceChildren(canvas);
        figure.setAttribute('data-drawn', '');
      },
      () => {
        if (controller.signal.aborted) return;
        this.drawn.delete(figure);
        figure.setAttribute('data-failed', '');
      },
    );
  }

  /** Far from view: the canvas goes, the sheet keeps its size. */
  private release(figure: HTMLElement): void {
    const controller = this.drawn.get(figure);
    if (!controller) {
      return;
    }
    controller.abort();
    this.drawn.delete(figure);
    figure.removeAttribute('data-drawn');
    figure.querySelector('.pw-pdf-sheet')?.replaceChildren();
  }

  destroy(): void {
    this.destroyed = true;
    cancelAnimationFrame(this.frame);
    this.observer?.disconnect();
    for (const controller of this.drawn.values()) {
      controller.abort();
    }
    this.drawn.clear();
  }
}

class PdfReferenceView implements NodeView {
  readonly dom: HTMLElement;
  private readonly chip: HTMLAnchorElement;
  private shown: Shown;
  private pages: PdfPagesView | null = null;
  private readonly unsubscribe: () => void;

  constructor(
    private node: ProseMirrorNode,
    private readonly props: NodeViewRendererProps,
  ) {
    this.dom = document.createElement('span');
    this.dom.className = 'pw-pdf-ref';
    this.dom.contentEditable = 'false';
    this.chip = document.createElement('a');
    this.chip.className = 'pw-pdf-chip';
    this.chip.tabIndex = -1;
    this.chip.draggable = false;
    this.dom.append(this.chip);
    this.shown = shownOf(node);
    this.render(true);
    this.unsubscribe = host.subscribe(() => {
      this.render(false);
    });
    this.dom.addEventListener('mousedown', this.onMouseDown);
    this.dom.addEventListener('click', this.onClick);
    this.dom.addEventListener('auxclick', this.prevent);
    this.dom.addEventListener('dragstart', this.prevent);
  }

  private readonly prevent = (event: Event) => {
    event.preventDefault();
  };

  private readonly onMouseDown = (event: MouseEvent) => {
    if (event.button === 0) {
      // No cursor placement and no drag: a click opens.
      event.preventDefault();
      return;
    }
    if (event.button === 2) {
      // A right click selects the reference for the context menu.
      const position = this.position();
      const { view } = this.props.editor;
      if (position !== null) {
        view.focus();
        view.dispatch(view.state.tr.setSelection(NodeSelection.create(view.state.doc, position)));
      }
    }
  };

  private readonly onClick = (event: MouseEvent) => {
    // The webview never follows the link itself.
    event.preventDefault();
    if (event.button !== 0) {
      return;
    }
    const target = event.target instanceof Element ? event.target : null;
    const page = target?.closest<HTMLElement>('.pw-pdf-page')?.getAttribute('data-page');
    const medium = parseMediaReference(this.shown.href);
    if (page && medium) {
      host.open(`pwmedia://${medium.id}#page=${page}`);
      return;
    }
    host.open(this.shown.href);
  };

  private position(): number | null {
    const { getPos } = this.props;
    const position = typeof getPos === 'function' ? getPos() : undefined;
    return typeof position === 'number' ? position : null;
  }

  /** Card and pages; the pages are built again only if they change. */
  private render(pagesChanged: boolean): void {
    const { href, text } = this.shown;
    const reference = parseMediaReference(href);
    const medium = reference ? host.medium(reference.id) : null;
    const kind = medium?.kind === 'pdf' || medium === null ? 'pdf' : 'attachment';
    this.chip.setAttribute('href', href);
    this.dom.setAttribute('data-pw-pdf-ref', reference?.id ?? '');
    this.dom.toggleAttribute('data-missing', reference !== null && medium === null && host !== NO_HOST);
    const label = document.createElement('span');
    label.className = 'pw-pdf-text';
    label.textContent = text === '' ? (medium?.title ?? 'PDF') : text;
    const parts: string[] = [];
    if (medium) {
      parts.push(medium.originalName || medium.title);
      if (reference?.page) {
        parts.push(
          medium.pageCount
            ? t('editor.pdf.pageOf', { page: reference.page, count: medium.pageCount })
            : t('editor.pdf.page', { page: reference.page }),
        );
      } else if (medium.pageCount) {
        parts.push(t('editor.pdf.pageCount', { count: medium.pageCount }));
      }
    } else if (host !== NO_HOST && reference) {
      parts.push(t('editor.mediaMissing'));
    }
    const meta = document.createElement('span');
    meta.className = 'pw-pdf-meta';
    meta.textContent = parts.join(' · ');
    this.chip.replaceChildren(icon(kind), label, ...(parts.length > 0 ? [meta] : []));
    this.chip.title = t('editor.pdf.openHint');
    if (!pagesChanged) {
      // A page count that arrives later builds the pages.
      if (this.shown.pages !== null && this.pages === null && medium?.kind === 'pdf') {
        this.renderPages(medium);
      }
      return;
    }
    this.pages?.destroy();
    this.pages?.dom.remove();
    this.pages = null;
    this.dom.toggleAttribute('data-shows-pages', false);
    if (this.shown.pages !== null && reference && (medium === null || medium.kind === 'pdf')) {
      this.renderPages(medium);
    }
  }

  private renderPages(medium: ReferencedMedium | null): void {
    const reference = parseMediaReference(this.shown.href);
    if (!reference || this.shown.pages === null || (medium === null && host.pages === null)) {
      return;
    }
    this.pages = new PdfPagesView(
      reference.id,
      this.shown.pages,
      this.shown.width,
      medium?.originalName || medium?.title || this.shown.text,
    );
    this.dom.toggleAttribute('data-shows-pages', true);
    this.dom.append(this.pages.dom);
  }

  update(node: ProseMirrorNode): boolean {
    if (node.type !== this.node.type) {
      return false;
    }
    if (node.attrs !== this.node.attrs) {
      const next = shownOf(node);
      const pagesChanged =
        next.href !== this.shown.href || next.pages !== this.shown.pages || next.width !== this.shown.width;
      this.node = node;
      if (pagesChanged || next.text !== this.shown.text) {
        this.shown = next;
        this.render(pagesChanged);
      }
    }
    return true;
  }

  selectNode(): void {
    this.dom.classList.add('ProseMirror-selectednode');
  }

  deselectNode(): void {
    this.dom.classList.remove('ProseMirror-selectednode');
  }

  // Clicks are the card's; keys go to the editor.
  stopEvent(event: Event): boolean {
    return event instanceof MouseEvent || event.type.startsWith('drag');
  }

  // Drawn pages and loaded titles are no change of the document.
  ignoreMutation(): boolean {
    return true;
  }

  destroy(): void {
    this.unsubscribe();
    this.pages?.destroy();
    this.dom.removeEventListener('mousedown', this.onMouseDown);
    this.dom.removeEventListener('click', this.onClick);
  }
}

export function createPdfReferenceView(props: NodeViewRendererProps): NodeView {
  return new PdfReferenceView(props.node, props);
}
