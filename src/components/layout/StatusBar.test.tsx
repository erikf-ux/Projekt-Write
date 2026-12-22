import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useLocale } from '@/i18n';
import { StatusBar } from './StatusBar';

const external = {
  folder: 'C:\\Projekte',
  encoding: 'utf8' as const,
  lineEnding: 'lf' as const,
  textFile: true,
  fileReadOnly: false,
  unsaved: false,
  onEncoding: vi.fn(),
  onLineEnding: vi.fn(),
};

type CodeProp = NonNullable<Parameters<typeof StatusBar>[0]['code']>;

function bar(code: CodeProp | null) {
  return render(
    <StatusBar
      library={null}
      saveState="saved"
      format="txt"
      view="plain"
      zoom={1}
      conflicts={0}
      statistics={null}
      external={external}
      code={code}
      onShowStatistics={vi.fn()}
      onRetrySave={vi.fn()}
      onResetZoom={vi.fn()}
      onShowConflicts={vi.fn()}
    />,
  );
}

describe('StatusBar with a code file (ADR 0044)', () => {
  beforeEach(() => {
    useLocale.setState({ locale: 'de' });
  });

  it('shows position, selection, indentation and language instead of "Text"', () => {
    const onGoToLine = vi.fn();
    bar({
      language: 'Python',
      status: {
        line: 12,
        column: 5,
        selected: 7,
        indentation: { unit: 'spaces', size: 4 },
        wrap: false,
      },
      onGoToLine,
    });
    expect(screen.getByTestId('status-code-position')).toHaveTextContent('Z. 12, Sp. 5 (7 ausgewählt)');
    expect(screen.getByTestId('status-code-indentation')).toHaveTextContent('Leerzeichen: 4');
    expect(screen.getByTestId('status-code-language')).toHaveTextContent('Python');
    expect(screen.queryByText('Text')).toBeNull();
    fireEvent.click(screen.getByTestId('status-code-position'));
    expect(onGoToLine).toHaveBeenCalledTimes(1);
  });

  it('names tabs and keeps encoding and line endings', () => {
    bar({
      language: 'Go',
      status: { line: 1, column: 1, selected: 0, indentation: { unit: 'tab', size: 4 }, wrap: false },
      onGoToLine: vi.fn(),
    });
    expect(screen.getByTestId('status-code-indentation')).toHaveTextContent('Tabulatorgröße: 4');
    expect(screen.getByTestId('status-code-position')).toHaveTextContent('Z. 1, Sp. 1');
    expect(screen.getByTestId('status-encoding')).toBeInTheDocument();
    expect(screen.getByTestId('status-line-ending')).toBeInTheDocument();
  });

  it('shows the format for text documents', () => {
    bar(null);
    expect(screen.queryByTestId('status-code-position')).toBeNull();
    expect(screen.getByText('Text')).toBeInTheDocument();
  });
});
