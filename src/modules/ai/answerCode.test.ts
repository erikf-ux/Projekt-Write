import { describe, expect, it } from 'vitest';
import { codeOfAnswer } from './answerCode';

describe('the code of an answer', () => {
  it('is what stands between the fences', () => {
    expect(
      codeOfAnswer(
        'So geht es:\n\n```python\ndef f(x):\n    return x\n```\n\nUnd der Aufruf:\n\n~~~\nf(1)\n~~~\nFertig.',
      ),
    ).toBe('def f(x):\n    return x\n\nf(1)');
  });

  it('is the answer itself without a fence', () => {
    expect(codeOfAnswer('SELECT 1;')).toBe('SELECT 1;');
    expect(codeOfAnswer('Nimm `x` statt `y`.\n')).toBe('Nimm `x` statt `y`.\n');
    // Inline code with three backticks opens no block, an empty block holds nothing.
    expect(codeOfAnswer('```x``` ist es.\nJa.')).toBe('```x``` ist es.\nJa.');
    expect(codeOfAnswer('Nichts:\n```\n```')).toBe('Nichts:\n```\n```');
  });

  it('keeps shorter fences inside a longer one, and loses the indentation of a list', () => {
    expect(codeOfAnswer('````md\n```js\n1\n```\n````')).toBe('```js\n1\n```');
    expect(codeOfAnswer('1. Zuerst:\n   ```js\n   if (a) {\n     b();\n   }\n   ```\n2. Dann.')).toBe(
      'if (a) {\n  b();\n}',
    );
  });

  it('reads line ends of Windows and an answer that was cut off', () => {
    expect(codeOfAnswer('Hier:\r\n```js\r\na();\r\nb();')).toBe('a();\nb();');
  });
});
