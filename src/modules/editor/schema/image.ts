/**
 * Images in documents (section 10/12). An image of the library
 * (`pwmedia://<id>`, Phase 8, ADR 0019 decision 10) is shown through the
 * media handler, with its caption (the title) below and its display size;
 * if the medium is gone, "Medium fehlt" takes its place. Every other image
 * stays a note with its address and is never loaded (section 12: "Bilder
 * mit Webadresse werden nie automatisch geladen. Sie erscheinen als Hinweis
 * mit Adresse.").
 *
 * Size is part of the allowed HTML subset: an image with `width` or
 * `height` is written as `<img>`, otherwise as `![alt](src "title")`.
 *
 * A library image is resized by dragging one of its corners (ADR 0031): the
 * picture follows the pointer, the aspect ratio stays, and letting go is one
 * undo step. Alt+Shift+Left/Right does the same in steps of 5 % (or "Bild
 * bearbeiten"). The width is a share of the line (`50%`), so it never grows
 * beyond the writing area and prints at the same share of the page.
 */
import { Node, type JSONContent } from '@tiptap/core';
import { isAllowedUri } from '@tiptap/extension-link';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import { closeHistory } from '@tiptap/pm/history';
import { NodeSelection } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';
import { translate, useLocale } from '@/i18n';
import { mediaUrl, parseMediaReference } from '@/modules/media/mediaUrl';
import { stringAttribute, tokenString } from './attributes';
import { linkDestination, linkTitle } from '../markdown/escape';

interface ImageAttributes {
  src: string;
  alt: string;
  title: string | null;
  width: string | null;
  height: string | null;
  /** Target of a linked image `[![alt](src)](href)` (section 10). */
  href: string | null;
  linkTitle: string | null;
  /** Text flows around the image on the other side (Phase 16, ADR 0034); none: in the line. */
  align: ImageAlign | null;
}

/** Where an image floats: text flows around it on the other side (ADR 0034). */
export type ImageAlign = 'left' | 'right';

/** `left` or `right` from an attribute of any case; anything else: in the line. */
export function imageAlign(value: unknown): ImageAlign | null {
  const text = typeof value === 'string' ? value.trim().toLowerCase() : '';
  return text === 'left' || text === 'right' ? text : null;
}

function attributes(node: JSONContent): ImageAttributes {
  const value = (name: string): string | null => stringAttribute(node, name);
  return {
    src: value('src') ?? '',
    alt: value('alt') ?? '',
    title: value('title'),
    width: value('width'),
    height: value('height'),
    href: value('href'),
    linkTitle: value('linkTitle'),
    align: imageAlign(value('align')),
  };
}

function escapeHtmlAttribute(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
}

/** `![alt](src "title")` with the escapes CommonMark needs. */
export function imageMarkdown({ src, alt, title }: ImageAttributes): string {
  const text = alt.replace(/[\\[\]]/g, '\\$&');
  return `![${text}](${linkDestination(src)}${linkTitle(title)})`;
}

/** Whether Markdown needs `<img …>`: `![alt](src)` has no size and no side. */
function isHtmlImage(image: ImageAttributes): boolean {
  return image.width !== null || image.height !== null || image.align !== null;
}

/** Whether a node is written starting with `<img` (a link around it starts with `[`). */
export function startsWithImageTag(node: JSONContent): boolean {
  if (node.type !== 'image') {
    return false;
  }
  const image = attributes(node);
  return isHtmlImage(image) && image.href === null;
}

/** `<img …>` of the allowed subset, attributes in a fixed order. */
export function imageHtml(image: ImageAttributes): string {
  const parts = [`src="${escapeHtmlAttribute(image.src)}"`];
  if (image.alt !== '') parts.push(`alt="${escapeHtmlAttribute(image.alt)}"`);
  if (image.title !== null) parts.push(`title="${escapeHtmlAttribute(image.title)}"`);
  if (image.width !== null) parts.push(`width="${escapeHtmlAttribute(image.width)}"`);
  if (image.height !== null) parts.push(`height="${escapeHtmlAttribute(image.height)}"`);
  if (image.align !== null) parts.push(`align="${image.align}"`);
  return `<img ${parts.join(' ')}>`;
}

/**
 * A width or height of the allowed subset as CSS: a percentage of the line
 * (`50%`) or pixels (`320`, `320px`); anything else is not applied.
 */
export function cssSize(value: string | null): string | null {
  const text = value?.trim() ?? '';
  if (
    /^\d{1,3}(?:\.\d{1,2})?%$/.test(text) &&
    Number.parseFloat(text) > 0 &&
    Number.parseFloat(text) <= 100
  ) {
    return text;
  }
  const pixels = /^(\d{1,5})(?:px)?$/.exec(text)?.[1];
  return pixels && Number(pixels) > 0 ? `${pixels}px` : null;
}

/** Opens the dialog of an image (double click); set by the editor module. */
let editImage: ((position: number) => void) | null = null;

export function setImageEditor(handler: ((position: number) => void) | null): void {
  editImage = handler;
}

function noteContent(dom: HTMLElement, image: ImageAttributes) {
  dom.className = 'pw-image';
  dom.setAttribute('data-pw-image', '');
  dom.title = image.title ?? image.src;
  dom.textContent = image.alt === '' ? image.src : image.alt;
}

/** Smallest width of a resized image, a share of the line. */
export const MIN_IMAGE_PERCENT = 5;
/** Step of Alt+Shift+Left/Right. */
export const IMAGE_PERCENT_STEP = 5;

export type Corner = 'nw' | 'ne' | 'sw' | 'se';
const CORNERS: readonly Corner[] = ['nw', 'ne', 'sw', 'se'];

/** A width as a whole share of the line, between the smallest and 100 %. */
export function clampPercent(percent: number): number {
  return Math.min(100, Math.max(MIN_IMAGE_PERCENT, Math.round(percent)));
}

/**
 * The share of the line a corner drag gives, from the size at the start
 * (`width`, `height` in pixels), the movement and the line width. Corners
 * on the right grow to the right, those on the left to the left, lower
 * corners downwards; the larger of both movements counts, so the aspect
 * ratio stays.
 */
export function resizedPercent(
  start: { width: number; height: number },
  corner: Corner,
  dx: number,
  dy: number,
  lineWidth: number,
): number {
  const horizontal = corner.endsWith('e') ? dx : -dx;
  const vertical = (corner.startsWith('s') ? dy : -dy) * (start.height > 0 ? start.width / start.height : 1);
  const change = Math.abs(vertical) > Math.abs(horizontal) ? vertical : horizontal;
  return clampPercent(((start.width + change) / Math.max(1, lineWidth)) * 100);
}

/**
 * The next width of Alt+Shift+Left/Right from the current share: the next
 * step of [`IMAGE_PERCENT_STEP`] in that direction.
 */
export function steppedPercent(current: number, direction: 1 | -1): number {
  const steps = current / IMAGE_PERCENT_STEP;
  const next = direction > 0 ? Math.floor(steps + 1e-6) + 1 : Math.ceil(steps - 1e-6) - 1;
  return clampPercent(next * IMAGE_PERCENT_STEP);
}

/** The width of the line an inline image sits in (its containing block). */
function lineWidth(dom: HTMLElement): number {
  const parent = dom.parentElement;
  if (!parent) {
    return 0;
  }
  const style = getComputedStyle(parent);
  return (
    parent.clientWidth -
    (Number.parseFloat(style.paddingLeft) || 0) -
    (Number.parseFloat(style.paddingRight) || 0)
  );
}

/** The current width of a shown image as a share of its line. */
function shownPercent(dom: HTMLElement): number | null {
  const line = lineWidth(dom);
  const width = dom.getBoundingClientRect().width;
  return line > 0 && width > 0 ? (width / line) * 100 : null;
}

interface Resizing {
  /** Sets the new width (one undo step). */
  commit: (percent: number) => void;
  editable: () => boolean;
}

/**
 * Corner handles of a library image: dragging one shows the new size at
 * once and commits it when the pointer is let go; Escape or a cancelled
 * pointer puts the old size back.
 */
function addHandles(dom: HTMLElement, resizing: Resizing) {
  for (const corner of CORNERS) {
    const handle = document.createElement('span');
    handle.className = 'pw-resize-handle';
    handle.setAttribute('data-corner', corner);
    handle.setAttribute('aria-hidden', 'true');
    handle.addEventListener('pointerdown', (event) => {
      if (event.button !== 0 || !resizing.editable()) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      const box = dom.getBoundingClientRect();
      const line = lineWidth(dom);
      const before = dom.style.width;
      let percent: number | null = null;
      const finish = (apply: boolean) => {
        window.removeEventListener('pointermove', move, true);
        window.removeEventListener('pointerup', up, true);
        window.removeEventListener('pointercancel', cancel, true);
        window.removeEventListener('keydown', escape, true);
        dom.removeAttribute('data-resizing');
        if (apply && percent !== null) {
          resizing.commit(percent);
        } else {
          dom.style.width = before;
        }
      };
      const move = (next: PointerEvent) => {
        percent = resizedPercent(
          box,
          corner,
          next.clientX - event.clientX,
          next.clientY - event.clientY,
          line,
        );
        dom.style.width = `${String(percent)}%`;
      };
      const up = () => {
        finish(true);
      };
      const cancel = () => {
        finish(false);
      };
      const escape = (key: KeyboardEvent) => {
        if (key.key === 'Escape') {
          key.preventDefault();
          key.stopPropagation();
          finish(false);
        }
      };
      // On the window: the pointer leaves the small handle at once.
      dom.setAttribute('data-resizing', '');
      window.addEventListener('pointermove', move, true);
      window.addEventListener('pointerup', up, true);
      window.addEventListener('pointercancel', cancel, true);
      window.addEventListener('keydown', escape, true);
    });
    dom.append(handle);
  }
}

/**
 * Sets the width of the image at `position` to a share of the line, as one
 * step of the undo history, and keeps it selected. The height then follows
 * the picture.
 */
/**
 * Lets text flow around the image at `position` (`left`, `right`) or puts
 * it back into the line (`null`), as one undo step (ADR 0034).
 */
export function setImageAlign(view: EditorView, position: number, align: ImageAlign | null): boolean {
  const node = view.state.doc.nodeAt(position);
  if (node?.type.name !== 'image') {
    return false;
  }
  if (imageAlign(node.attrs['align']) === align) {
    return true;
  }
  const transaction = closeHistory(
    view.state.tr.setNodeMarkup(position, undefined, { ...node.attrs, align }),
  );
  view.dispatch(transaction.setSelection(NodeSelection.create(transaction.doc, position)));
  return true;
}

/** How the image at `position` sits: floating left or right, or in the line. */
export function imageAlignAt(view: EditorView, position: number): ImageAlign | null {
  const node = view.state.doc.nodeAt(position);
  return node?.type.name === 'image' ? imageAlign(node.attrs['align']) : null;
}

export function setImageWidth(view: EditorView, position: number, percent: number): boolean {
  const node = view.state.doc.nodeAt(position);
  if (node?.type.name !== 'image') {
    return false;
  }
  const width = `${String(clampPercent(percent))}%`;
  // Its own step: not merged with typing or a resize just before.
  const transaction =
    node.attrs['width'] === width && node.attrs['height'] === null
      ? view.state.tr
      : closeHistory(
          view.state.tr.setNodeMarkup(position, undefined, { ...node.attrs, width, height: null }),
        );
  view.dispatch(transaction.setSelection(NodeSelection.create(transaction.doc, position)));
  return true;
}

function isLibraryImage(node: ProseMirrorNode | null | undefined): node is ProseMirrorNode {
  return node?.type.name === 'image' && parseMediaReference(String(node.attrs['src']))?.page === null;
}

/** A library image that is selected, or next to an empty cursor (as `ImageDialog.selectedImage`). */
function imageNear(view: EditorView): number | null {
  const { selection } = view.state;
  if (selection instanceof NodeSelection) {
    return isLibraryImage(selection.node) ? selection.from : null;
  }
  if (!selection.empty) {
    return null;
  }
  const { $from } = selection;
  if (isLibraryImage($from.nodeAfter)) {
    return $from.pos;
  }
  if (isLibraryImage($from.nodeBefore)) {
    return $from.pos - $from.nodeBefore.nodeSize;
  }
  return null;
}

/** Alt+Shift+Left/Right: the image near the cursor a step narrower or wider. */
function stepImage(view: EditorView, direction: 1 | -1): boolean {
  const position = imageNear(view);
  if (position === null || !view.editable) {
    return false;
  }
  const written = cssSize(stringAttribute({ attrs: view.state.doc.nodeAt(position)?.attrs }, 'width'));
  const dom = view.nodeDOM(position);
  const current = written?.endsWith('%')
    ? Number.parseFloat(written)
    : dom instanceof HTMLElement
      ? shownPercent(dom)
      : null;
  return setImageWidth(view, position, steppedPercent(current ?? 100, direction));
}

/** An image of the library: the picture through the handler, the caption below. */
function mediaContent(dom: HTMLElement, image: ImageAttributes, id: string) {
  dom.className = 'pw-media-image';
  dom.setAttribute('data-pw-media-image', id);
  if (image.align !== null) {
    dom.setAttribute('data-align', image.align);
  }
  dom.removeAttribute('title');
  dom.style.width = cssSize(image.width) ?? '';
  const picture = document.createElement('img');
  picture.src = mediaUrl(id);
  picture.alt = image.alt;
  picture.draggable = false;
  const height = image.width === null ? cssSize(image.height) : null;
  if (height) {
    picture.style.height = height;
  }
  picture.addEventListener('error', () => {
    const missing = document.createElement('span');
    missing.className = 'pw-media-missing';
    missing.setAttribute('data-pw-media-missing', '');
    missing.textContent = translate(useLocale.getState().locale, 'editor.mediaMissing');
    picture.replaceWith(missing);
  });
  const parts: HTMLElement[] = [picture];
  if (image.title !== null && image.title !== '') {
    const caption = document.createElement('span');
    caption.className = 'pw-media-caption';
    caption.textContent = image.title;
    parts.push(caption);
  }
  dom.replaceChildren(...parts);
}

function renderInto(dom: HTMLElement, node: ProseMirrorNode, resizing: Resizing) {
  const image = attributes({ type: node.type.name, attrs: node.attrs });
  const selected = dom.classList.contains('ProseMirror-selectednode');
  for (const name of ['class', 'style', 'data-pw-image', 'data-pw-media-image', 'data-align']) {
    dom.removeAttribute(name);
  }
  dom.replaceChildren();
  const medium = parseMediaReference(image.src);
  if (medium && medium.page === null) {
    mediaContent(dom, image, medium.id);
    addHandles(dom, resizing);
  } else {
    noteContent(dom, image);
  }
  dom.classList.toggle('ProseMirror-selectednode', selected);
}

/** Only the size changed: the picture stays, its box follows. */
function sizeOnly(previous: ProseMirrorNode, next: ProseMirrorNode): boolean {
  return ['src', 'alt', 'title', 'href', 'linkTitle', 'align'].every(
    (name) => previous.attrs[name] === next.attrs[name],
  );
}

/**
 * Reads the first of these attributes an element has: `<img>` of another
 * program or the `span` of `renderHTML`. As text: Tiptap would turn an
 * `alt="2024"` or `width="100"` into a number.
 */
function read(...names: string[]): (element: HTMLElement) => string | null {
  return (element) => {
    for (const name of names) {
      const value = element.getAttribute(name);
      if (value !== null) {
        return value;
      }
    }
    return null;
  };
}

/** Word and others write `title=""` where there is none. */
function readTitle(...names: string[]): (element: HTMLElement) => string | null {
  return (element) => {
    const title = read(...names)(element);
    return title === '' ? null : title;
  };
}

/** The address of a copied linked picture, checked as every pasted link is. */
function readHref(element: HTMLElement): string | null {
  const href = element.getAttribute('data-href');
  return href !== null && isAllowedUri(href, ['pwrite', 'pwmedia']) ? href : null;
}

export const Image = Node.create({
  name: 'image',
  group: 'inline',
  inline: true,
  atom: true,
  draggable: false,
  selectable: true,

  addAttributes() {
    return {
      src: { default: '', parseHTML: read('src', 'data-src') },
      alt: { default: '', parseHTML: read('alt', 'data-alt') },
      title: { default: null, parseHTML: readTitle('title', 'data-title') },
      width: { default: null, parseHTML: read('width', 'data-width') },
      height: { default: null, parseHTML: read('height', 'data-height') },
      href: { default: null, parseHTML: readHref },
      linkTitle: {
        default: null,
        parseHTML: (element: HTMLElement) =>
          readHref(element) === null ? null : readTitle('data-link-title')(element),
      },
      // Text flow around the image (ADR 0034): `left`, `right` or none.
      align: {
        default: null,
        parseHTML: (element: HTMLElement) => imageAlign(read('align', 'data-align')(element)),
      },
    };
  },

  parseHTML() {
    return [{ tag: 'img[src]' }, { tag: 'span[data-pw-image]' }];
  },

  // Rendered as text: the address is shown, never requested.
  renderHTML({ node }) {
    const image = attributes({ type: node.type.name, attrs: node.attrs });
    const label = image.alt === '' ? image.src : image.alt;
    return [
      'span',
      {
        'data-pw-image': '',
        'data-src': image.src,
        'data-alt': image.alt,
        'data-title': image.title,
        'data-width': image.width,
        'data-height': image.height,
        'data-align': image.align,
        'data-href': image.href,
        'data-link-title': image.linkTitle,
        class: 'pw-image',
      },
      label,
    ];
  },

  // In the editor: library images as pictures, everything else as a note.
  // `renderHTML` above stays for the clipboard.
  addNodeView() {
    return ({ node, getPos, editor }) => {
      const dom = document.createElement('span');
      dom.contentEditable = 'false';
      let current = node;
      const resizing: Resizing = {
        commit: (percent) => {
          const position = typeof getPos === 'function' ? getPos() : undefined;
          if (position !== undefined) {
            setImageWidth(editor.view, position, percent);
          }
        },
        editable: () => editor.isEditable,
      };
      renderInto(dom, current, resizing);
      // A click selects the image (outline; "Bild bearbeiten" then works
      // on it), whatever the webview makes of a click on a picture.
      dom.addEventListener('mousedown', (event) => {
        const position = typeof getPos === 'function' ? getPos() : undefined;
        if (event.button !== 0 || position === undefined || !editor.isEditable) {
          return;
        }
        event.preventDefault();
        const { view } = editor;
        view.focus();
        view.dispatch(view.state.tr.setSelection(NodeSelection.create(view.state.doc, position)));
      });
      dom.addEventListener('dblclick', (event) => {
        const position = typeof getPos === 'function' ? getPos() : undefined;
        if (position !== undefined && dom.hasAttribute('data-pw-media-image') && editImage) {
          event.preventDefault();
          editImage(position);
        }
      });
      return {
        dom,
        update: (next) => {
          if (next.type !== current.type) {
            return false;
          }
          if (next.attrs !== current.attrs) {
            const resized = sizeOnly(current, next) && dom.hasAttribute('data-pw-media-image');
            current = next;
            if (resized) {
              const image = attributes({ type: next.type.name, attrs: next.attrs });
              dom.style.width = cssSize(image.width) ?? '';
              const picture = dom.querySelector('img');
              if (picture) {
                picture.style.height = image.width === null ? (cssSize(image.height) ?? '') : '';
              }
            } else {
              renderInto(dom, current, resizing);
            }
          }
          return true;
        },
        selectNode: () => {
          dom.classList.add('ProseMirror-selectednode');
        },
        deselectNode: () => {
          dom.classList.remove('ProseMirror-selectednode');
        },
        // The picture loading or failing is no change of the document.
        ignoreMutation: () => true,
        // The click above selects the image; ProseMirror would put a text
        // selection next to it on mouse up instead. Dragging a corner is the
        // image's own.
        stopEvent: (event) => event.type === 'mousedown' || event.type.startsWith('pointer'),
      };
    };
  },

  addKeyboardShortcuts() {
    return {
      'Alt-Shift-ArrowRight': ({ editor }) => stepImage(editor.view, 1),
      'Alt-Shift-ArrowLeft': ({ editor }) => stepImage(editor.view, -1),
    };
  },

  markdownTokenName: 'image',

  parseMarkdown: (token) => ({
    type: 'image',
    attrs: {
      src: tokenString(token['href']) ?? '',
      alt: token.text ?? '',
      title: tokenString(token['title']),
    },
  }),

  renderMarkdown: (node: JSONContent) => {
    const image = attributes(node);
    const rendered = isHtmlImage(image) ? imageHtml(image) : imageMarkdown(image);
    if (image.href === null) {
      return rendered;
    }
    return `[${rendered}](${linkDestination(image.href)}${linkTitle(image.linkTitle)})`;
  },
});
