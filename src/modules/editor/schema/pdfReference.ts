/**
 * PDF references (section 12; ADR 0019, decision 10; ADR 0031). A reference
 * to a medium of the library – a PDF, on a page, or an attachment – is an
 * inline atom: a card with icon, text, file name and page count that opens
 * the medium on a click or with Enter. A PDF reference can show pages of
 * the PDF in the document ("Seiten im Dokument zeigen": all, or a selection
 * such as `1-3,5`), at a width of the line.
 *
 * * `.pwrite`: the node `pdfReference` with `href` (`pwmedia://<id>` or
 *   `pwmedia://<id>#page=<n>`), `text`, `pages` and `width`.
 * * Markdown: a plain link, as before; the options go into the fragment,
 *   `[Studie](pwmedia://<id>#page=2&pages=1-3,5&width=50)`. Other editors
 *   show the link text; the fragment means nothing to them.
 *
 * Reading Markdown or an older `.pwrite` file, a link to a medium whose
 * text has no other formatting becomes this node (`pdfReferencesFromLinks`);
 * a link with formatting inside stays a link (Ctrl+click opens it).
 */
import { Node, type JSONContent } from '@tiptap/core';
import { NodeSelection, type Selection } from '@tiptap/pm/state';
import { MEDIA_PREFIX, parseMediaReference } from '@/modules/media/mediaUrl';
import { stringAttribute } from './attributes';
import { escapeText, linkDestination } from '../markdown/escape';
import { normalizePageSelection, normalizeWidth } from './pageSelection';
import { createPdfReferenceView, openPdfReference } from './pdfReferenceView';

export const PDF_REFERENCE = 'pdfReference';

export interface PdfReferenceAttributes {
  /** `pwmedia://<id>`, or `pwmedia://<id>#page=<n>` for the page it opens on. */
  href: string;
  text: string;
  /** Pages shown in the document: `all`, a selection such as `1-3,5`, or null. */
  pages: string | null;
  /** Width of the shown pages, a share of the line (`50%`); null for the whole line. */
  width: string | null;
}

export function pdfReferenceAttributes(node: JSONContent): PdfReferenceAttributes {
  return {
    href: stringAttribute(node, 'href') ?? '',
    text: stringAttribute(node, 'text') ?? '',
    pages: normalizePageSelection(stringAttribute(node, 'pages') ?? ''),
    width: normalizeWidth(stringAttribute(node, 'width')),
  };
}

/** The Markdown link destination: the address with the options in the fragment. */
export function referenceDestination(attributes: PdfReferenceAttributes): string {
  const params: string[] = [];
  if (attributes.pages !== null) {
    params.push(`pages=${attributes.pages}`);
    if (attributes.width !== null) {
      params.push(`width=${attributes.width.replace('%', '')}`);
    }
  }
  if (params.length === 0) {
    return attributes.href;
  }
  return `${attributes.href}${attributes.href.includes('#') ? '&' : '#'}${params.join('&')}`;
}

/**
 * The address and options of a Markdown link destination of a medium:
 * `pwmedia://<id>`, then optionally `#` and `page=<n>`, `pages=<selection>`
 * and `width=<percent>` joined by `&`, each at most once. Null for any
 * other address.
 */
export function parseReferenceDestination(destination: string): Omit<PdfReferenceAttributes, 'text'> | null {
  if (!destination.startsWith(MEDIA_PREFIX)) {
    return null;
  }
  const hash = destination.indexOf('#');
  const base = hash < 0 ? destination : destination.slice(0, hash);
  const values = new Map<string, string>();
  if (hash >= 0) {
    for (const part of destination.slice(hash + 1).split('&')) {
      const match = /^(page|pages|width)=([^&=]+)$/.exec(part);
      if (!match?.[1] || match[2] === undefined || values.has(match[1])) {
        return null;
      }
      values.set(match[1], match[2]);
    }
  }
  const page = values.get('page');
  const href = page === undefined ? base : `${base}#page=${page}`;
  const medium = parseMediaReference(href);
  // Strict: the address must come back the same (no page 0, no leading zeros).
  if (medium === null || (page !== undefined && String(medium.page) !== page)) {
    return null;
  }
  const pagesText = values.get('pages');
  const pages = pagesText === undefined ? null : normalizePageSelection(pagesText);
  const widthText = values.get('width');
  const width = widthText === undefined ? null : normalizeWidth(widthText);
  if ((pagesText !== undefined && pages !== pagesText) || (widthText !== undefined && width === null)) {
    return null;
  }
  if (pages === null && width !== null) {
    return null;
  }
  return { href, pages, width };
}

/** The address of the link mark of a text node, or null. */
function linkHref(node: JSONContent): string | null {
  if (node.type !== 'text') {
    return null;
  }
  const href: unknown = node.marks?.find((mark) => mark.type === 'link')?.attrs?.['href'];
  return typeof href === 'string' ? href : null;
}

/**
 * The reference a run of linked text can stand for: a link to a medium,
 * without a title, and no other formatting on any part of its text.
 */
function referenceOfRun(run: readonly JSONContent[]): Omit<PdfReferenceAttributes, 'text'> | null {
  let href: string | null = null;
  for (const node of run) {
    const marks = node.marks ?? [];
    const [mark] = marks;
    if (marks.length !== 1 || mark?.type !== 'link') {
      return null;
    }
    const title: unknown = mark.attrs?.['title'];
    if (typeof title === 'string' && title !== '') {
      return null;
    }
    href = linkHref(node);
  }
  return href === null ? null : parseReferenceDestination(href);
}

/**
 * Turns links to media whose text carries no other formatting into
 * reference nodes (Markdown read, `.pwrite` files before version 3). The
 * text of a link can come in several text nodes; it becomes one node. A
 * link with formatting in any part of its text stays a link.
 */
export function pdfReferencesFromLinks(document: JSONContent): JSONContent {
  if (!Array.isArray(document.content)) {
    return document;
  }
  const children = document.content;
  const content: JSONContent[] = [];
  let changed = false;
  for (let index = 0; index < children.length;) {
    const child = children[index] as JSONContent;
    const href = linkHref(child);
    if (href === null || !href.startsWith(MEDIA_PREFIX)) {
      const next = pdfReferencesFromLinks(child);
      changed ||= next !== child;
      content.push(next);
      index += 1;
      continue;
    }
    // The whole link: adjacent text with the same address.
    let end = index + 1;
    while (end < children.length && linkHref(children[end] as JSONContent) === href) {
      end += 1;
    }
    const run = children.slice(index, end);
    const reference = referenceOfRun(run);
    if (reference === null) {
      content.push(...run);
    } else {
      changed = true;
      const text = run.map((node) => node.text ?? '').join('');
      content.push({ type: PDF_REFERENCE, attrs: { ...reference, text } });
    }
    index = end;
  }
  return changed ? { ...document, content } : document;
}

/**
 * The reference "PDF-Verweis bearbeiten" works on: the selected one, or the
 * one right after (then before) an empty cursor, as for images.
 */
export function referenceAt(selection: Selection): number | null {
  if (selection instanceof NodeSelection) {
    return selection.node.type.name === PDF_REFERENCE ? selection.from : null;
  }
  if (!selection.empty) {
    return null;
  }
  const { $from } = selection;
  if ($from.nodeAfter?.type.name === PDF_REFERENCE) {
    return $from.pos;
  }
  if ($from.nodeBefore?.type.name === PDF_REFERENCE) {
    return $from.pos - $from.nodeBefore.nodeSize;
  }
  return null;
}

/** The Markdown of a reference: `[text](destination)`. */
export function referenceMarkdown(attributes: PdfReferenceAttributes): string {
  const text = escapeText(attributes.text === '' ? 'PDF' : attributes.text, true);
  // `[^x](…)` would start with a footnote reference.
  const caret = text.startsWith('^') ? '\\' : '';
  return `[${caret}${text}](${linkDestination(referenceDestination(attributes))})`;
}

export const PdfReference = Node.create({
  name: PDF_REFERENCE,
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,
  draggable: false,

  addAttributes() {
    return {
      href: { default: '' },
      text: { default: '' },
      pages: { default: null },
      width: { default: null },
    };
  },

  parseHTML() {
    const read = (element: HTMLElement) => {
      const parsed = parseReferenceDestination(element.getAttribute('href') ?? '');
      if (parsed === null) {
        return false;
      }
      const pages = normalizePageSelection(element.getAttribute('data-pages') ?? '') ?? parsed.pages;
      return {
        href: parsed.href,
        text: (element.getAttribute('data-text') ?? element.textContent).trim(),
        pages,
        width: pages === null ? null : (normalizeWidth(element.getAttribute('data-width')) ?? parsed.width),
      };
    };
    // Before the link mark: a pasted reference stays a reference.
    return [{ tag: 'a[href^="pwmedia://"]', priority: 1100, getAttrs: read }];
  },

  // For the clipboard: a link with the options as data attributes.
  renderHTML({ node }) {
    const reference = pdfReferenceAttributes({ type: node.type.name, attrs: node.attrs });
    return [
      'a',
      {
        href: reference.href,
        'data-pw-pdf-ref': '',
        'data-text': reference.text,
        'data-pages': reference.pages,
        'data-width': reference.width,
      },
      reference.text,
    ];
  },

  renderText: ({ node }) => pdfReferenceAttributes({ type: node.type.name, attrs: node.attrs }).text,

  addNodeView() {
    return createPdfReferenceView;
  },

  addKeyboardShortcuts() {
    return {
      // Enter on a selected reference opens it (instead of replacing it).
      Enter: ({ editor }) => {
        const { selection } = editor.state;
        if (!(selection instanceof NodeSelection) || selection.node.type.name !== PDF_REFERENCE) {
          return false;
        }
        openPdfReference(pdfReferenceAttributes({ type: PDF_REFERENCE, attrs: selection.node.attrs }));
        return true;
      },
    };
  },

  renderMarkdown: (node: JSONContent) => referenceMarkdown(pdfReferenceAttributes(node)),
});
