import { describe, expect, it } from 'vitest';
import { defaultIndentation, detectIndentation, TAB_WIDTH } from './indentation';

const four = { unit: 'spaces', size: 4 } as const;

describe('detectIndentation', () => {
  it('finds tabs', () => {
    const text = 'func main() {\n\tif x {\n\t\treturn\n\t}\n}\n';
    expect(detectIndentation(text, four)).toEqual({ unit: 'tab', size: TAB_WIDTH });
  });

  it('finds the most common step of spaces', () => {
    const two = 'a:\n  b:\n    c: 1\n  d: 2\ne: 3\n';
    expect(detectIndentation(two, four)).toEqual({ unit: 'spaces', size: 2 });
    const python = 'def f():\n    if x:\n        return 1\n    return 2\n';
    expect(detectIndentation(python, { unit: 'spaces', size: 2 })).toEqual({ unit: 'spaces', size: 4 });
  });

  it('ignores blank lines, the stars of comments and Windows line ends', () => {
    const text =
      '/**\r\n * Doc\r\n */\r\nclass A {\r\n\r\n  int x;\r\n  void f() {\r\n    g();\r\n  }\r\n}\r\n';
    expect(detectIndentation(text, four)).toEqual({ unit: 'spaces', size: 2 });
  });

  it('keeps the fallback for flat or empty files', () => {
    expect(detectIndentation('', four)).toEqual(four);
    expect(detectIndentation('a = 1\nb = 2\n', { unit: 'tab', size: 4 })).toEqual({ unit: 'tab', size: 4 });
  });

  it('decides for the majority when a file mixes tabs and spaces', () => {
    const text = 'x\n\ta\n\tb\n  c\n';
    expect(detectIndentation(text, four).unit).toBe('tab');
  });

  it('reads long files quickly', () => {
    const text = Array.from({ length: 50_000 }, (_, index) => (index % 2 ? '    x();' : 'y();')).join('\n');
    const started = performance.now();
    expect(detectIndentation(text, { unit: 'spaces', size: 2 })).toEqual(four);
    expect(performance.now() - started).toBeLessThan(200);
  });
});

describe('defaultIndentation', () => {
  it('follows the custom of the language', () => {
    expect(defaultIndentation('go')).toEqual({ unit: 'tab', size: 4 });
    expect(defaultIndentation('yaml')).toEqual({ unit: 'spaces', size: 2 });
    expect(defaultIndentation('python')).toEqual({ unit: 'spaces', size: 4 });
  });
});
