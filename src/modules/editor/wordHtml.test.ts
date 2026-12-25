/** Lists of Word as real lists: bullets, numbers, levels, headings (section 12). */
import { describe, expect, it } from 'vitest';
import { wordLists } from './wordHtml';

/** A list paragraph as Word 2016 to 365 writes it. */
function item(
  text: string,
  marker: string,
  list = 'l0 level1 lfo1',
  tag = 'p class=MsoListParagraph',
): string {
  const name = tag.split(' ')[0] ?? 'p';
  return (
    `<${tag} style='margin-left:36.0pt;text-indent:-18.0pt;mso-list:${list}'><![if !supportLists]>` +
    `<span style='font-family:Symbol;mso-fareast-font-family:Symbol'><span style='mso-list:Ignore'>${marker}` +
    `<span style='font:7.0pt "Times New Roman"'>&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; </span></span></span>` +
    `<![endif]>${text}<o:p></o:p></${name}>\n`
  );
}

function word(body: string): string {
  return (
    `<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word">` +
    `<head><meta name=Generator content="Microsoft Word 15"><style>p.MsoNormal {margin:0cm;}</style></head>` +
    `<body lang=DE><!--StartFragment-->\n${body}<!--EndFragment--></body></html>`
  );
}

/** The lists as an outline: one line per item, indented by its depth. */
function outline(html: string): string[] {
  const { body } = new DOMParser().parseFromString(wordLists(html), 'text/html');
  const lines: string[] = [];
  const visit = (parent: Element, depth: number): void => {
    for (const child of parent.children) {
      const indent = '  '.repeat(depth);
      if (child.tagName === 'UL' || child.tagName === 'OL') {
        const start = Number(child.getAttribute('start') ?? 1);
        const type = child.getAttribute('type') ?? '1';
        [...child.children].forEach((entry, index) => {
          const sign = child.tagName === 'UL' ? '-' : `${type === '1' ? '' : type}${String(start + index)}.`;
          lines.push(`${indent}${sign} ${entry.querySelector(':scope > p')?.textContent ?? ''}`);
          visit(entry, depth + 1);
        });
      } else if (depth === 0 && child.textContent.trim() !== '') {
        lines.push(`${child.tagName.toLowerCase()} ${child.textContent}`);
      }
    }
  };
  visit(body, 0);
  return lines;
}

describe('lists of Word', () => {
  it('reads bullets, whatever sign they have', () => {
    expect(outline(word(item('Milch', '·') + item('Brot', '·')))).toEqual(['- Milch', '- Brot']);
    for (const sign of ['o', '§', '–', '•', '']) {
      expect(outline(word(item('Milch', sign)))).toEqual(['- Milch']);
    }
  });

  it('reads numbers and goes on counting where Word does', () => {
    expect(outline(word(item('Teig', '1.') + item('Backen', '2.')))).toEqual(['1. Teig', '2. Backen']);
    expect(outline(word(item('Teig', '3)') + item('Backen', '4)')))).toEqual(['3. Teig', '4. Backen']);
  });

  it('takes the last number of 1.2 and the text of a sign with words', () => {
    const html = word(
      item('Eins', '1.') + item('Zwei', '1.1.', 'l0 level2 lfo1') + item('Drei', '1.2.', 'l0 level2 lfo1'),
    );
    expect(outline(html)).toEqual(['1. Eins', '  1. Zwei', '  2. Drei']);
    expect(outline(word(item('Geltung', '§ 1')))).toEqual(['- § 1 Geltung']);
  });

  it('keeps letters and Roman numerals', () => {
    expect(outline(word(item('Teig', 'a)') + item('Backen', 'b)')))).toEqual(['a1. Teig', 'a2. Backen']);
    expect(outline(word(item('Teig', 'I.') + item('Backen', 'II.')))).toEqual(['I1. Teig', 'I2. Backen']);
    expect(outline(word(item('Backen', 'B.')))).toEqual(['A2. Backen']);
    expect(outline(word(item('Teig', 'iv.') + item('Backen', 'v.')))).toEqual(['i4. Teig', 'i5. Backen']);
  });

  it('nests by level, back to any level', () => {
    const html = word(
      item('Einkauf', '1.') +
        item('Obst', 'a)', 'l0 level2 lfo1') +
        item('Äpfel', '·', 'l0 level3 lfo1') +
        item('Birnen', '·', 'l0 level3 lfo1') +
        item('Gemüse', 'b)', 'l0 level2 lfo1') +
        item('Kochen', '2.'),
    );
    expect(outline(html)).toEqual([
      '1. Einkauf',
      '  a1. Obst',
      '    - Äpfel',
      '    - Birnen',
      '  a2. Gemüse',
      '2. Kochen',
    ]);
  });

  it('starts at the outer level when only the inner items were copied', () => {
    const html = word(item('Obst', 'o', 'l0 level2 lfo1') + item('Kochen', '·'));
    expect(outline(html)).toEqual(['- Obst', '- Kochen']);
  });

  it('separates two lists, by a paragraph or by the list Word counts', () => {
    const text = '<p class=MsoNormal>Dann:<o:p></o:p></p>\n';
    expect(outline(word(item('eins', '·') + text + item('zwei', '·')))).toEqual([
      '- eins',
      'p Dann:',
      '- zwei',
    ]);
    expect(outline(word(item('eins', '1.') + item('neu', '1.', 'l1 level1 lfo2')))).toEqual([
      '1. eins',
      '1. neu',
    ]);
    expect(outline(word(item('eins', '1.') + item('Punkt', '·', 'l1 level1 lfo2')))).toEqual([
      '1. eins',
      '- Punkt',
    ]);
  });

  it('keeps the number of a heading as text and drops a sign', () => {
    const html = word(
      item('Methode', '1.2', 'l0 level2 lfo1', 'h2') + item('Ergebnis', '·', 'l1 level1 lfo2', 'h3'),
    );
    expect(outline(html)).toEqual(['h2 1.2 Methode', 'h3 Ergebnis']);
  });

  it('keeps the formatting inside an item', () => {
    const html = wordLists(word(item('Ein <b>fettes</b> Wort', '·')));
    expect(html).toContain('<li><p>');
    expect(html).toContain('Ein <b>fettes</b> Wort');
    expect(html).not.toContain('·');
    expect(html).not.toContain('&nbsp;');
  });

  it('leaves other HTML as it is', () => {
    const html = '<ul><li>Milch</li></ul><p style="mso-list:none">1. Text</p>';
    expect(wordLists(html)).toBe(html);
  });
});
