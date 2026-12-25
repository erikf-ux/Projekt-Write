/**
 * What marked or Tiptap would leave out or misread without a word. The
 * round-trip probe reads both sides with the same parser, so these cases
 * compare the saved text itself (section 10: "Kann er es nicht, öffnet es in
 * der Quelltextansicht und nennt den Grund.").
 */
import { describe, expect, it } from 'vitest';
import { markdownFormat } from '../formats';
import { lostWord } from './probe';

/** The text saved after opening `markdown`, or why it opens in the source view. */
function saved(markdown: string): unknown {
  const opened = markdownFormat.open(markdown);
  return opened.view === 'rich'
    ? markdownFormat.serialize(opened.content, opened.frontMatter)
    : opened.issues;
}

describe('reading Markdown', () => {
  it('keeps the address of a reference link in a task', () => {
    expect(saved('- [ ] Siehe [Seite][1]\n  - [x] und [Seite][1]\n\n[1]: https://example.org\n')).toBe(
      '- [ ] Siehe [Seite](https://example.org)\n  - [x] und [Seite](https://example.org)\n',
    );
  });

  it('keeps tasks with blank lines between them in one list', () => {
    expect(saved('- [ ] Milch\n\n- [x] Brot\n\n- [ ] Käse\n')).toBe('- [ ] Milch\n- [x] Brot\n- [ ] Käse\n');
  });

  it('keeps every line of a task between other items', () => {
    expect(saved('- [ ] Milch\n  und Butter\n- Brot\n')).toBe('- [ ] Milch\n  und Butter\n\n* Brot\n');
  });

  it('opens a table with more cells than columns in the source view and names what would go', () => {
    expect(saved('| A | B |\n| --- | --- |\n| 1 | 2 | drei |\n')).toEqual([{ kind: 'lost', text: 'drei' }]);
  });

  it('leaves rows that are no table as text', () => {
    expect(saved('| abc | def |\n| --- |\n| ghi |\n')).toBe('| abc | def |\n| \\--- |\n| ghi |\n');
  });

  it('keeps comments and addresses no link uses, also with the same label', () => {
    const text =
      '[//]: # (Notiz eins)\n\nText\n\n[//]: # (Notiz zwei)\n\n[Quelle]: https://example.org "Titel"\n';
    expect(saved(text)).toBe(text);
    expect(saved('[Quelle]\n\n[Quelle]: https://example.org\n')).toBe('[Quelle](https://example.org)\n');
  });

  it('keeps an address that only a footnote uses', () => {
    const text = 'Text[^1].\n\n[^1]: Siehe [Quelle].\n\n[Quelle]: https://example.org\n';
    expect(saved(text)).toBe(text);
  });

  it('keeps a footnote together whose second line is not indented', () => {
    const text = 'Text[^1].\n\n[^1]: Eine Fußnote\nüber zwei Zeilen.\n\nNormal.\n';
    expect(saved(text)).toBe(text);
    // Something else begins: no part of the footnote.
    expect(saved('[^1]: Eine\n- Liste\n')).toBe('[^1]: Eine\n\n- Liste\n');
    expect(saved('[^1]: Eine\n[^2]: Zwei\n')).toBe('[^1]: Eine\n\n[^2]: Zwei\n');
  });

  it('reads bold and italic behind code that ends with a backslash', () => {
    const opened = markdownFormat.open('Ordner `C:\\` und **fett** und `x`.\n');
    expect(JSON.stringify(opened)).toContain('{"type":"text","text":"fett","marks":[{"type":"bold"}]}');
    expect(saved('Ordner `C:\\` und **fett** und `x`.\n')).toBe('Ordner `C:\\` und **fett** und `x`.\n');
    // Outside code a backslash still escapes.
    expect(saved('Kein \\`Code\\` und \\*nicht kursiv\\*.\n')).toBe(
      'Kein \\`Code\\` und \\*nicht kursiv\\*.\n',
    );
  });

  it('reads a code block with a space before its fence, as below a numbered item', () => {
    expect(saved('1. Eins\n\n    ```js\n    x\n    ```\n2. Zwei\n')).toBe(
      '1. Eins\n   ```js\n   x\n   ```\n2. Zwei\n',
    );
  });

  it('reads an empty quote and a formatting inside the same formatting', () => {
    expect(saved('>\n\nText\n')).toBe('> &nbsp;\n\nText\n');
    expect(saved('**Achtung: __wichtig__ hier**\n')).toBe('**Achtung: wichtig hier**\n');
  });

  it('leaves code with [^…]( in it alone', () => {
    const text = "Suche `'[^a-z](x)'` im Text.\n";
    expect(saved(text)).toBe(text);
  });
});

describe('lostWord', () => {
  it('names the first word that is missing', () => {
    expect(lostWord('eins zwei zwei', 'eins zwei')).toBe('zwei');
    expect(lostWord('eins zwei', 'zwei eins drei')).toBeNull();
  });

  it('knows what the allowed normalizations leave out', () => {
    expect(lostWord('1. a\n1. b\n', '1. a\n2. b\n')).toBeNull();
    expect(lostWord('[a][x]\n\n[x]: https://e.org\n', '[a](https://e.org)\n')).toBeNull();
    expect(lostWord('a<br>b &copy; &#228;', 'a  \nb © ä')).toBeNull();
    expect(lostWord('<img src="a.png" alt="Bild">', '![Bild](a.png)')).toBeNull();
    expect(lostWord('- [X] a', '- [x] a')).toBeNull();
    expect(lostWord('[https://e.org](https://e.org)', '<https://e.org>')).toBeNull();
    expect(lostWord('[a@e.org](mailto:a@e.org)', '<a@e.org>')).toBeNull();
  });
});
