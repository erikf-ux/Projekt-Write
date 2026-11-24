/**
 * Print templates (Phase 15, ADR 0030): placeholders in header and footer,
 * their values, and the page CSS made from a template.
 *
 * * Placeholders are names in braces, in German or English and in any
 *   case: `{Titel}` = `{title}`, `{Seite}` = `{page}`, `{Seiten}` =
 *   `{pages}`, `{Datum}`, `{Uhrzeit}`, `{Bibliothek}`, `{Subnetz}`,
 *   `{Autor}`. Anything else in braces stays as it is typed.
 * * Engines with `@page` margin boxes (Chromium, so WebView2 on Windows)
 *   get the header and footer as margin boxes: the page numbers come from
 *   `counter(page)` and `counter(pages)`, and boxes on the top and bottom
 *   edge replace the header and footer of the browser (date, title,
 *   `tauri.localhost`, page). Other engines (WebKitGTK) get sheets made by
 *   `printLayout.ts`.
 */
import type { Locale } from '@/i18n';
import type { PaperSize } from '@/types/generated/PaperSize';
import type { PrintBand } from '@/types/generated/PrintBand';
import type { PrintSettings } from '@/types/generated/PrintSettings';
import type { PrintTemplate } from '@/types/generated/PrintTemplate';

/** What a placeholder stands for. */
export type PrintField = 'title' | 'page' | 'pages' | 'date' | 'time' | 'library' | 'subnet' | 'author';

export const PRINT_FIELDS: readonly PrintField[] = [
  'title',
  'page',
  'pages',
  'date',
  'time',
  'library',
  'subnet',
  'author',
];

/** The name of each placeholder in each language of the interface. */
export const PLACEHOLDER_NAMES: Record<Locale, Record<PrintField, string>> = {
  de: {
    title: 'Titel',
    page: 'Seite',
    pages: 'Seiten',
    date: 'Datum',
    time: 'Uhrzeit',
    library: 'Bibliothek',
    subnet: 'Subnetz',
    author: 'Autor',
  },
  en: {
    title: 'title',
    page: 'page',
    pages: 'pages',
    date: 'date',
    time: 'time',
    library: 'library',
    subnet: 'subnet',
    author: 'author',
  },
};

/** Every accepted name, lower case, to its field. */
const FIELD_BY_NAME = new Map<string, PrintField>(
  Object.values(PLACEHOLDER_NAMES).flatMap((names) =>
    PRINT_FIELDS.map((field) => [names[field].toLowerCase(), field] as const),
  ),
);

/** A piece of a header or footer text. */
export type Segment = { text: string } | { field: PrintField };

const PLACEHOLDER = /\{([^{}]*)\}/g;

/** Splits a text into literal pieces and known placeholders. */
export function parsePlaceholders(text: string): Segment[] {
  const segments: Segment[] = [];
  let literal = '';
  let last = 0;
  for (const match of text.matchAll(PLACEHOLDER)) {
    const field = FIELD_BY_NAME.get((match[1] ?? '').trim().toLowerCase());
    if (!field) {
      continue;
    }
    literal += text.slice(last, match.index);
    if (literal !== '') {
      segments.push({ text: literal });
      literal = '';
    }
    segments.push({ field });
    last = match.index + match[0].length;
  }
  literal += text.slice(last);
  if (literal !== '') {
    segments.push({ text: literal });
  }
  return segments;
}

/** Writes the known placeholders of `text` in the language of the interface. */
export function localizePlaceholders(text: string, locale: Locale): string {
  return parsePlaceholders(text)
    .map((segment) => ('field' in segment ? `{${PLACEHOLDER_NAMES[locale][segment.field]}}` : segment.text))
    .join('');
}

/** The values of the placeholders except the page numbers. */
export type PrintValues = Record<Exclude<PrintField, 'page' | 'pages'>, string>;

/** The page and the number of pages, where they are known. */
export interface PageNumber {
  page: number;
  pages: number;
}

/**
 * The text with its placeholders filled in. Without `page` the page fields
 * stay empty (the engine fills them, or they are not known).
 */
export function expandText(text: string, values: PrintValues, page?: PageNumber): string {
  return parsePlaceholders(text)
    .map((segment) => {
      if ('text' in segment) {
        return segment.text;
      }
      if (segment.field === 'page' || segment.field === 'pages') {
        return page ? String(page[segment.field]) : '';
      }
      return values[segment.field];
    })
    .join('');
}

/** A CSS string literal; the text has no line breaks (Rust checks that). */
export function cssString(text: string): string {
  return `"${text
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/[\n\r\f]/g, ' ')}"`;
}

/**
 * The value of `content` for a margin box: literal text as strings, the
 * page numbers as counters, the other placeholders filled in.
 */
export function cssContent(text: string, values: PrintValues): string {
  const parts: string[] = [];
  let literal = '';
  for (const segment of parsePlaceholders(text)) {
    if ('text' in segment) {
      literal += segment.text;
    } else if (segment.field === 'page' || segment.field === 'pages') {
      if (literal !== '') {
        parts.push(cssString(literal));
        literal = '';
      }
      parts.push(`counter(${segment.field})`);
    } else {
      literal += values[segment.field];
    }
  }
  if (literal !== '' || parts.length === 0) {
    parts.push(cssString(literal));
  }
  return parts.join(' ');
}

/** Paper sizes in millimetres (portrait). */
export const PAPER_MM: Record<PaperSize, { width: number; height: number }> = {
  a4: { width: 210, height: 297 },
  a5: { width: 148, height: 210 },
  letter: { width: 215.9, height: 279.4 },
  legal: { width: 215.9, height: 355.6 },
};

/** The font of header and footer, the one of the printed text. */
export const PRINT_FONT = "Georgia, 'Times New Roman', serif";

/** Space between header or footer and the text, in millimetres. */
export const BAND_GAP_MM = 3;

const SIDES = ['left', 'center', 'right'] as const;

/**
 * Engines that know `@page` margin boxes keep them as rules inside the page
 * rule (Chromium since 131); WebKitGTK drops them while parsing.
 */
export function supportsMarginBoxes(): boolean {
  try {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync('@page { @top-center { content: "x"; } }');
    const rule = sheet.cssRules[0] as (CSSRule & { cssRules?: CSSRuleList }) | undefined;
    return (rule?.cssRules?.length ?? 0) > 0;
  } catch {
    return false;
  }
}

function bandRules(
  edge: 'top' | 'bottom',
  band: PrintBand,
  template: PrintTemplate,
  values: PrintValues,
  empty: boolean,
): string {
  const gap = edge === 'top' ? 'bottom' : 'top';
  return SIDES.map((side) => {
    const declarations = [
      `content: ${empty ? '""' : cssContent(band[side], values)}`,
      `font-family: ${PRINT_FONT}`,
      `font-size: ${String(template.fontSize)}pt`,
      'color: #000',
      `text-align: ${side}`,
      `vertical-align: ${gap}`,
      `margin-${gap}: ${String(BAND_GAP_MM)}mm`,
      band.line && !empty ? `border-${gap}: 0.5pt solid #000` : `border-${gap}: none`,
      `padding-${gap}: ${band.line && !empty ? '1mm' : '0'}`,
      'white-space: nowrap',
    ];
    return `  @${edge}-${side} { ${declarations.join('; ')}; }`;
  }).join('\n');
}

/**
 * The page rules of a print. With margin boxes: size, margins, header and
 * footer (every box is declared, an empty one as `""`, so the browser adds
 * none of its own on either edge). Without: size only, margin 0; the sheets
 * of `printLayout.ts` bring margins, header and footer.
 */
export function pageCss(template: PrintTemplate, values: PrintValues, marginBoxes: boolean): string {
  const paper = PAPER_MM[template.paper];
  const size = `size: ${String(paper.width)}mm ${String(paper.height)}mm;`;
  if (!marginBoxes) {
    return `@page {\n  ${size}\n  margin: 0;\n}\n`;
  }
  const { top, right, bottom, left } = template.margins;
  const margin = `margin: ${String(top)}mm ${String(right)}mm ${String(bottom)}mm ${String(left)}mm;`;
  const page = [
    '@page {',
    `  ${size}`,
    `  ${margin}`,
    bandRules('top', template.header, template, values, false),
    bandRules('bottom', template.footer, template, values, false),
    '}',
  ];
  if (!template.firstPage) {
    page.push(
      '@page :first {',
      bandRules('top', template.header, template, values, true),
      bandRules('bottom', template.footer, template, values, true),
      '}',
    );
  }
  return `${page.join('\n')}\n`;
}

/** The defaults of Rust (`PrintSettings::default`), until the settings are loaded. */
export const DEFAULT_PRINT_SETTINGS: PrintSettings = {
  templates: [
    {
      id: 'standard',
      name: 'Standard',
      header: { left: '{title}', center: '', right: '{date}', line: true },
      footer: { left: '', center: '{page} / {pages}', right: '', line: false },
      fontSize: 9,
      firstPage: true,
      paper: 'a4',
      margins: { top: 20, right: 20, bottom: 20, left: 20 },
    },
  ],
  defaultTemplate: 'standard',
  lastUsed: null,
  author: '',
};

/** The template with `id`, else the default, else the first. */
export function templateById(settings: PrintSettings, id: string | null | undefined): PrintTemplate {
  const templates = settings.templates;
  const found =
    templates.find((template) => template.id === id) ??
    templates.find((template) => template.id === settings.defaultTemplate) ??
    templates[0];
  if (!found) {
    throw new Error('print settings without a template');
  }
  return found;
}

/** The template the quick selection preselects: the one used last. */
export function preselectedTemplate(settings: PrintSettings): PrintTemplate {
  return templateById(settings, settings.lastUsed ?? settings.defaultTemplate);
}

/** Most templates Rust accepts (`MAX_TEMPLATES`). */
export const MAX_TEMPLATES = 20;
/** Characters of a header or footer field at most (`MAX_FIELD_CHARS`). */
export const MAX_FIELD_CHARS = 200;
/** Characters of a template name at most (`MAX_NAME_CHARS`). */
export const MAX_NAME_CHARS = 60;
export const MIN_FONT_SIZE = 6;
export const MAX_FONT_SIZE = 20;
export const MIN_MARGIN = 5;
export const MAX_MARGIN = 60;

/** A new id for a template (lower case, as Rust expects). */
export function newTemplateId(): string {
  return crypto.randomUUID().toLowerCase();
}

/** A name not used yet: `base`, else `base 2`, `base 3` … */
export function uniqueName(settings: PrintSettings, base: string): string {
  const taken = new Set(settings.templates.map((template) => template.name.trim().toLowerCase()));
  const trimmed = base.trim().slice(0, MAX_NAME_CHARS);
  if (!taken.has(trimmed.toLowerCase())) {
    return trimmed;
  }
  for (let n = 2; ; n += 1) {
    const suffix = ` ${String(n)}`;
    const candidate = `${trimmed.slice(0, MAX_NAME_CHARS - suffix.length)}${suffix}`;
    if (!taken.has(candidate.toLowerCase())) {
      return candidate;
    }
  }
}

/** Adds a copy of `template` named `name` after it and selects nothing else. */
export function withCopy(settings: PrintSettings, template: PrintTemplate, name: string): PrintSettings {
  const copy: PrintTemplate = {
    ...structuredClone(template),
    id: newTemplateId(),
    name: uniqueName(settings, name),
  };
  const index = settings.templates.findIndex((entry) => entry.id === template.id);
  const templates = [...settings.templates];
  templates.splice(index === -1 ? templates.length : index + 1, 0, copy);
  return { ...settings, templates };
}

/**
 * Without the template `id`; the default and the last used one move to the
 * first remaining template. The last template cannot be removed.
 */
export function withoutTemplate(settings: PrintSettings, id: string): PrintSettings {
  const templates = settings.templates.filter((template) => template.id !== id);
  const first = templates[0];
  if (!first) {
    return settings;
  }
  return {
    ...settings,
    templates,
    defaultTemplate: settings.defaultTemplate === id ? first.id : settings.defaultTemplate,
    lastUsed: settings.lastUsed === id ? null : settings.lastUsed,
  };
}

/** `template` in place of the one with its id. */
export function withTemplate(settings: PrintSettings, template: PrintTemplate): PrintSettings {
  return {
    ...settings,
    templates: settings.templates.map((entry) => (entry.id === template.id ? template : entry)),
  };
}
