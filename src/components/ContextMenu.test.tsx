import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ContextMenu, isContextMenuKey, tidyEntries } from './ContextMenu';
import { Dialog } from './Dialog';
import { closeMenus } from './layers';

describe('ContextMenu groups and submenus (ADR 0032)', () => {
  it('skips separators, marks switched items and drops empty groups', () => {
    const entries = tidyEntries([
      { id: 's0', separator: true },
      { id: 'cut', label: 'Ausschneiden', onSelect: vi.fn() },
      { id: 's1', separator: true },
      { id: 's2', separator: true },
      { id: 'bold', label: 'Fett', checked: true, onSelect: vi.fn() },
      { id: 's3', separator: true },
    ]);
    expect(entries.map((entry) => entry.id)).toEqual(['cut', 's1', 'bold']);
    render(<ContextMenu x={0} y={0} label="Bearbeiten" onClose={vi.fn()} items={entries} />);
    const cut = screen.getByRole('menuitem');
    const bold = screen.getByRole('menuitemcheckbox');
    expect(bold.getAttribute('aria-checked')).toBe('true');
    expect(screen.getAllByRole('separator')).toHaveLength(1);
    expect(document.activeElement).toBe(cut);
    fireEvent.keyDown(cut, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(bold);
  });

  it('opens a submenu with ArrowRight and goes back with ArrowLeft', () => {
    const heading = vi.fn();
    const onClose = vi.fn();
    render(
      <ContextMenu
        x={0}
        y={0}
        label="Bearbeiten"
        onClose={onClose}
        items={[
          { id: 'copy', label: 'Kopieren', onSelect: vi.fn() },
          {
            id: 'block',
            label: 'Absatzformat',
            onSelect: vi.fn(),
            submenu: [
              { id: 'paragraph', label: 'Normaler Text', onSelect: vi.fn() },
              { id: 'heading1', label: 'Überschrift 1', onSelect: heading },
            ],
          },
        ]}
      />,
    );
    const parent = screen.getByRole('menuitem', { name: /Absatzformat/ });
    expect(parent.getAttribute('aria-haspopup')).toBe('menu');
    fireEvent.keyDown(document.activeElement as HTMLElement, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(parent);
    fireEvent.keyDown(parent, { key: 'ArrowRight' });
    expect(parent.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByTestId('context-submenu').getAttribute('aria-label')).toBe('Absatzformat');
    expect(document.activeElement?.textContent).toContain('Normaler Text');
    fireEvent.keyDown(document.activeElement as HTMLElement, { key: 'ArrowLeft' });
    expect(screen.queryByTestId('context-submenu')).toBeNull();
    expect(document.activeElement).toBe(parent);
    fireEvent.keyDown(parent, { key: 'Enter' });
    fireEvent.keyDown(document.activeElement as HTMLElement, { key: 'ArrowDown' });
    fireEvent.keyDown(document.activeElement as HTMLElement, { key: 'Enter' });
    expect(heading).toHaveBeenCalled();
    expect(onClose).toHaveBeenCalled();
  });

  it('keeps the focus on the first item when the entries change', () => {
    const { rerender } = render(
      <ContextMenu
        x={0}
        y={0}
        label="L"
        onClose={vi.fn()}
        items={[{ id: 'searching', label: '…', onSelect: vi.fn() }]}
      />,
    );
    rerender(
      <ContextMenu
        x={0}
        y={0}
        label="L"
        onClose={vi.fn()}
        items={[
          { id: 'suggestion-0', label: 'Fenster', onSelect: vi.fn() },
          { id: 'add', label: 'Hinzufügen', onSelect: vi.fn() },
        ]}
      />,
    );
    expect(document.activeElement?.getAttribute('data-item')).toBe('suggestion-0');
  });
});

describe('ContextMenu', () => {
  it('is operated with the keyboard and returns the focus', () => {
    const trigger = document.createElement('button');
    document.body.append(trigger);
    trigger.focus();
    const open = vi.fn();
    const rename = vi.fn();
    const onClose = vi.fn();
    const { unmount } = render(
      <ContextMenu
        x={10}
        y={10}
        label="Dokument"
        onClose={onClose}
        items={[
          { id: 'open', label: 'Öffnen', onSelect: open },
          { id: 'rename', label: 'Umbenennen', shortcut: 'F2', onSelect: rename },
        ]}
      />,
    );
    const items = screen.getAllByRole('menuitem');
    expect(document.activeElement).toBe(items[0]);
    fireEvent.keyDown(items[0] as HTMLElement, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(items[1]);
    fireEvent.keyDown(items[1] as HTMLElement, { key: 'ArrowDown' });
    // Wraps around.
    expect(document.activeElement).toBe(items[0]);
    fireEvent.keyDown(items[0] as HTMLElement, { key: 'End' });
    fireEvent.keyDown(items[1] as HTMLElement, { key: 'Enter' });
    expect(rename).toHaveBeenCalled();
    expect(open).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalled();
    unmount();
    expect(document.activeElement).toBe(trigger);
    trigger.remove();
  });

  it('closes with Escape without selecting', () => {
    const onSelect = vi.fn();
    const onClose = vi.fn();
    render(
      <ContextMenu
        x={0}
        y={0}
        label="Tab"
        onClose={onClose}
        items={[{ id: 'close', label: 'Schließen', onSelect }]}
      />,
    );
    fireEvent.keyDown(screen.getByRole('menuitem'), { key: 'Escape' });
    expect(onClose).toHaveBeenCalled();
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('recognises the context menu key and Shift+F10', () => {
    expect(isContextMenuKey({ key: 'ContextMenu', shiftKey: false })).toBe(true);
    expect(isContextMenuKey({ key: 'F10', shiftKey: true })).toBe(true);
    expect(isContextMenuKey({ key: 'F10', shiftKey: false })).toBe(false);
  });
});

describe('ContextMenu and the focus', () => {
  const items = [
    { id: 'a', label: 'A', onSelect: vi.fn() },
    { id: 'b', label: 'B', onSelect: vi.fn() },
  ];
  let text: HTMLTextAreaElement;
  beforeEach(() => {
    text = document.createElement('textarea');
    document.body.append(text);
    text.focus();
  });
  afterEach(() => {
    text.remove();
  });

  it('gets the keyboard back when something behind it takes the focus late', () => {
    const onClose = vi.fn();
    render(<ContextMenu x={0} y={0} label="M" onClose={onClose} items={items} />);
    fireEvent.keyDown(document.activeElement as HTMLElement, { key: 'ArrowDown' });
    text.focus();
    expect((document.activeElement as HTMLElement).dataset['item']).toBe('b');
    expect(onClose).not.toHaveBeenCalled();
  });

  it('closes with Escape wherever the focus is', () => {
    const onClose = vi.fn();
    render(<ContextMenu x={0} y={0} label="M" onClose={onClose} items={items} />);
    (document.activeElement as HTMLElement).blur();
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('closes for a dialog that opens, which keeps the focus', () => {
    const onClose = vi.fn();
    const { unmount } = render(<ContextMenu x={0} y={0} label="M" onClose={onClose} items={items} />);
    render(
      <Dialog title="D" onClose={vi.fn()}>
        <input aria-label="Feld" autoFocus />
      </Dialog>,
    );
    expect(onClose).toHaveBeenCalled();
    unmount();
    expect(document.activeElement).toBe(screen.getByLabelText('Feld'));
  });

  it('works above a dialog that was there before', () => {
    render(
      <Dialog title="D" onClose={vi.fn()}>
        <p>Text</p>
      </Dialog>,
    );
    const onClose = vi.fn();
    const { unmount } = render(<ContextMenu x={0} y={0} label="M" onClose={onClose} items={items} />);
    expect((document.activeElement as HTMLElement).dataset['item']).toBe('a');
    expect(onClose).not.toHaveBeenCalled();
    unmount();
    expect(screen.getByRole('dialog').contains(document.activeElement)).toBe(true);
  });

  it('closes when a command from elsewhere takes over', () => {
    const onClose = vi.fn();
    render(<ContextMenu x={0} y={0} label="M" onClose={onClose} items={items} />);
    closeMenus();
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
