import { describe, expect, it } from 'vitest';
import type { MediaSummary } from '@/types/generated/MediaSummary';
import { mediaColumns, mediaFromColumns } from './mediaColumns';

function medium(id: string, extra: Partial<MediaSummary> = {}): MediaSummary {
  return {
    id,
    kind: 'image',
    mimeType: 'image/png',
    title: `Bild ${id}`,
    description: '',
    originalName: `${id}.png`,
    importFolder: null,
    sizeBytes: 42,
    width: 640,
    height: 480,
    pageCount: null,
    createdAt: '2026-12-01T10:00:00.000Z',
    updatedAt: '2026-12-02T10:00:00.000Z',
    favoritedAt: null,
    lastOpenedAt: null,
    archivedAt: null,
    deletedAt: null,
    ...extra,
  };
}

describe('media columns (Phase 22)', () => {
  it('turns the answer field by field into one object per medium and back', () => {
    const media = [
      medium('a', { importFolder: 'Urlaub', favoritedAt: '2026-12-03T10:00:00.000Z' }),
      medium('b', { kind: 'pdf', mimeType: 'application/pdf', width: null, height: null, pageCount: 3 }),
    ];
    const columns = mediaColumns(media);
    expect(columns.pageCount).toEqual([null, 3]);
    expect(mediaFromColumns(columns)).toEqual(media);
    expect(mediaFromColumns(mediaColumns([]))).toEqual([]);
  });

  it('leaves out a medium whose fields fall short', () => {
    const columns = mediaColumns([medium('a'), medium('b')]);
    columns.kind.pop();
    expect(mediaFromColumns(columns).map((entry) => entry.id)).toEqual(['a']);
  });
});
