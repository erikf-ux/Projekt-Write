import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useLocale } from '@/i18n';
import { Dialog } from './Dialog';

describe('Dialog', () => {
  beforeEach(() => {
    useLocale.getState().setLocale('de');
  });

  it('closes only the innermost dialog with Escape, wherever the focus is', () => {
    const outer = vi.fn();
    const inner = vi.fn();
    render(
      <Dialog title="Außen" onClose={outer}>
        <button type="button">A</button>
        <Dialog title="Innen" onClose={inner}>
          <button type="button">B</button>
        </Dialog>
      </Dialog>,
    );
    (document.activeElement as HTMLElement | null)?.blur();
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(inner).toHaveBeenCalledTimes(1);
    expect(outer).not.toHaveBeenCalled();
  });

  it('focuses itself instead of a control when it opens by itself', () => {
    render(
      <Dialog title="Test" onClose={vi.fn()} testId="panel" focusPanel>
        <button type="button">Erster</button>
      </Dialog>,
    );
    expect(document.activeElement).toBe(screen.getByTestId('panel'));
  });

  it('keeps the focus inside and returns it afterwards', () => {
    const trigger = document.createElement('button');
    document.body.append(trigger);
    trigger.focus();
    const { unmount } = render(
      <Dialog title="Test" onClose={vi.fn()}>
        <button type="button">Erster</button>
        <button type="button">Letzter</button>
      </Dialog>,
    );
    const close = screen.getByRole('button', { name: 'Schließen' });
    expect(document.activeElement).toBe(close);
    trigger.focus();
    expect(screen.getByRole('dialog').contains(document.activeElement)).toBe(true);
    unmount();
    expect(document.activeElement).toBe(trigger);
    trigger.remove();
  });

  it('gives the focus back to the control that had it when something outside takes it (F-58)', () => {
    const outside = document.createElement('button');
    document.body.append(outside);
    render(
      <Dialog title="Test" onClose={vi.fn()}>
        <button type="button">Erster</button>
        <button type="button">Zweiter</button>
      </Dialog>,
    );
    const second = screen.getByRole('button', { name: 'Zweiter' });
    second.focus();
    // As a focus call that lands a frame late, after the dialog opened.
    outside.focus();
    expect(document.activeElement).toBe(second);
    outside.remove();
  });

  it('leaves the focus in the field that took it with autoFocus', () => {
    render(
      <Dialog title="Link" onClose={vi.fn()}>
        <button type="button">Davor</button>
        <input aria-label="Adresse" autoFocus />
      </Dialog>,
    );
    expect(document.activeElement).toBe(screen.getByLabelText('Adresse'));
  });

  it('wraps Tab around at a group of radio buttons and skips what Tab does not reach', () => {
    const layout = vi.spyOn(HTMLElement.prototype, 'offsetParent', 'get').mockReturnValue(document.body);
    render(
      <Dialog title="Drucken" onClose={vi.fn()}>
        <input type="radio" name="g" aria-label="Eins" defaultChecked />
        <input type="radio" name="g" aria-label="Zwei" />
        <button type="button" tabIndex={-1}>
          Nur Maus
        </button>
      </Dialog>,
    );
    const chosen = screen.getByLabelText('Eins');
    chosen.focus();
    // The browser would leave the dialog here: the group is one stop.
    expect(fireEvent.keyDown(chosen, { key: 'Tab' })).toBe(false);
    const close = screen.getByRole('button', { name: 'Schließen' });
    expect(document.activeElement).toBe(close);
    fireEvent.keyDown(close, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(chosen);
    layout.mockRestore();
  });

  it('scrolls only its content, with the keyboard from the title too', () => {
    render(
      <Dialog title="Lang" onClose={vi.fn()} testId="panel" top={<p>Reiter</p>}>
        <p>Inhalt</p>
      </Dialog>,
    );
    const body = screen.getByTestId('dialog-body');
    expect(body.contains(screen.getByText('Inhalt'))).toBe(true);
    expect(body.contains(screen.getByText('Reiter'))).toBe(false);
    expect(body.contains(screen.getByRole('button', { name: 'Schließen' }))).toBe(false);
    fireEvent.keyDown(screen.getByRole('button', { name: 'Schließen' }), { key: 'ArrowDown' });
    expect(body.scrollTop).toBe(40);
  });

  it('leaves Escape to an input method that composes', () => {
    const onClose = vi.fn();
    render(
      <Dialog title="Test" onClose={onClose}>
        <input aria-label="Feld" />
      </Dialog>,
    );
    fireEvent.keyDown(screen.getByLabelText('Feld'), { key: 'Escape', isComposing: true });
    expect(onClose).not.toHaveBeenCalled();
  });

  it('returns the focus to the opener even when a control inside takes it with autoFocus', () => {
    const trigger = document.createElement('button');
    document.body.append(trigger);
    trigger.focus();
    const { unmount } = render(
      <Dialog title="Version" onClose={vi.fn()}>
        <input aria-label="Name" autoFocus />
      </Dialog>,
    );
    expect(screen.getByRole('dialog').contains(document.activeElement)).toBe(true);
    unmount();
    expect(document.activeElement).toBe(trigger);
    trigger.remove();
  });
});
