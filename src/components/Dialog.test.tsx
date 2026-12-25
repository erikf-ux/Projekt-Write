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
