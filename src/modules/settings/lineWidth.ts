/**
 * The line width of the writing surface in characters (ADR 0032). Rust
 * checks the same range (`services/settings/ui.rs`).
 */

export const MIN_LINE_WIDTH = 50;
export const MAX_LINE_WIDTH = 200;
/** The client found the 72 characters of section 11 too narrow. */
export const DEFAULT_LINE_WIDTH = 90;
/** Step of the commands "Zeilen breiter" and "Zeilen schmaler". */
export const LINE_WIDTH_STEP = 10;

export function isLineWidth(value: number): boolean {
  return Number.isInteger(value) && value >= MIN_LINE_WIDTH && value <= MAX_LINE_WIDTH;
}

/**
 * The next width in steps of ten, from any width: 90 → 100, 95 → 100,
 * 95 → 90 going down; never beyond the range.
 */
export function nextLineWidth(current: number, direction: 1 | -1): number {
  const next =
    direction === 1
      ? Math.floor(current / LINE_WIDTH_STEP) * LINE_WIDTH_STEP + LINE_WIDTH_STEP
      : Math.ceil(current / LINE_WIDTH_STEP) * LINE_WIDTH_STEP - LINE_WIDTH_STEP;
  return Math.min(MAX_LINE_WIDTH, Math.max(MIN_LINE_WIDTH, next));
}
