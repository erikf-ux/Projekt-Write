import { describe, expect, it } from 'vitest';
import type { PrintSettings } from '@/types/generated/PrintSettings';
import type { PrintTemplate } from '@/types/generated/PrintTemplate';
import {
  cssContent,
  cssString,
  DEFAULT_PRINT_SETTINGS,
  expandText,
  localizePlaceholders,
  pageCss,
  parsePlaceholders,
  preselectedTemplate,
  templateById,
  uniqueName,
  withCopy,
  withoutTemplate,
  withTemplate,
  type PrintValues,
} from './printTemplate';

const values: PrintValues = {
  title: 'Brief an Herrn Müller',
  date: '24.11.2026',
  time: '10:15',
  library: 'Schreibtisch',
  subnet: 'Korrespondenz',
  author: 'Anna Beispiel',
};

const standard = DEFAULT_PRINT_SETTINGS.templates[0] as PrintTemplate;

function template(change: Partial<PrintTemplate>): PrintTemplate {
  return { ...structuredClone(standard), ...change };
}

describe('placeholders', () => {
  it('knows German and English names in any case', () => {
    expect(parsePlaceholders('{Titel} – {TITLE}, Seite {seite} von {Pages}')).toEqual([
      { field: 'title' },
      { text: ' – ' },
      { field: 'title' },
      { text: ', Seite ' },
      { field: 'page' },
      { text: ' von ' },
      { field: 'pages' },
    ]);
    for (const [name, field] of [
      ['Datum', 'date'],
      ['Uhrzeit', 'time'],
      ['Bibliothek', 'library'],
      ['Subnetz', 'subnet'],
      ['Autor', 'author'],
      ['author', 'author'],
      [' subnet ', 'subnet'],
    ]) {
      expect(parsePlaceholders(`{${name ?? ''}}`)).toEqual([{ field }]);
    }
  });

  it('keeps unknown names, single braces and empty text as they are', () => {
    expect(parsePlaceholders('{Kapitel} {Seite')).toEqual([{ text: '{Kapitel} {Seite' }]);
    expect(parsePlaceholders('{}')).toEqual([{ text: '{}' }]);
    expect(parsePlaceholders('')).toEqual([]);
    expect(expandText('Stand: {Kapitel}', values)).toBe('Stand: {Kapitel}');
  });

  it('writes the names in the language of the interface', () => {
    expect(localizePlaceholders('{title} – {page} / {pages}', 'de')).toBe('{Titel} – {Seite} / {Seiten}');
    expect(localizePlaceholders('{Titel}, {Autor}, {x}', 'en')).toBe('{title}, {author}, {x}');
  });

  it('fills in every value, page numbers only where known', () => {
    const text = '{Titel} | {Datum} {Uhrzeit} | {Bibliothek}/{Subnetz} | {Autor} | {Seite}/{Seiten}';
    expect(expandText(text, values, { page: 2, pages: 7 })).toBe(
      'Brief an Herrn Müller | 24.11.2026 10:15 | Schreibtisch/Korrespondenz | Anna Beispiel | 2/7',
    );
    expect(expandText(text, values)).toContain('| /');
  });
});

describe('page CSS', () => {
  it('quotes text for CSS', () => {
    expect(cssString('Sag "Hallo" \\ Welt')).toBe('"Sag \\"Hallo\\" \\\\ Welt"');
  });

  it('makes counters of the page numbers and strings of the rest', () => {
    expect(cssContent('Seite {Seite} von {Seiten}', values)).toBe(
      '"Seite " counter(page) " von " counter(pages)',
    );
    expect(cssContent('{title} "{Autor}"', values)).toBe('"Brief an Herrn Müller \\"Anna Beispiel\\""');
    expect(cssContent('', values)).toBe('""');
    expect(cssContent('{page}', values)).toBe('counter(page)');
  });

  it('declares every margin box on both edges, so the browser adds none of its own', () => {
    const css = pageCss(standard, values, true);
    for (const box of [
      'top-left',
      'top-center',
      'top-right',
      'bottom-left',
      'bottom-center',
      'bottom-right',
    ]) {
      expect(css).toContain(`@${box} {`);
    }
    expect(css).toContain('size: 210mm 297mm;');
    expect(css).toContain('margin: 20mm 20mm 20mm 20mm;');
    expect(css).toContain('@top-left { content: "Brief an Herrn Müller"');
    expect(css).toContain('@top-right { content: "24.11.2026"');
    expect(css).toContain('@bottom-center { content: counter(page) " / " counter(pages)');
    expect(css).toContain('@top-center { content: ""');
    // The line under the header, none above the footer.
    expect(css).toMatch(/@top-left \{[^}]*border-bottom: 0\.5pt solid #000/);
    expect(css).toMatch(/@bottom-center \{[^}]*border-top: none/);
    expect(css).toContain('font-size: 9pt');
    expect(css).not.toContain('tauri.localhost');
    expect(css).not.toContain(':first');
  });

  it('leaves the first page empty when asked, still declaring its boxes', () => {
    const css = pageCss(template({ firstPage: false }), values, true);
    const first = css.slice(css.indexOf('@page :first'));
    expect(first).toContain('@top-left { content: ""');
    expect(first).toContain('@bottom-center { content: ""');
    expect(first).toContain('border-bottom: none');
  });

  it('follows paper and margins', () => {
    const css = pageCss(
      template({ paper: 'letter', margins: { top: 25, right: 15, bottom: 30, left: 35 } }),
      values,
      true,
    );
    expect(css).toContain('size: 215.9mm 279.4mm;');
    expect(css).toContain('margin: 25mm 15mm 30mm 35mm;');
  });

  it('leaves the margins to the sheets without margin boxes', () => {
    expect(pageCss(template({ paper: 'a5' }), values, false)).toBe(
      '@page {\n  size: 148mm 210mm;\n  margin: 0;\n}\n',
    );
  });
});

describe('templates', () => {
  const two: PrintSettings = {
    ...DEFAULT_PRINT_SETTINGS,
    templates: [standard, template({ id: 'brief', name: 'Brief' })],
    defaultTemplate: 'brief',
    lastUsed: 'standard',
  };

  it('preselects the one used last, else the default', () => {
    expect(preselectedTemplate(two).id).toBe('standard');
    expect(preselectedTemplate({ ...two, lastUsed: null }).id).toBe('brief');
    expect(templateById(two, 'weg').id).toBe('brief');
  });

  it('duplicates with a free name and a new id, right after the original', () => {
    const next = withCopy(two, standard, 'Standard');
    expect(next.templates.map((entry) => entry.name)).toEqual(['Standard', 'Standard 2', 'Brief']);
    const copy = next.templates[1];
    expect(copy?.id).not.toBe('standard');
    expect(copy?.id).toMatch(/^[a-z0-9-]+$/);
    expect(copy?.header).toEqual(standard.header);
    expect(uniqueName(next, 'standard')).toBe('standard 3');
  });

  it('moves the default and forgets the last used one when they are deleted', () => {
    const next = withoutTemplate(two, 'brief');
    expect(next.templates.map((entry) => entry.id)).toEqual(['standard']);
    expect(next.defaultTemplate).toBe('standard');
    const again = withoutTemplate(two, 'standard');
    expect(again.lastUsed).toBeNull();
    expect(again.defaultTemplate).toBe('brief');
    // The last one stays.
    expect(withoutTemplate(next, 'standard')).toBe(next);
  });

  it('replaces a template by id', () => {
    const changed = withTemplate(two, template({ id: 'brief', name: 'Brief', fontSize: 12 }));
    expect(changed.templates[1]?.fontSize).toBe(12);
    expect(changed.templates[0]).toBe(standard);
  });
});
