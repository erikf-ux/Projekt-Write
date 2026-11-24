import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TagSummary } from '@/types/generated/TagSummary';
import { useLocale } from '@/i18n';
import { useStructure } from './structureStore';
import { MAX_SHOWN, TagCombobox } from './TagCombobox';

function tag(id: string, name: string): TagSummary {
  return { id, name, createdAt: '2026-11-01T10:00:00Z', updatedAt: '2026-11-01T10:00:00Z' };
}

function Field({
  onPick,
  onEnterText,
  exclude = [],
}: {
  onPick: (tag: TagSummary) => void;
  onEnterText?: (text: string) => void;
  exclude?: string[];
}) {
  const [query, setQuery] = useState('');
  return (
    <TagCombobox
      label="Tag hinzufügen"
      query={query}
      onQueryChange={setQuery}
      exclude={exclude}
      onPick={onPick}
      {...(onEnterText ? { onEnterText } : {})}
      optionAttribute="data-tag-suggestion"
      inputTestId="tags-input"
      listTestId="tags-suggestions"
    />
  );
}

const options = () => screen.queryAllByRole('option').map((option) => option.textContent);

describe('TagCombobox (ADR 0032)', () => {
  beforeEach(() => {
    useLocale.getState().setLocale('de');
    useStructure.setState({
      tags: [tag('a', 'Archiv'), tag('e', 'Entwurf'), tag('i', 'Idee')],
      byElement: {
        d1: { subnetIds: [], tagIds: ['e', 'i'] },
        d2: { subnetIds: [], tagIds: ['e'] },
      },
    });
  });

  afterEach(() => {
    useStructure.setState({ tags: [], byElement: {} });
  });

  it('shows every tag with its count as soon as the field has the focus', () => {
    render(<Field onPick={vi.fn()} exclude={['a']} />);
    const input = screen.getByRole('combobox');
    expect(input.getAttribute('aria-expanded')).toBe('false');
    fireEvent.focus(input);
    expect(input.getAttribute('aria-expanded')).toBe('true');
    expect(options()).toEqual(['# Entwurf2×', '# Idee1×']);
    expect(screen.getAllByRole('option')[0]?.getAttribute('aria-label')).toBe('Entwurf, 2-mal vergeben');
  });

  it('filters while typing and picks with the arrow keys and Enter', () => {
    const onPick = vi.fn();
    render(<Field onPick={onPick} />);
    const input = screen.getByRole('combobox');
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: 'e' } });
    expect(options()).toEqual(['# Entwurf2×', '# Idee1×']);
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    const marked = screen.getAllByRole('option')[1];
    expect(marked?.getAttribute('aria-selected')).toBe('true');
    expect(input.getAttribute('aria-activedescendant')).toBe(marked?.id);
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onPick).toHaveBeenCalledWith(expect.objectContaining({ id: 'i' }));
  });

  it('takes the typed name on Enter without a marked tag, and Escape closes the list first', () => {
    const onEnterText = vi.fn();
    const outside = vi.fn();
    window.addEventListener('keydown', outside);
    render(<Field onPick={vi.fn()} onEnterText={onEnterText} />);
    const input = screen.getByRole('combobox');
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: 'Neu' } });
    expect(options()).toEqual([]);
    expect(screen.getByText('Kein passendes Tag.')).toBeTruthy();
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onEnterText).toHaveBeenCalledWith('Neu');
    outside.mockClear();
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(input.getAttribute('aria-expanded')).toBe('false');
    expect(outside).not.toHaveBeenCalled();
    // Closed: the next Escape goes on (to the dialog).
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(outside).toHaveBeenCalled();
    window.removeEventListener('keydown', outside);
  });

  it('renders a limited number of a thousand tags and says how many more there are', () => {
    useStructure.setState({
      tags: Array.from({ length: 1000 }, (_, index) => tag(`t${String(index)}`, `Tag ${String(index)}`)),
      byElement: {},
    });
    render(<Field onPick={vi.fn()} />);
    fireEvent.focus(screen.getByRole('combobox'));
    expect(screen.getAllByRole('option')).toHaveLength(MAX_SHOWN);
    expect(screen.getByText(`${String(1000 - MAX_SHOWN)} weitere – tippen grenzt ein`)).toBeTruthy();
  });
});
