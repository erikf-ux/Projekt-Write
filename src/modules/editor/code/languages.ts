/**
 * The language support of every code language (ADR 0044, decision 3),
 * each loaded on first use. Languages without a package of their own come
 * from `@codemirror/legacy-modes` as stream parsers.
 */
import { StreamLanguage, type StreamParser } from '@codemirror/language';
import type { Extension } from '@codemirror/state';
import type { CodeLanguage } from '@/types/generated/CodeLanguage';
import { withExtras } from './languageExtras';

function legacy(parser: StreamParser<unknown>): Extension {
  return StreamLanguage.define(parser);
}

/** In TypeScript JSX belongs to `.tsx` only: in `.ts` it would misread `<T>(x) => x`. */
function hasJsx(fileName: string): boolean {
  return /\.tsx$/i.test(fileName);
}

/** Loads the language support of `language` for the file `fileName`. */
export async function loadLanguage(language: CodeLanguage, fileName: string): Promise<Extension> {
  return withExtras(language, fileName, await loadSupport(language, fileName));
}

async function loadSupport(language: CodeLanguage, fileName: string): Promise<Extension> {
  switch (language) {
    case 'javascript':
      // `.js` files hold JSX too, and nothing else reads differently with it.
      return (await import('@codemirror/lang-javascript')).javascript({ jsx: true });
    case 'typescript':
      return (await import('@codemirror/lang-javascript')).javascript({
        typescript: true,
        jsx: hasJsx(fileName),
      });
    case 'python':
      return (await import('@codemirror/lang-python')).python();
    case 'html':
      return (await import('@codemirror/lang-html')).html();
    case 'css':
      return (await import('@codemirror/lang-css')).css();
    case 'scss':
      return (await import('@codemirror/lang-sass')).sass({ indented: false });
    case 'json':
      return (await import('@codemirror/lang-json')).json();
    case 'xml':
      return (await import('@codemirror/lang-xml')).xml();
    case 'yaml':
      return (await import('@codemirror/lang-yaml')).yaml();
    case 'toml':
      return legacy((await import('@codemirror/legacy-modes/mode/toml')).toml);
    case 'rust':
      return (await import('@codemirror/lang-rust')).rust();
    case 'go':
      return (await import('@codemirror/lang-go')).go();
    case 'c':
    case 'cpp':
      return (await import('@codemirror/lang-cpp')).cpp();
    case 'csharp':
      return legacy((await import('@codemirror/legacy-modes/mode/clike')).csharp);
    case 'java':
      return (await import('@codemirror/lang-java')).java();
    case 'kotlin':
      return legacy((await import('@codemirror/legacy-modes/mode/clike')).kotlin);
    case 'swift':
      return legacy((await import('@codemirror/legacy-modes/mode/swift')).swift);
    case 'php':
      return (await import('@codemirror/lang-php')).php();
    case 'ruby':
      return legacy((await import('@codemirror/legacy-modes/mode/ruby')).ruby);
    case 'lua':
      return legacy((await import('@codemirror/legacy-modes/mode/lua')).lua);
    case 'sql':
      return (await import('@codemirror/lang-sql')).sql();
    case 'shell':
      return legacy((await import('@codemirror/legacy-modes/mode/shell')).shell);
    case 'powershell':
      return legacy((await import('@codemirror/legacy-modes/mode/powershell')).powerShell);
    case 'ini':
      return legacy((await import('@codemirror/legacy-modes/mode/properties')).properties);
    case 'diff':
      return legacy((await import('@codemirror/legacy-modes/mode/diff')).diff);
  }
}
