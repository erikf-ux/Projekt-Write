/** Shortcuts in the settings with the keyboard alone: the focus never gets lost. */
import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useLocale } from '@/i18n';
import { effectiveKeybindings } from '@/modules/commands/keymap';
import type { CommandDefinition, CommandId } from '@/modules/commands/types';
import { ShortcutSettings } from './ShortcutSettings';

const definition = (id: CommandId, titleKey: CommandDefinition['titleKey']): CommandDefinition => ({
  id,
  titleKey,
  category: 'view',
  isAvailable: () => true,
  run: () => undefined,
});
const commands = [
  definition('document.new', 'command.document.new'),
  definition('palette.show', 'command.palette.show'),
];
const saved = vi.fn<(next: Record<string, readonly string[]>) => void>();

function Settings({ start }: { start: Record<string, string[]> }) {
  const [overrides, setOverrides] = useState(start);
  return (
    <ShortcutSettings
      commands={commands}
      bindings={effectiveKeybindings(
        commands.map(({ id }) => id),
        overrides,
      )}
      overrides={overrides}
      platform="windows"
      onChange={(next) => {
        saved(next);
        setOverrides(next);
      }}
      onRecording={vi.fn()}
    />
  );
}

const change = (id: string) => screen.getByTestId(`shortcut-change-${id}`);
const row = (id: string) => document.querySelector<HTMLElement>(`[data-shortcut-row="${id}"]`);
const button = (id: string, name: string) =>
  [...(row(id)?.querySelectorAll('button') ?? [])].find((entry) => entry.textContent === name) as HTMLElement;

describe('ShortcutSettings', () => {
  beforeEach(() => {
    useLocale.setState({ locale: 'de' });
    saved.mockClear();
  });

  it('gives the focus back after a recording, whether it assigned or was cancelled', () => {
    render(<Settings start={{}} />);
    fireEvent.click(change('document.new'));
    fireEvent.keyDown(screen.getByTestId('shortcut-recorder'), { key: 'j', ctrlKey: true });
    expect(saved).toHaveBeenLastCalledWith({ 'document.new': ['Ctrl+J'] });
    expect(document.activeElement).toBe(change('document.new'));
    fireEvent.click(change('document.new'));
    fireEvent.keyDown(screen.getByTestId('shortcut-recorder'), { key: 'Escape' });
    expect(document.activeElement).toBe(change('document.new'));
  });

  it('moves the focus on when "Entfernen" or "Standard" switches itself off', () => {
    render(<Settings start={{}} />);
    const remove = button('document.new', 'Entfernen');
    remove.focus();
    fireEvent.click(remove);
    expect(remove).toBeDisabled();
    expect(document.activeElement).toBe(change('document.new'));
    const reset = button('document.new', 'Standard');
    reset.focus();
    fireEvent.click(reset);
    expect(reset).toBeDisabled();
    expect(document.activeElement).toBe(change('document.new'));
  });

  it('answers the question about a taken shortcut with Escape', () => {
    render(<Settings start={{}} />);
    fireEvent.click(change('document.new'));
    fireEvent.keyDown(screen.getByTestId('shortcut-recorder'), { key: 'P', ctrlKey: true, shiftKey: true });
    expect(screen.getByTestId('shortcut-conflict-question')).toBeInTheDocument();
    fireEvent.keyDown(document.activeElement as HTMLElement, { key: 'Escape' });
    expect(screen.queryByTestId('shortcut-conflict-question')).toBeNull();
    expect(saved).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(change('document.new'));
  });

  it('asks before a reset takes a shortcut from another command', () => {
    render(<Settings start={{ 'document.new': [], 'palette.show': ['Ctrl+N'] }} />);
    fireEvent.click(button('document.new', 'Standard'));
    // Until now both commands would have had Ctrl+N, and neither worked.
    expect(saved).not.toHaveBeenCalled();
    fireEvent.click(document.activeElement as HTMLElement);
    expect(saved).toHaveBeenCalledExactlyOnceWith({ 'palette.show': [] });
  });

  it('ends a recording when the search field is used', () => {
    render(<Settings start={{}} />);
    fireEvent.click(change('document.new'));
    const search = screen.getByRole('searchbox');
    search.focus();
    fireEvent.change(search, { target: { value: 'neu' } });
    expect(screen.queryByTestId('shortcut-recorder')).toBeNull();
    expect(document.activeElement).toBe(search);
  });
});
