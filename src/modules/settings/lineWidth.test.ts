import { describe, expect, it } from 'vitest';
import { DEFAULT_LINE_WIDTH, isLineWidth, nextLineWidth } from './lineWidth';

describe('line width (ADR 0032)', () => {
  it('starts wider than the 72 characters of section 11', () => {
    expect(DEFAULT_LINE_WIDTH).toBe(90);
    expect(isLineWidth(DEFAULT_LINE_WIDTH)).toBe(true);
  });

  it('accepts whole numbers from 50 to 200 only', () => {
    for (const width of [50, 72, 133, 200]) {
      expect(isLineWidth(width), String(width)).toBe(true);
    }
    for (const width of [49, 201, 90.5, Number.NaN, 0, -90]) {
      expect(isLineWidth(width), String(width)).toBe(false);
    }
  });

  it('steps by ten and stays in the range', () => {
    expect(nextLineWidth(90, 1)).toBe(100);
    expect(nextLineWidth(90, -1)).toBe(80);
    expect(nextLineWidth(95, 1)).toBe(100);
    expect(nextLineWidth(95, -1)).toBe(90);
    expect(nextLineWidth(72, 1)).toBe(80);
    expect(nextLineWidth(200, 1)).toBe(200);
    expect(nextLineWidth(50, -1)).toBe(50);
    expect(nextLineWidth(55, -1)).toBe(50);
  });
});
