import { describe, expect, it } from 'vitest';
import { parseLineTarget } from './GoToLineDialog';

describe('parseLineTarget', () => {
  it('reads a line and an optional column', () => {
    expect(parseLineTarget('12', 40)).toEqual({ line: 12, column: 1 });
    expect(parseLineTarget(' 12:5 ', 40)).toEqual({ line: 12, column: 5 });
    expect(parseLineTarget('12,5', 40)).toEqual({ line: 12, column: 5 });
  });

  it('refuses what is no line of the file', () => {
    for (const input of ['', '0', '41', '-1', '1.5', 'zwölf', '3:0', '3:x', '1e3']) {
      expect(parseLineTarget(input, 40), input).toBeNull();
    }
  });
});
