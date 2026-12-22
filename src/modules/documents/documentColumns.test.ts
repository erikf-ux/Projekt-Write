import { describe, expect, it } from 'vitest';
import type { DocumentSummary } from '@/types/generated/DocumentSummary';
import { documentColumns, documentsFromColumns } from './documentColumns';

function summary(id: string, extra: Partial<DocumentSummary> = {}): DocumentSummary {
  return {
    id,
    title: `Titel ${id}`,
    format: 'md',
    sizeBytes: 12,
    createdAt: '2026-12-01T10:00:00.000Z',
    updatedAt: '2026-12-02T10:00:00.000Z',
    originalName: null,
    favoritedAt: null,
    lastOpenedAt: null,
    archivedAt: null,
    deletedAt: null,
    ...extra,
  };
}

describe('document columns (Phase 22)', () => {
  it('turns the answer field by field into one object per document and back', () => {
    const documents = [
      summary('a', { favoritedAt: '2026-12-03T10:00:00.000Z', originalName: 'a.md' }),
      summary('b', { format: 'pwrite', sizeBytes: 0, archivedAt: '2026-12-04T10:00:00.000Z' }),
    ];
    const columns = documentColumns(documents);
    expect(columns.id).toEqual(['a', 'b']);
    expect(columns.favoritedAt).toEqual(['2026-12-03T10:00:00.000Z', null]);
    expect(documentsFromColumns(columns)).toEqual(documents);
    expect(documentsFromColumns(documentColumns([]))).toEqual([]);
  });

  it('leaves out a document whose fields fall short', () => {
    const columns = documentColumns([summary('a'), summary('b')]);
    columns.format.pop();
    expect(documentsFromColumns(columns).map((document) => document.id)).toEqual(['a']);
  });
});
