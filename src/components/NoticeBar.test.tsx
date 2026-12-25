import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useLocale } from '@/i18n';
import { useUi, type Notice } from '@/modules/settings/uiStore';
import { NoticeBar } from './NoticeBar';

const info: Notice = { tone: 'info', key: 'status.saved' };
const error: Notice = { tone: 'error', key: 'status.saveError' };

describe('NoticeBar', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    useLocale.setState({ locale: 'de' });
  });
  afterEach(() => {
    vi.useRealTimers();
    useUi.setState({ notice: null, coveredError: null });
  });

  it('has its region for screen readers before the first notice', () => {
    const { rerender } = render(<NoticeBar notice={null} onClose={vi.fn()} />);
    const region = screen.getByRole('status');
    rerender(<NoticeBar notice={info} onClose={vi.fn()} />);
    expect(screen.getByRole('status')).toBe(region);
    expect(region).toHaveTextContent('Gespeichert');
    rerender(<NoticeBar notice={error} onClose={vi.fn()} />);
    expect(screen.getByRole('alert')).toHaveTextContent('Fehler beim Speichern');
  });

  it('stays while the mouse or the focus is on it', () => {
    const onClose = vi.fn();
    render(<NoticeBar notice={info} onClose={onClose} />);
    act(() => {
      screen.getByRole('button').focus();
    });
    act(() => {
      vi.advanceTimersByTime(20_000);
    });
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.blur(screen.getByRole('button'));
    act(() => {
      vi.advanceTimersByTime(6000);
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('comes back to an error that an information covered', () => {
    const { showNotice } = useUi.getState();
    showNotice(error);
    showNotice(info);
    showNotice({ ...info });
    expect(useUi.getState().notice?.tone).toBe('info');
    showNotice(null);
    expect(useUi.getState().notice).toBe(error);
    showNotice(null);
    expect(useUi.getState().notice).toBeNull();
  });
});
