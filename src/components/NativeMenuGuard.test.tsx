import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { keepsNativeMenu, NativeMenuGuard } from './NativeMenuGuard';

describe('the native context menu (ADR 0032)', () => {
  it('stays only in plain text fields', () => {
    const field = (type: string) => Object.assign(document.createElement('input'), { type });
    expect(keepsNativeMenu(field('text'))).toBe(true);
    expect(keepsNativeMenu(field('search'))).toBe(true);
    expect(keepsNativeMenu(document.createElement('textarea'))).toBe(true);
    expect(keepsNativeMenu(field('checkbox'))).toBe(false);
    expect(keepsNativeMenu(field('range'))).toBe(false);
    expect(keepsNativeMenu(document.createElement('button'))).toBe(false);
    expect(keepsNativeMenu(document.createElement('a'))).toBe(false);
    expect(keepsNativeMenu(null)).toBe(false);
  });

  it('is suppressed elsewhere, and selected text gets "Kopieren"', () => {
    render(<NativeMenuGuard />);
    const button = document.createElement('button');
    document.body.append(button);
    const plain = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
    button.dispatchEvent(plain);
    expect(plain.defaultPrevented).toBe(true);
    expect(screen.queryByTestId('context-menu')).toBeNull();

    const input = document.createElement('input');
    document.body.append(input);
    const inField = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
    input.dispatchEvent(inField);
    expect(inField.defaultPrevented).toBe(false);

    const paragraph = document.createElement('p');
    paragraph.textContent = 'Ein Satz zum Kopieren.';
    document.body.append(paragraph);
    window.getSelection()?.selectAllChildren(paragraph);
    fireEvent.contextMenu(paragraph);
    expect(screen.getByTestId('context-menu').getAttribute('aria-label')).toBe('Text');
    expect(screen.getByRole('menuitem').getAttribute('data-item')).toBe('copy');
    button.remove();
    input.remove();
    paragraph.remove();
  });
});
