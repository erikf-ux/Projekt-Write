/**
 * `media_list` answers field by field, like `documents_list` (Phase 22,
 * ADR 0042): entry `i` of each field belongs to the same medium. The
 * interface works with one object per medium.
 */
import type { MediaColumns } from '@/types/generated/MediaColumns';
import type { MediaSummary } from '@/types/generated/MediaSummary';

/** One object per medium, in the order of the answer. */
export function mediaFromColumns(columns: MediaColumns): MediaSummary[] {
  const media: MediaSummary[] = [];
  columns.id.forEach((id, index) => {
    const kind = columns.kind[index];
    if (kind === undefined) {
      return;
    }
    media.push({
      id,
      kind,
      mimeType: columns.mimeType[index] ?? '',
      title: columns.title[index] ?? '',
      description: columns.description[index] ?? '',
      originalName: columns.originalName[index] ?? '',
      importFolder: columns.importFolder[index] ?? null,
      sizeBytes: columns.sizeBytes[index] ?? 0,
      width: columns.width[index] ?? null,
      height: columns.height[index] ?? null,
      pageCount: columns.pageCount[index] ?? null,
      createdAt: columns.createdAt[index] ?? '',
      updatedAt: columns.updatedAt[index] ?? '',
      favoritedAt: columns.favoritedAt[index] ?? null,
      lastOpenedAt: columns.lastOpenedAt[index] ?? null,
      archivedAt: columns.archivedAt[index] ?? null,
      deletedAt: columns.deletedAt[index] ?? null,
    });
  });
  return media;
}

/** The answer of `media_list` for these media (mocks of the tests). */
export function mediaColumns(media: readonly MediaSummary[]): MediaColumns {
  return {
    id: media.map((medium) => medium.id),
    kind: media.map((medium) => medium.kind),
    mimeType: media.map((medium) => medium.mimeType),
    title: media.map((medium) => medium.title),
    description: media.map((medium) => medium.description),
    originalName: media.map((medium) => medium.originalName),
    importFolder: media.map((medium) => medium.importFolder),
    sizeBytes: media.map((medium) => medium.sizeBytes),
    width: media.map((medium) => medium.width),
    height: media.map((medium) => medium.height),
    pageCount: media.map((medium) => medium.pageCount),
    createdAt: media.map((medium) => medium.createdAt),
    updatedAt: media.map((medium) => medium.updatedAt),
    favoritedAt: media.map((medium) => medium.favoritedAt),
    lastOpenedAt: media.map((medium) => medium.lastOpenedAt),
    archivedAt: media.map((medium) => medium.archivedAt),
    deletedAt: media.map((medium) => medium.deletedAt),
  };
}
