import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useLocale } from '@/i18n';
import { TabBar } from './TabBar';

const tabs = ['a', 'b', 'c'].map((id) => ({ id, title: `Dokument ${id}` }));

function bar(active: string, onClose = vi.fn()) {
  return (
    <TabBar
      tabs={tabs}
      active={active}
      panelId={(id) => `panel-${id}`}
      onActivate={vi.fn()}
      onClose={onClose}
      onCloseOthers={vi.fn()}
      onCloseAll={vi.fn()}
      onMove={vi.fn()}
    />
  );
}

describe('TabBar', () => {
  beforeEach(() => {
    useLocale.getState().setLocale('de');
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('scrolls the active tab into view', () => {
    const shown: string[] = [];
    vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(function record(this: Element) {
      shown.push(this.id);
    });
    const { rerender } = render(bar('a'));
    rerender(bar('c'));
    expect(shown).toEqual(['pw-tab-a', 'pw-tab-c']);
  });

  it('says whether a tab was closed from the keyboard', () => {
    const onClose = vi.fn();
    render(bar('b', onClose));
    fireEvent.keyDown(screen.getByRole('tab', { name: 'Dokument b' }), { key: 'Delete' });
    expect(onClose).toHaveBeenCalledWith('b', true);
  });

  it('starts at the active tab when the focus comes back', () => {
    render(bar('b'));
    const [first, second] = screen.getAllByRole('tab');
    second?.focus();
    fireEvent.keyDown(second as HTMLElement, { key: 'ArrowLeft' });
    expect(document.activeElement).toBe(first);
    expect(first?.tabIndex).toBe(0);
    fireEvent.blur(first as HTMLElement, { relatedTarget: null });
    expect(first?.tabIndex).toBe(-1);
    expect(second?.tabIndex).toBe(0);
  });
});
