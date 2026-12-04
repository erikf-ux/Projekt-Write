/**
 * The writing surface as a sheet (Phase 16, ADR 0035): a frame, a colour
 * of its own, or both, so the area to write in stands out from the window.
 * The colour is free; the text on it always stays readable (section 6:
 * 4.5:1), taking black or white where the colours of the design would not
 * be enough.
 */
import { contrastRatio, MIN_GRAPHIC_CONTRAST, MIN_TEXT_CONTRAST, parseHex } from '@/modules/themes/contrast';
import type { SurfaceSettings } from '@/types/generated/SurfaceSettings';

/** The colours of the design the sheet starts from, as `#rrggbb`. */
export interface DesignColors {
  text: string;
  muted: string;
  accent: string;
}

/** Colours of a sheet with a colour of its own. */
export interface SheetColors {
  background: string;
  text: string;
  muted: string;
  accent: string;
  border: string;
  /** Whether the text needed black or white instead of the design's colour. */
  adjusted: boolean;
}

const BLACK = '#000000';
const WHITE = '#ffffff';

function isHex(value: string): boolean {
  return /^#[0-9a-f]{6}$/i.test(value);
}

/** Black or white, whichever is more readable on `background`. */
export function readableOn(background: string): string {
  return contrastRatio(BLACK, background) >= contrastRatio(WHITE, background) ? BLACK : WHITE;
}

/** `color` moved towards black (`amount` < 0) or white (`amount` > 0), 0 to 1. */
export function shade(color: string, amount: number): string {
  const [r, g, b] = parseHex(color);
  const target = amount < 0 ? 0 : 255;
  const share = Math.min(1, Math.abs(amount));
  const mix = (value: number) =>
    Math.round(value + (target - value) * share)
      .toString(16)
      .padStart(2, '0');
  return `#${mix(r)}${mix(g)}${mix(b)}`;
}

/**
 * The colours of a sheet in `background`: the design's text, muted text
 * and accent where they are readable on it, else black or white; the frame
 * a darker (or, on a dark sheet, lighter) shade of the sheet.
 */
export function sheetColors(background: string, design: DesignColors): SheetColors {
  const fallback = readableOn(background);
  const readable = (color: string, minimum: number) =>
    isHex(color) && contrastRatio(color, background) >= minimum ? color : fallback;
  const text = readable(design.text, MIN_TEXT_CONTRAST);
  const dark = fallback === WHITE;
  // A frame that stands out from the sheet (3:1 for graphics), as far as
  // a shade of it can.
  let border = shade(background, dark ? 0.35 : -0.35);
  if (contrastRatio(border, background) < MIN_GRAPHIC_CONTRAST) {
    border = shade(background, dark ? 0.6 : -0.6);
  }
  return {
    background,
    text,
    muted: readable(design.muted, MIN_TEXT_CONTRAST),
    accent: readable(design.accent, MIN_TEXT_CONTRAST),
    border,
    adjusted: text !== design.text,
  };
}

/** The design's colours as the document has them now. */
export function designColors(root: Element = document.documentElement): DesignColors {
  const style = getComputedStyle(root);
  const read = (name: string, fallback: string) => {
    const value = style.getPropertyValue(name).trim();
    return isHex(value) ? value : fallback;
  };
  return {
    text: read('--pw-color-text', '#1f1f1f'),
    muted: read('--pw-color-text-muted', '#444444'),
    accent: read('--pw-color-accent', '#2f5fe0'),
  };
}

/**
 * The CSS variables of the editor host for `surface`: none without a colour
 * of its own (the stylesheet then takes the design's colours). With one,
 * the design's text colours are replaced inside the host by readable ones.
 */
export function sheetVariables(surface: SurfaceSettings, design: DesignColors): Record<string, string> {
  if (surface.style === 'none' || surface.color === null || !isHex(surface.color)) {
    return {};
  }
  if (surface.style === 'border') {
    // Only a frame: in the chosen colour; the sheet keeps the window's.
    return { '--pw-sheet-border': surface.color };
  }
  const colors = sheetColors(surface.color, design);
  return {
    '--pw-sheet-bg': colors.background,
    '--pw-sheet-border': colors.border,
    '--pw-color-text': colors.text,
    '--pw-color-text-muted': colors.muted,
    '--pw-color-accent': colors.accent,
  };
}
