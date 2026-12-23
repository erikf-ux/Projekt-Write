import { describe, expect, it } from 'vitest';
import { contrastRatio, MIN_TEXT_CONTRAST } from '@/modules/themes/contrast';
import { themes, type ThemeName } from '@/modules/themes/tokens';
import { COMPLETION_ICONS, SYNTAX_TOKENS } from './theme';

// ADR 0044, decision 9: syntax colours reach 4.5:1 in both base designs.
// The code editor draws no tint behind the text, so the surface is the background.
describe.each(Object.keys(themes) as ThemeName[])('code colours in the %s theme', (name) => {
  const tokens = themes[name];

  it.each(SYNTAX_TOKENS)('%s reaches 4.5:1 on the surface', (token) => {
    expect(contrastRatio(tokens[token], tokens.surface)).toBeGreaterThanOrEqual(MIN_TEXT_CONTRAST);
  });

  it('keeps text and line numbers readable', () => {
    expect(contrastRatio(tokens.text, tokens.surface)).toBeGreaterThanOrEqual(MIN_TEXT_CONTRAST);
    expect(contrastRatio(tokens.textMuted, tokens.surface)).toBeGreaterThanOrEqual(MIN_TEXT_CONTRAST);
  });
});

// F-78: every completion mark is drawn from the code font itself.
describe('completion marks', () => {
  it.each([
    'function',
    'method',
    'class',
    'interface',
    'variable',
    'constant',
    'type',
    'enum',
    'property',
    'keyword',
    'namespace',
    'text',
  ])('replaces the mark of %s with Latin letters', (type) => {
    const mark = COMPLETION_ICONS[type] ?? '';
    expect(mark).not.toBe('');
    expect(/^[\u0020-\u024f]+$/u.test(mark)).toBe(true);
  });
});
