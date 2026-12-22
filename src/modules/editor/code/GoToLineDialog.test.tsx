import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useLocale } from '@/i18n';
import { closeAllSessions } from '../session';
import { openCodeSession } from './codeSession';
import { GoToLineDialog, parseLineTarget, useGoToLine } from './GoToLineDialog';

describe('parseLineTarget', () => {
  it('reads a line and an optional column', () => {
    expect(parseLineTarget('12', 40)).toEqual({ line: 12, column: 1 });
    expect(parseLineTarget(' 12:5 ', 40)).toEqual({ line: 12, column: 5 });
    expect(parseLineTarget('12,5', 40)).toEqual({ line: 12, column: 5 });
  });

  it('refuses what is no line of the file', () => {
    for (const input of ['', '0', '41', '-1', '1.5', 'zwölf', '3:0', '3:x', '1e3']) {
      expect(parseLineTarget(input, 40), input).toBeNull();
    }
  });
});

describe('GoToLineDialog', () => {
  beforeEach(() => {
    useLocale.setState({ locale: 'de' });
  });
  afterEach(() => {
    act(() => {
      useGoToLine.getState().close();
    });
    closeAllSessions();
  });

  function openFor(text: string) {
    const session = openCodeSession({
      id: 'ext:go',
      text,
      language: 'python',
      fileName: 'a.py',
      label: 'a.py',
      editable: true,
      onChange: vi.fn(),
      onBlur: vi.fn(),
    });
    document.body.append(session.root);
    render(<GoToLineDialog />);
    act(() => {
      useGoToLine.getState().open('ext:go');
    });
    return session;
  }

  it('goes to the line on Enter and closes', () => {
    const session = openFor('a\nb\nc\nd\n');
    const input = screen.getByTestId('go-to-line-input');
    expect(screen.getByText('Zeile (1–5)')).toBeInTheDocument();
    expect(input).toHaveFocus();
    fireEvent.change(input, { target: { value: '3:2' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(screen.queryByTestId('go-to-line-dialog')).toBeNull();
    expect(session.selection()).toEqual({ anchor: 5, head: 5 });
  });

  it('names the range instead of going to a line that does not exist', () => {
    openFor('a\nb\n');
    const input = screen.getByTestId('go-to-line-input');
    fireEvent.change(input, { target: { value: '9' } });
    fireEvent.click(screen.getByTestId('go-to-line-go'));
    expect(screen.getByRole('alert')).toHaveTextContent('Bitte eine Zeile zwischen 1 und 3 angeben');
    expect(input).toHaveAttribute('aria-invalid', 'true');
    fireEvent.change(input, { target: { value: '2' } });
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
