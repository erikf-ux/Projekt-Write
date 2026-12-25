/** Second review: files that opened as rich text before the fixes of phase 24. */
import { describe, expect, it } from 'vitest';
import { parseMarkdown, serializeMarkdown } from './adapter';
import { probeMarkdown } from './probe';

const save = (markdown: string) => serializeMarkdown(parseMarkdown(markdown));

describe('link definitions that are in use', () => {
  it.each([
    ['a reference before a colon', 'Siehe [Handbuch]:\n\n- a\n\n[Handbuch]: https://a.de\n'],
    ['an item that begins with one', '* Neu\n* [`axum`]: ein Rahmen\n\n[`axum`]: https://a.de\n'],
    [
      'a changelog that defines the same number twice',
      '# 2\n\n- A ([#1])\n\n[#1]: https://a.de/1\n\n# 1\n\n- B ([#1])\n\n[#1]: https://b.de/1\n',
    ],
  ])('%s opens as rich text', (_name, markdown) => {
    expect(probeMarkdown(markdown).issues).toEqual([]);
  });

  it('an unused definition stays beside a link with the same text', () => {
    const markdown = '[Haus](https://b.de)\n\n[Haus]: https://a.de\n';
    expect(save(markdown)).toBe(markdown);
  });

  it('is written once, not as a link and as a definition', () => {
    expect(save('Siehe [Handbuch]: gut.\n\n[Handbuch]: https://a.de\n')).toBe(
      'Siehe [Handbuch](https://a.de): gut.\n',
    );
  });
});

describe('an address as the text of its own link', () => {
  it.each([
    // The Contributor Covenant, the usual CODE_OF_CONDUCT.md.
    ['by reference', 'Quelle: [https://x.de/faq][FAQ].\n\n[FAQ]: https://x.de/faq\n'],
    ['with an escaped underscore', '[https://x.de/a\\_b](https://x.de/a_b)\n'],
    ['with an entity', '[https://x.de/?a=1&amp;c=2](https://x.de/?a=1&c=2)\n'],
    ['a mail address by reference', '[a@b.de][m]\n\n[m]: mailto:a@b.de\n'],
  ])('%s is no lost word', (_name, markdown) => {
    expect(probeMarkdown(markdown).issues).toEqual([]);
  });
});

describe('a definition kept as a raw block', () => {
  it('does not make a link of brackets typed later', () => {
    const opened = parseMarkdown('Text\n\n[Ticket]: https://a.de\n');
    const first = opened.body.content?.[0];
    if (first) first.content = [{ type: 'text', text: 'Text [Ticket] offen' }];
    const again = parseMarkdown(serializeMarkdown(opened));
    expect(again.body.content?.[0]?.content?.map((node) => node.text).join('')).toBe('Text [Ticket] offen');
  });
});

describe('many comments', () => {
  // `[//]: # (…)` is one label, defined again and again.
  const comments = (count: number) => 'Text\n\n[//]: # (Notiz)\n\n'.repeat(count);

  it('reading them takes time in proportion to their number', () => {
    const time = (count: number) => {
      const start = performance.now();
      parseMarkdown(comments(count));
      return performance.now() - start;
    };
    time(200);
    const times = [500, 1000, 2000].map(time);
    expect(times[2], times.map(Math.round).join(', ')).toBeLessThan(1000);
  }, 60000);
});
