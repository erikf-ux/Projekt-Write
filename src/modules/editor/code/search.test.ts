import { describe, expect, it } from 'vitest';
import { findMatches } from './search';

const request = (
  term: string,
  options: Partial<{ caseSensitive: boolean; wholeWord: boolean; regex: boolean }> = {},
) => ({
  term,
  replacement: '',
  caseSensitive: false,
  wholeWord: false,
  regex: false,
  ...options,
});

describe('findMatches', () => {
  const text = 'let total = 0;\nfor (const item of items) {\n  total += item.price; // Total\n}\n';

  it('finds plain text, ignoring case unless asked', () => {
    expect(findMatches(text, request('total'))).toEqual([4, 9, 45, 50, 69, 74]);
    expect(findMatches(text, request('total', { caseSensitive: true }))).toEqual([4, 9, 45, 50]);
  });

  it('finds whole words only when asked', () => {
    expect(findMatches(text, request('item')).length / 2).toBe(3);
    expect(findMatches(text, request('item', { wholeWord: true }))).toEqual([26, 30, 54, 58]);
  });

  it('takes regular expressions, also across lines, and skips empty results', () => {
    expect(findMatches(text, request('\\{\\n\\s+', { regex: true }))).toEqual([41, 45]);
    expect(findMatches(text, request('^', { regex: true }))).toEqual([]);
    expect(findMatches('a1 b22 c333', request('[0-9]+', { regex: true }))).toEqual([1, 2, 4, 6, 8, 11]);
  });

  it('finds nothing for an empty or invalid term', () => {
    expect(findMatches(text, request(''))).toEqual([]);
    expect(findMatches(text, request('(', { regex: true }))).toEqual([]);
  });

  it('treats special characters literally without regular expressions', () => {
    expect(findMatches('a.b a*b', request('a*b'))).toEqual([4, 7]);
  });
});
