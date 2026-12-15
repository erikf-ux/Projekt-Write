/**
 * The rich text of the reference library (Phase 19, ADR 0039, decision 5):
 * `src-tauri/tests/reference_library.rs` pins what the generator writes in
 * `tests/fixtures/reference-pwrite.json`. Every document must pass the check
 * the app runs when it opens a `.pwrite` file (the editor's schema), or the
 * reference library would measure documents the editor refuses.
 */
import type { JSONContent } from '@tiptap/core';
import { describe, expect, it } from 'vitest';
import sample from '../../../tests/fixtures/reference-pwrite.json';
import { pwriteContent } from './formats';

const documents = sample as JSONContent[];

describe('Rich text of the reference library', () => {
  it('has a sample of the generator', () => {
    expect(documents.length).toBe(60);
  });

  it('would notice content the editor refuses', () => {
    const table = { type: 'table', content: [{ type: 'paragraph' }] };
    expect(pwriteContent(JSON.stringify({ type: 'doc', content: [table] }))).toBeNull();
  });

  it.each(documents.map((content, index) => ({ index, content })))(
    'document $index fits the editor schema',
    ({ content }) => {
      expect(pwriteContent(JSON.stringify(content))).not.toBeNull();
    },
  );
});
