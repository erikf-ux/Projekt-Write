/**
 * Text flowing around images (Phase 16, ADR 0034): the `align` attribute in
 * Markdown and `.pwrite`, floating in the writing surface, the commands and
 * new images, which float left.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { pwriteContent } from './formats';
import { imageAlign, imageAlignAt, setImageAlign } from './schema/image';
import { isAllowedImageHtml } from './schema/raw';
import { closeAllSessions, openSession } from './session';
import { floatGroups } from '@/modules/export/printLayout';

const IMAGE = '0b6d3c9e-2f41-4a7e-9c55-1d2e3f405162';
const SRC = `pwmedia://${IMAGE}`;

function session(format: 'md' | 'pwrite', text: string) {
  const created = openSession({
    id: `doc-${format}-${String(Math.random())}`,
    format,
    text,
    label: 'Schreibfläche: Test',
    editable: true,
    onChange: () => undefined,
    onBlur: () => undefined,
  });
  document.body.append(created.root);
  return created;
}

afterEach(() => {
  closeAllSessions();
});

describe('text flow around images', () => {
  it('reads left and right in any case; anything else is the line', () => {
    expect(imageAlign('left')).toBe('left');
    expect(imageAlign(' RIGHT ')).toBe('right');
    expect(imageAlign('center')).toBeNull();
    expect(imageAlign(null)).toBeNull();
    expect(imageAlign(3)).toBeNull();
  });

  it('allows align="left|right" in the HTML subset of Markdown, anything else stays raw', () => {
    expect(isAllowedImageHtml(`<img src="${SRC}" align="left">`)).toBe(true);
    expect(isAllowedImageHtml(`<img src="${SRC}" width="40%" align='RIGHT'>`)).toBe(true);
    expect(isAllowedImageHtml(`<img src="${SRC}" align="center">`)).toBe(false);
    expect(isAllowedImageHtml(`<img src="${SRC}" align>`)).toBe(false);
    expect(isAllowedImageHtml(`<img src="${SRC}" align="left" align="right">`)).toBe(false);
  });

  it('keeps a floating image in Markdown as <img align>, and floats it in the editor', () => {
    const text = `<img src="${SRC}" alt="Hafen" width="40%" align="left">Der Hafen liegt still.\n`;
    const markdown = session('md', text);
    expect(markdown.text()).toBe(text);
    const image = markdown.root.querySelector<HTMLElement>('[data-pw-media-image]');
    expect(image?.getAttribute('data-align')).toBe('left');
    // A floating image without a width of its own: at most half the line.
    const bare = session('md', `<img src="${SRC}" alt="Hafen" align="right">Text\n`);
    expect(bare.root.querySelector('[data-pw-media-image]')?.getAttribute('data-align')).toBe('right');
    expect(bare.text()).toBe(`<img src="${SRC}" alt="Hafen" align="right">Text\n`);
  });

  it('keeps an image with another align raw, unchanged', () => {
    const text = `Vor <img src="${SRC}" align="center"> nach\n`;
    const markdown = session('md', text);
    expect(markdown.root.querySelector('[data-pw-media-image]')).toBeNull();
    expect(markdown.text()).toBe(text);
  });

  it('stores align in .pwrite and reads it back', () => {
    const content = {
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [
            { type: 'image', attrs: { src: SRC, alt: 'Hafen', align: 'right' } },
            { type: 'text', text: 'Daneben.' },
          ],
        },
      ],
    };
    // The editor sees the `content` of the file; Rust keeps the envelope.
    const pwrite = session('pwrite', JSON.stringify(content));
    expect(pwrite.root.querySelector('[data-pw-media-image]')?.getAttribute('data-align')).toBe('right');
    expect(pwrite.losses()).toEqual([]);
    expect(JSON.stringify(pwriteContent(pwrite.text()))).toContain('"align":"right"');
  });

  it('floats, moves and puts back an image, each in one undo step', () => {
    const text = `Vor ![Hafen](${SRC}) nach\n`;
    const markdown = session('md', text);
    const { view } = markdown.editor;
    expect(imageAlignAt(view, 5)).toBeNull();
    expect(setImageAlign(view, 5, 'left')).toBe(true);
    expect(markdown.text()).toBe(`Vor <img src="${SRC}" alt="Hafen" align="left"> nach\n`);
    expect(markdown.root.querySelector('[data-pw-media-image]')?.getAttribute('data-align')).toBe('left');
    setImageAlign(view, 5, 'right');
    expect(imageAlignAt(view, 5)).toBe('right');
    setImageAlign(view, 5, null);
    expect(markdown.text()).toBe(text);
    expect(markdown.root.querySelector('[data-pw-media-image]')?.hasAttribute('data-align')).toBe(false);
    markdown.editor.commands.undo();
    expect(imageAlignAt(view, 5)).toBe('right');
    markdown.editor.commands.undo();
    expect(imageAlignAt(view, 5)).toBe('left');
    // Not an image there: nothing happens.
    expect(setImageAlign(view, 1, 'left')).toBe(false);
  });

  it('floats a newly inserted image left', () => {
    const markdown = session('md', 'Text\n');
    markdown.insertMedia([{ kind: 'image', id: IMAGE, alt: 'Hafen' }], 5);
    expect(markdown.text()).toContain(`<img src="${SRC}" alt="Hafen" align="left">`);
  });
});

describe('print sheets with floating images', () => {
  it('keeps the blocks that begin beside a float together with it', () => {
    const block = (top: number, bottom: number, floatBottom: number | null = null) => ({
      top,
      bottom,
      floatBottom,
    });
    // A float in block 1 reaches down to 200: blocks 2 and 3 begin beside it.
    expect(
      floatGroups([block(0, 40), block(50, 90, 200), block(100, 140), block(150, 190), block(210, 250)]),
    ).toEqual([[1, 3]]);
    // A float in a block of the run reaches further.
    expect(floatGroups([block(0, 40, 120), block(50, 90, 300), block(250, 290), block(310, 330)])).toEqual([
      [0, 2],
    ]);
    // A float that ends inside its own block, and no floats: nothing to keep together.
    expect(floatGroups([block(0, 100, 80), block(110, 150)])).toEqual([]);
    expect(floatGroups([block(0, 10), block(20, 30)])).toEqual([]);
  });
});
