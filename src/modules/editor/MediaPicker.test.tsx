/** The list of "Bild einfügen …" and "PDF-Verweis einfügen …". */
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { useLocale } from '@/i18n';
import { useMedia } from '@/modules/media/mediaStore';
import type { MediaSummary } from '@/types/generated/MediaSummary';
import { MediaPicker, useMediaPicker } from './MediaPicker';

const pdf = {
  id: '1f8a9a4e-6c39-4d6b-9b7e-6c0f5d2a1b3c',
  kind: 'pdf',
  title: 'Grundriss',
  mimeType: 'application/pdf',
  pageCount: 1,
  archivedAt: null,
  deletedAt: null,
} as MediaSummary;

beforeEach(() => {
  useLocale.setState({ locale: 'de' });
  useMedia.setState({ media: [pdf], thumbnailVersion: {} });
  act(() => {
    useMediaPicker.getState().open('tab', 'pdf');
  });
});

afterEach(() => {
  act(() => {
    useMediaPicker.getState().close();
  });
});

describe('media picker', () => {
  it('shows the icon of a PDF without a preview, and the preview once it exists', () => {
    render(<MediaPicker />);
    const row = screen.getByRole('option', { name: /Grundriss/ });
    const image = row.querySelector('img');
    expect(image).not.toBeNull();
    if (image) {
      fireEvent.error(image);
    }
    expect(row.querySelector('img')).toBeNull();
    expect(row.querySelector('svg')).not.toBeNull();
    act(() => {
      useMedia.setState({ thumbnailVersion: { [pdf.id]: 1 } });
    });
    expect(row.querySelector('img')).not.toBeNull();
  });

  it('counts one page as one', () => {
    render(<MediaPicker />);
    expect(screen.getByRole('option', { name: /Grundriss/ }).textContent).toContain('1 Seite');
    expect(screen.getByRole('option', { name: /Grundriss/ }).textContent).not.toContain('Seiten');
  });
});
