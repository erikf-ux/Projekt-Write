import { describe, expect, it } from 'vitest';
import type { TagSummary } from '@/types/generated/TagSummary';
import { rankTags, tagCounts } from './tagSuggestions';

function tag(id: string, name: string): TagSummary {
  return { id, name, createdAt: '2026-11-01T10:00:00Z', updatedAt: '2026-11-01T10:00:00Z' };
}

const TAGS = [
  tag('a', 'Archiv'),
  tag('b', 'Beispiel'),
  tag('e', 'Entwurf'),
  tag('i', 'Idee'),
  tag('p', 'Projekt'),
];
const COUNTS = tagCounts({
  d1: { subnetIds: [], tagIds: ['e', 'i'] },
  d2: { subnetIds: [], tagIds: ['e'] },
  d3: { subnetIds: ['s'], tagIds: ['e', 'p'] },
  m1: { subnetIds: [], tagIds: ['i'] },
});
const names = (query: string, exclude: string[] = []) =>
  rankTags(TAGS, COUNTS, query, exclude, 'de').map(
    ({ tag: found, count }) => `${found.name} ${String(count)}`,
  );

describe('tag suggestions (ADR 0032)', () => {
  it('counts documents and media of each tag', () => {
    expect(Object.fromEntries(COUNTS)).toEqual({ e: 3, i: 2, p: 1 });
  });

  it('lists every tag without typing, most used first, then by name', () => {
    expect(names('')).toEqual(['Entwurf 3', 'Idee 2', 'Projekt 1', 'Archiv 0', 'Beispiel 0']);
  });

  it('leaves out the tags already chosen', () => {
    expect(names('', ['e', 'a'])).toEqual(['Idee 2', 'Projekt 1', 'Beispiel 0']);
  });

  it('filters while typing, names starting with the text first, case does not matter', () => {
    expect(names('E')).toEqual(['Entwurf 3', 'Idee 2', 'Projekt 1', 'Beispiel 0']);
    expect(names('pro jekt')).toEqual(['Projekt 1']);
    expect(names('xyz')).toEqual([]);
  });

  it('finds a tag with accents without typing them', () => {
    const accents = [tag('u', 'Café München'), tag('b', 'Mücke')];
    const found = rankTags(accents, new Map(), 'mu cafe', [], 'de');
    expect(found.map((entry) => entry.tag.name)).toEqual(['Café München']);
    expect(rankTags(accents, new Map(), 'mu', [], 'de')[0]?.tag.name).toBe('Mücke');
  });

  it('ranks a thousand tags quickly', () => {
    const many = Array.from({ length: 1000 }, (_, index) => tag(`t${String(index)}`, `Tag ${String(index)}`));
    const byElement = Object.fromEntries(
      Array.from({ length: 15000 }, (_, index) => [
        `d${String(index)}`,
        { subnetIds: [], tagIds: [`t${String(index % 1000)}`, `t${String((index * 7) % 1000)}`] },
      ]),
    );
    const start = performance.now();
    const counts = tagCounts(byElement);
    for (const query of ['', 'T', 'Ta', 'Tag', 'Tag 1', 'Tag 12']) {
      rankTags(many, counts, query, [], 'de');
    }
    const ranked = rankTags(many, counts, 'Tag 99', [], 'de');
    expect(ranked.map(({ tag: found }) => found.name).slice(0, 2)).toEqual(['Tag 99', 'Tag 990']);
    // Generous for slow CI machines; locally a few milliseconds.
    expect(performance.now() - start).toBeLessThan(1000);
  });
});
