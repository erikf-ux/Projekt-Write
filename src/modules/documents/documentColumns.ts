/**
 * `documents_list` answers field by field (Phase 22, ADR 0042): entry `i`
 * of each field belongs to the same document. Each field name then appears
 * once instead of once per document, which halves the answer of a large
 * library. The interface works with one object per document.
 */
import type { DocumentColumns } from '@/types/generated/DocumentColumns';
import type { DocumentSummary } from '@/types/generated/DocumentSummary';

/** One object per document, in the order of the answer. */
export function documentsFromColumns(columns: DocumentColumns): DocumentSummary[] {
  const documents: DocumentSummary[] = [];
  columns.id.forEach((id, index) => {
    const format = columns.format[index];
    if (format === undefined) {
      return;
    }
    documents.push({
      id,
      title: columns.title[index] ?? '',
      format,
      sizeBytes: columns.sizeBytes[index] ?? 0,
      createdAt: columns.createdAt[index] ?? '',
      updatedAt: columns.updatedAt[index] ?? '',
      originalName: columns.originalName[index] ?? null,
      favoritedAt: columns.favoritedAt[index] ?? null,
      lastOpenedAt: columns.lastOpenedAt[index] ?? null,
      archivedAt: columns.archivedAt[index] ?? null,
      deletedAt: columns.deletedAt[index] ?? null,
    });
  });
  return documents;
}

/** The answer of `documents_list` for these documents (mocks of the tests). */
export function documentColumns(documents: readonly DocumentSummary[]): DocumentColumns {
  return {
    id: documents.map((document) => document.id),
    title: documents.map((document) => document.title),
    format: documents.map((document) => document.format),
    sizeBytes: documents.map((document) => document.sizeBytes),
    createdAt: documents.map((document) => document.createdAt),
    updatedAt: documents.map((document) => document.updatedAt),
    originalName: documents.map((document) => document.originalName),
    favoritedAt: documents.map((document) => document.favoritedAt),
    lastOpenedAt: documents.map((document) => document.lastOpenedAt),
    archivedAt: documents.map((document) => document.archivedAt),
    deletedAt: documents.map((document) => document.deletedAt),
  };
}
