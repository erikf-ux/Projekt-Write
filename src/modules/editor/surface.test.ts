/** The writing surface as a sheet (Phase 16, ADR 0035): readable text on any colour. */
import { describe, expect, it } from 'vitest';
import { contrastRatio } from '@/modules/themes/contrast';
import { readableOn, shade, sheetColors, sheetVariables } from './surface';

const LIGHT = { text: '#1f1f1f', muted: '#444444', accent: '#2f5fe0' };
const DARK = { text: '#e8e8e8', muted: '#b0b0b0', accent: '#8ab4f8' };

describe('the sheet', () => {
  it('takes black or white, whichever reads better', () => {
    expect(readableOn('#ffffff')).toBe('#000000');
    expect(readableOn('#fdf6e3')).toBe('#000000');
    expect(readableOn('#202124')).toBe('#ffffff');
    expect(readableOn('#1a3a6b')).toBe('#ffffff');
  });

  it('shades a colour towards black or white', () => {
    expect(shade('#808080', -1)).toBe('#000000');
    expect(shade('#808080', 1)).toBe('#ffffff');
    expect(shade('#ff0000', 0)).toBe('#ff0000');
  });

  it('keeps the design colours where they are readable on the sheet', () => {
    const colors = sheetColors('#fdf6e3', LIGHT);
    expect(colors.text).toBe(LIGHT.text);
    expect(colors.accent).toBe(LIGHT.accent);
    expect(colors.adjusted).toBe(false);
    expect(contrastRatio(colors.border, '#fdf6e3')).toBeGreaterThanOrEqual(3);
  });

  it('takes readable text on a colour the design is not made for (4.5:1)', () => {
    // Light text of a dark design on a pale sheet, dark text on a dark one.
    for (const [background, design] of [
      ['#fdf6e3', DARK],
      ['#1a3a6b', LIGHT],
      ['#ffeb3b', DARK],
    ] as const) {
      const colors = sheetColors(background, design);
      expect(colors.adjusted).toBe(true);
      expect(contrastRatio(colors.text, background)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(colors.muted, background)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(colors.accent, background)).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('sets nothing without a colour of its own, only the frame for a frame', () => {
    expect(sheetVariables({ style: 'both', color: null }, LIGHT)).toEqual({});
    expect(sheetVariables({ style: 'none', color: '#fdf6e3' }, LIGHT)).toEqual({});
    expect(sheetVariables({ style: 'border', color: '#3366cc' }, LIGHT)).toEqual({
      '--pw-sheet-border': '#3366cc',
    });
    const both = sheetVariables({ style: 'both', color: '#1a3a6b' }, LIGHT);
    expect(both['--pw-sheet-bg']).toBe('#1a3a6b');
    expect(both['--pw-color-text']).toBe('#ffffff');
    expect(Object.keys(both).sort()).toEqual([
      '--pw-color-accent',
      '--pw-color-text',
      '--pw-color-text-muted',
      '--pw-sheet-bg',
      '--pw-sheet-border',
    ]);
    // Anything but #rrggbb is ignored (Rust checks it too).
    expect(sheetVariables({ style: 'both', color: 'red' }, LIGHT)).toEqual({});
  });
});
