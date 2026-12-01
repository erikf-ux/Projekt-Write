/**
 * Module names must differ in more than letter case: Windows and macOS
 * ignore case, so `./EditorMenu` would find `editorMenu.ts` there while
 * Linux finds `EditorMenu.tsx` (CI run 128).
 */
import { describe, expect, it } from 'vitest';

// Only the names are needed; nothing is imported.
const files = Object.keys(import.meta.glob('/src/**/*.{ts,tsx,js,jsx,mts,mjs}'));

describe('file names', () => {
  it('has no two modules whose import paths differ only in letter case', () => {
    expect(files.length).toBeGreaterThan(100);
    const seen = new Map<string, string>();
    const clashes: string[] = [];
    for (const file of files) {
      // The import path: without extension (`.test` stays part of it).
      const key = file.replace(/\.[^./]+$/, '').toLowerCase();
      const other = seen.get(key);
      if (other !== undefined) {
        clashes.push(`${other} ↔ ${file}`);
      } else {
        seen.set(key, file);
      }
    }
    expect(clashes).toEqual([]);
  });
});
