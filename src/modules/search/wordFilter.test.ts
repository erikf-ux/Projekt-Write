import { describe, expect, it } from 'vitest';
import { wordFilter } from './wordFilter';

describe('wordFilter', () => {
  it('finds every word in any order, without regard to case and accents', () => {
    const matches = wordFilter('hafen MULLER');
    expect(matches('Müller am Hafen')).toBe(true);
    expect(matches('Mu\u0308ller am Hafen')).toBe(true);
    expect(matches('Müller')).toBe(false);
    expect(wordFilter('müller')('Muller')).toBe(true);
  });

  it('looks through all texts of an entry and takes all for an empty query', () => {
    expect(wordFilter('hafen jpg')('Am Hafen', 'IMG_1.JPG')).toBe(true);
    expect(wordFilter('  ')('')).toBe(true);
  });
});
