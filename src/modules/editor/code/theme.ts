/**
 * Colours of the code editor (ADR 0044, decision 9), all from the design's
 * CSS variables, so light, dark and imported designs apply here too.
 *
 * Syntax colours are the cluster colours of the design: section 11 makes
 * each of them reach 4.5:1 on the writing surface, and Rust checks the
 * same for imported designs (`theme.test.ts`). Nothing tints the text's
 * background: the active line is marked by thin lines above and below,
 * because a tint would push the orange of the light design below 4.5:1.
 */
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language';
import type { Extension } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { tags as t } from '@lezer/highlight';
import { tokenVariables, type ThemeTokens } from '@/modules/themes/tokens';

const tint = (variable: string, percent: number) =>
  `color-mix(in srgb, var(${variable}) ${String(percent)}%, transparent)`;

const activeLineEdge = tint('--pw-color-text-muted', 40);

/**
 * The marks before each completion, in place of CodeMirror's 𝑥, 𝐶, 𝑡 and
 * 🔑: those lie outside the code fonts and need a fallback font. Under
 * Windows, WebView2 stopped drawing as soon as such a list opened (F-78);
 * Latin letters are in every font, on every system.
 */
export const COMPLETION_ICONS: Readonly<Record<string, string>> = {
  function: 'ƒ',
  method: 'ƒ',
  class: 'C',
  interface: 'I',
  variable: 'x',
  constant: 'K',
  type: 'T',
  enum: 'E',
  property: 'p',
  keyword: 'kw',
  namespace: 'N',
  text: 'abc',
};

const completionIcons = Object.fromEntries(
  Object.entries(COMPLETION_ICONS).map(([type, mark]) => [
    `.cm-completionIcon-${type}:after`,
    { content: `'${mark}'`, fontStyle: type === 'variable' ? 'italic' : 'normal' },
  ]),
);

const editorTheme = EditorView.theme({
  '&': {
    height: '100%',
    color: 'var(--pw-color-text)',
    backgroundColor: 'var(--pw-color-surface)',
    fontSize: '14px',
  },
  '&.cm-focused': { outline: 'none' },
  '.cm-scroller': {
    fontFamily: 'var(--font-mono)',
    lineHeight: '1.55',
  },
  '.cm-content': { caretColor: 'var(--pw-color-text)', paddingBlock: '8px' },
  '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--pw-color-text)', borderLeftWidth: '2px' },
  '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection':
    { backgroundColor: tint('--pw-color-accent', 30) },
  '.cm-activeLine': {
    backgroundColor: 'transparent',
    boxShadow: `inset 0 1px 0 ${activeLineEdge}, inset 0 -1px 0 ${activeLineEdge}`,
  },
  '.cm-gutters': {
    backgroundColor: 'var(--pw-color-surface)',
    color: 'var(--pw-color-text-muted)',
    borderRight: `1px solid ${tint('--pw-color-text-muted', 30)}`,
  },
  '.cm-activeLineGutter': { backgroundColor: 'transparent', color: 'var(--pw-color-text)' },
  '.cm-lineNumbers .cm-gutterElement': { paddingInline: '8px 6px', minWidth: '3ch' },
  '.cm-foldGutter .cm-gutterElement': { paddingInline: '2px', cursor: 'pointer' },
  '.cm-foldPlaceholder': {
    backgroundColor: tint('--pw-color-accent', 15),
    border: `1px solid ${tint('--pw-color-accent', 50)}`,
    color: 'var(--pw-color-text)',
    borderRadius: '3px',
    paddingInline: '4px',
  },
  '&.cm-focused .cm-matchingBracket': {
    backgroundColor: 'transparent',
    outline: '1px solid var(--pw-color-accent)',
  },
  '&.cm-focused .cm-nonmatchingBracket': {
    backgroundColor: 'transparent',
    outline: '1px solid var(--pw-color-error)',
  },
  '.cm-selectionMatch': { backgroundColor: tint('--pw-color-accent', 14) },
  '.cm-specialChar': { color: 'var(--pw-color-error)' },
  '.cm-tooltip': {
    backgroundColor: 'var(--pw-color-sidebar)',
    color: 'var(--pw-color-text)',
    border: `1px solid ${tint('--pw-color-text-muted', 45)}`,
    borderRadius: '4px',
    fontFamily: 'var(--font-sans)',
    fontSize: '13px',
  },
  '.cm-tooltip.cm-tooltip-autocomplete > ul': { fontFamily: 'var(--font-mono)', maxHeight: '16em' },
  '.cm-tooltip.cm-tooltip-autocomplete > ul > li': { paddingBlock: '2px' },
  '.cm-tooltip.cm-tooltip-autocomplete > ul > li[aria-selected]': {
    backgroundColor: 'var(--pw-color-accent)',
    color: 'var(--pw-color-surface)',
  },
  ...completionIcons,
  '.cm-completionDetail': { color: 'inherit', opacity: '0.85' },
  '.cm-completionMatchedText': { textDecoration: 'underline' },
  '.cm-panels': { backgroundColor: 'var(--pw-color-sidebar)', color: 'var(--pw-color-text)' },
});

/**
 * The design tokens syntax colours come from: the cluster colours, the
 * accent and the error colour. Each of them reaches 4.5:1 on the surface
 * (section 11, Rust checks imported designs the same way).
 */
export const SYNTAX_TOKENS = [
  'clusterViolet',
  'clusterGreen',
  'clusterOrange',
  'clusterGrey',
  'clusterBlue',
  'accent',
  'error',
] as const satisfies readonly (keyof ThemeTokens)[];

type SyntaxToken = (typeof SYNTAX_TOKENS)[number];

const color = (token: SyntaxToken) => `var(${tokenVariables[token]})`;

/** Which colour each kind of token gets. */
const highlightStyle = HighlightStyle.define([
  {
    tag: [t.keyword, t.controlKeyword, t.operatorKeyword, t.definitionKeyword, t.moduleKeyword, t.modifier],
    color: color('clusterViolet'),
  },
  {
    tag: [t.string, t.special(t.string), t.character, t.regexp, t.inserted, t.attributeValue],
    color: color('clusterGreen'),
  },
  {
    tag: [t.number, t.integer, t.float, t.bool, t.null, t.atom, t.unit, t.escape, t.changed, t.annotation],
    color: color('clusterOrange'),
  },
  {
    tag: [t.comment, t.lineComment, t.blockComment, t.docComment],
    color: color('clusterGrey'),
    fontStyle: 'italic',
  },
  { tag: [t.meta, t.processingInstruction, t.documentMeta], color: color('clusterGrey') },
  {
    tag: [t.typeName, t.className, t.namespace, t.standard(t.typeName), t.tagName, t.self],
    color: color('clusterBlue'),
  },
  {
    tag: [t.function(t.variableName), t.function(t.propertyName), t.macroName, t.attributeName],
    color: color('accent'),
  },
  { tag: [t.deleted, t.invalid], color: color('error') },
  { tag: [t.heading], color: color('clusterViolet'), fontWeight: '600' },
  { tag: [t.link, t.url], color: color('accent'), textDecoration: 'underline' },
  { tag: t.strong, fontWeight: '600' },
  { tag: t.emphasis, fontStyle: 'italic' },
]);

export const codeTheme: Extension = [editorTheme, syntaxHighlighting(highlightStyle)];
