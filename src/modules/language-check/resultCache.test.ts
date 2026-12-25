import { describe, expect, it } from 'vitest';
import { ResultCache } from './resultCache';

describe('results of the language check', () => {
  it('lets the oldest go beyond the limit', () => {
    const cache = new ResultCache<number>(10);
    for (let i = 0; i < 11; i += 1) {
      cache.set(`k${String(i)}`, i);
    }
    expect(cache.get('k0')).toBeUndefined();
    expect(cache.get('k1')).toBe(1);
    expect(cache.get('k10')).toBe(10);
  });

  it('keeps every result of a text longer than the limit, so that its check ends', () => {
    const cache = new ResultCache<number>(10);
    const keys = Array.from({ length: 25 }, (_, i) => `k${String(i)}`);
    let rounds = 0;
    for (let missing = keys; missing.length > 0 && rounds < 100; rounds += 1) {
      cache.reserve(keys.length);
      for (const key of missing.slice(0, 5)) {
        cache.set(key, 1);
      }
      missing = keys.filter((key) => cache.get(key) === undefined);
    }
    expect(rounds).toBe(5);
  });
});
