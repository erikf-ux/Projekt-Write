/**
 * Comparing the versions of a long text (section 13): only the changes and
 * the lines around them show, the rest opens on request.
 */
import { clearMocks, mockIPC } from '@tauri-apps/api/mocks';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { useLocale } from '@/i18n';
import { HistoryDialog, useHistory } from './HistoryDialog';

const ID = '1f8a9a4e-6c39-4d6b-9b7e-6c0f5d2a1b3c';
const VERSION = '9a1b2c3d-4e5f-4a6b-8c7d-0e1f2a3b4c5d';
/** 3,000 paragraphs with an empty line between them: a book of about 200,000 words. */
const paragraphs = Array.from({ length: 3000 }, (_, index) => `Absatz ${String(index + 1)}`);
const before = `${paragraphs.join('\n\n')}\n`;

function change(...numbers: number[]): string {
  return numbers.reduce(
    (text, number) =>
      text.replace(`Absatz ${String(number)}\n`, `Absatz ${String(number)}, neu geschrieben\n`),
    before,
  );
}

/** Compares the book with `after`. */
async function compare(after: string): Promise<HTMLElement> {
  const version = {
    id: VERSION,
    documentId: ID,
    kind: 'close',
    name: null,
    format: 'md',
    sizeBytes: before.length,
    createdAt: '2026-11-05T09:00:00.000Z',
  };
  mockIPC((command) => {
    switch (command) {
      case 'document_versions':
        return [version];
      case 'document_version_text':
        return { version, text: before };
      case 'document_read':
        return { document: { id: ID, title: 'Roman', format: 'md' }, text: after, readOnly: false };
      default:
        return null;
    }
  });
  act(() => {
    useHistory.getState().open(ID);
  });
  render(<HistoryDialog />);
  await waitFor(() => {
    expect(screen.queryByTestId('history-table')).toBeTruthy();
  });
  return screen.getByTestId('history-table');
}

/** The rows as text: "Absatz 1", or "[5.795 gleiche Zeilen]" for folded ones. */
function shown(table: HTMLElement): string[] {
  return [...table.querySelectorAll('tbody tr')].map((row) => {
    const button = row.querySelector('button');
    // Without the line number and the mark of the line.
    const text = row.lastElementChild?.textContent.replace(/^\d+( |\+\+)/, '') ?? '';
    return button ? `[${button.textContent}]` : text;
  });
}

/** Thousands of rows take jsdom under a second, on a busy machine several. */
const MANY_ROWS_MS = 20_000;

describe('versions of a book', () => {
  beforeEach(() => {
    useLocale.setState({ locale: 'de' });
  });

  afterEach(() => {
    clearMocks();
    useHistory.setState({ documentId: null, naming: null });
  });

  it('shows the changed paragraph with three lines before and after it', async () => {
    const table = await compare(change(2900));
    expect(screen.getByTestId('history-counts').textContent).toBe('1 Zeile entfernt, 1 hinzugefügt');
    expect(shown(table)).toEqual([
      '[5.795 gleiche Zeilen]',
      '',
      'Absatz 2899',
      '',
      'Absatz 2900, neu geschrieben',
      '',
      'Absatz 2901',
      '',
      '[197 gleiche Zeilen]',
    ]);
    expect(within(table).getByText('Absatz 2900').closest('td')?.dataset.line).toBe('removed');
  });

  it(
    'opens a stretch of equal lines where it is, a very long one in steps',
    async () => {
      const table = await compare(change(2900));
      const [first, last] = within(table).getAllByRole('button');
      fireEvent.click(last as HTMLElement);
      expect(shown(table)).toHaveLength(8 + 197);
      expect(shown(table).slice(-2)).toEqual(['', 'Absatz 3000']);
      // The button is gone; the keyboard goes on in the comparison.
      expect(document.activeElement).toBe(screen.getByRole('region', { name: 'Vergleich' }));

      first?.focus();
      fireEvent.click(first as HTMLElement);
      expect(shown(table).slice(0, 3)).toEqual(['Absatz 1', '', 'Absatz 2']);
      expect(shown(table)[1000]).toBe('[4.795 gleiche Zeilen]');
      expect(document.activeElement?.textContent).toBe('4.795 gleiche Zeilen');
    },
    MANY_ROWS_MS,
  );

  it('goes to the next and the previous change', async () => {
    const table = await compare(change(10, 1500, 2900));
    const current = () =>
      within(table)
        .getAllByRole('row', { current: true })
        .map((row) => row.textContent);
    const position = () => screen.getByTestId('history-position').textContent;
    expect(position()).toBe('Änderung 1 von 3');
    expect(current()).toEqual([expect.stringContaining('Absatz 10, neu geschrieben')]);

    const next = screen.getByRole('button', { name: 'Nächste Änderung' });
    const previous = screen.getByRole('button', { name: 'Vorherige Änderung' });
    fireEvent.click(next);
    expect(position()).toBe('Änderung 2 von 3');
    expect(current()).toEqual([expect.stringContaining('Absatz 1500, neu geschrieben')]);
    // Around the end and back again.
    fireEvent.click(next);
    fireEvent.click(next);
    expect(position()).toBe('Änderung 1 von 3');
    fireEvent.click(previous);
    expect(position()).toBe('Änderung 3 von 3');
    expect(current()).toEqual([expect.stringContaining('Absatz 2900, neu geschrieben')]);
  });

  it(
    'shows the beginning of a text without a change and opens the rest in steps',
    async () => {
      const table = await compare(before);
      expect(shown(table)).toHaveLength(1001);
      expect(shown(table).slice(0, 3)).toEqual(['Absatz 1', '', 'Absatz 2']);
      expect(shown(table).at(-1)).toBe('[4.999 gleiche Zeilen]');
      expect(screen.queryByTestId('history-position')).toBeNull();
      // By text: looking for a role takes seconds in thousands of rows.
      expect(screen.queryByText('Nächste Änderung')).toBeNull();

      const buttons = table.querySelectorAll('button');
      expect(buttons).toHaveLength(1);
      fireEvent.click(buttons[0] as HTMLButtonElement);
      expect(shown(table)).toHaveLength(2001);
      expect(shown(table).at(-1)).toBe('[3.999 gleiche Zeilen]');
    },
    MANY_ROWS_MS,
  );
});
