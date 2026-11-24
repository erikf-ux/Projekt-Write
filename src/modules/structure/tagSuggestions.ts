/**
 * Suggestions of existing tags (section 13, ADR 0032): shown as soon as a
 * tag field is focused, the most used first, then by name; typing filters
 * them, names that start with the text first. Built for a thousand tags
 * and more (reference library).
 */
import type { TagSummary } from '@/types/generated/TagSummary';
import type { Placement } from './structureStore';

/** How many elements (documents and media) carry each tag. */
export function tagCounts(byElement: Readonly<Record<string, Placement>>): Map<string, number> {
  const counts = new Map<string, number>();
  for (const placement of Object.values(byElement)) {
    for (const id of placement.tagIds) {
      counts.set(id, (counts.get(id) ?? 0) + 1);
    }
  }
  return counts;
}

export interface RankedTag {
  tag: TagSummary;
  count: number;
}

/**
 * The tags to suggest for `query`, without those in `exclude`: with an
 * empty query all of them, else those whose name contains every word of
 * it. Order: names starting with the query, then the most used, then by
 * name in the interface language.
 */
export function rankTags(
  tags: readonly TagSummary[],
  counts: ReadonlyMap<string, number>,
  query: string,
  exclude: readonly string[],
  locale: string,
): RankedTag[] {
  const collator = new Intl.Collator(locale, { sensitivity: 'base', numeric: true });
  const needle = query.trim().toLocaleLowerCase(locale);
  const words = needle.split(/\s+/).filter(Boolean);
  const excluded = new Set(exclude);
  const ranked: (RankedTag & { prefix: boolean })[] = [];
  for (const tag of tags) {
    if (excluded.has(tag.id)) {
      continue;
    }
    const name = tag.name.toLocaleLowerCase(locale);
    if (!words.every((word) => name.includes(word))) {
      continue;
    }
    ranked.push({ tag, count: counts.get(tag.id) ?? 0, prefix: needle !== '' && name.startsWith(needle) });
  }
  ranked.sort(
    (a, b) =>
      Number(b.prefix) - Number(a.prefix) || b.count - a.count || collator.compare(a.tag.name, b.tag.name),
  );
  return ranked.map(({ tag, count }) => ({ tag, count }));
}
