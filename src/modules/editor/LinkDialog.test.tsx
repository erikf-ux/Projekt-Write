/**
 * Setting, changing and removing a link through the dialog, for text and
 * for pictures, and writing on afterwards (section 12).
 */
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createFormatCommands } from '@/app/formatCommands';
import { useLocale } from '@/i18n';
import { registerCommands, runCommand } from '@/modules/commands/registry';
import { useWorkspace, type OpenDocument } from '@/modules/documents/workspaceStore';
import { useLibrary } from '@/modules/library/libraryStore';
import { LinkDialog, useLinkDialog } from './LinkDialog';
import { linkKind } from './links';
import { closeAllSessions, linkAt, openSession, type EditorSession } from './session';

function document(id: string): OpenDocument {
  return {
    id,
    title: id,
    format: 'md',
    loadedText: '',
    savedText: '',
    revision: 0,
    state: 'saved',
    error: null,
    losses: [],
    view: 'rich',
    viewIssues: [],
    loaded: true,
    readOnly: false,
    generation: 0,
    external: null,
  };
}

function open(text: string): EditorSession {
  const session = openSession({
    id: 'a',
    format: 'md',
    text,
    label: 'a',
    editable: true,
    onChange: () => undefined,
    onBlur: () => undefined,
  });
  window.document.body.append(session.root);
  useWorkspace.setState({ tabs: ['a'], active: 'a', open: { a: document('a') } });
  return session;
}

function position(session: EditorSession, needle: string): number {
  let found = -1;
  session.editor.state.doc.descendants((node, at) => {
    if (found === -1 && node.isText && node.text?.includes(needle)) {
      found = at + node.text.indexOf(needle);
    }
  });
  return found;
}

/** Types as the webview reports it: the text replaces a selection. */
function type(session: EditorSession, text: string): void {
  const { view } = session.editor;
  for (const character of text) {
    const { from, to } = view.state.selection;
    const plain = () => view.state.tr.insertText(character, from, to);
    if (view.someProp('handleTextInput', (handle) => handle(view, from, to, character, plain)) !== true) {
      view.dispatch(plain());
    }
  }
}

async function openDialog(): Promise<void> {
  await act(async () => {
    await runCommand('format.link');
  });
}

function enter(address: string): void {
  fireEvent.change(screen.getByTestId('link-address'), { target: { value: address } });
  fireEvent.click(screen.getByRole('button', { name: 'Übernehmen' }));
}

/** The address of the first link of the document. */
function firstLink(session: EditorSession): string {
  let href = '';
  session.editor.state.doc.descendants((node) => {
    const link = node.marks.find((mark) => mark.type.name === 'link');
    if (link && href === '') {
      href = String(link.attrs['href']);
    }
  });
  return href;
}

describe('the link dialog', () => {
  beforeEach(() => {
    useLocale.setState({ locale: 'de' });
    registerCommands(createFormatCommands());
    useLibrary.setState({ status: { state: 'open' } as never });
    render(<LinkDialog />);
  });

  afterEach(() => {
    closeAllSessions();
    useWorkspace.setState({ tabs: [], active: null, open: {} });
    useLinkDialog.setState({ href: null });
  });

  it.each([['www.example.org'], ['www.example.org/seite.html'], ['anna@example.org']])(
    'makes an address that opens something of %s',
    async (address) => {
      const session = open('Siehe hier.\n');
      const from = position(session, 'hier');
      session.editor.commands.setTextSelection({ from, to: from + 4 });
      await openDialog();
      enter(address);
      // Typed into the text, the same characters become a web link by themselves.
      expect(linkKind(firstLink(session))).toBe('web');
    },
  );

  it('writes an address without selected text as it was entered', async () => {
    const session = open('Siehe .\n');
    session.editor.commands.setTextSelection(7);
    await openDialog();
    enter(' www.example.org ');
    type(session, ' oder');
    expect(session.text()).toBe('Siehe [www.example.org](http://www.example.org) oder.\n');
  });

  it('leaves the cursor behind the selected text it linked', async () => {
    const session = open('Siehe hier.\n');
    const from = position(session, 'hier');
    session.editor.commands.setTextSelection({ from, to: from + 4 });
    await openDialog();
    enter('https://example.org');
    type(session, '!');
    expect(session.text()).toBe('Siehe [hier](https://example.org)!.\n');
  });

  it('changes a link as a whole, also with formatting inside, and no other', async () => {
    const session = open('[a **b** c](https://example.org "Titel")[d](https://example.net)\n');
    session.editor.commands.setTextSelection(position(session, 'b') + 1);
    await openDialog();
    expect(screen.getByTestId('link-address')).toHaveValue('https://example.org');
    enter('kapitel-2.md');
    expect(session.text()).toBe('[a **b** c](kapitel-2.md "Titel")[d](https://example.net)\n');
  });

  it('shows, changes and removes the link of a selected picture', async () => {
    const session = open('[![Alt](a.png)](https://example.org) Text\n');
    session.editor.commands.setNodeSelection(1);
    expect(linkAt(session.editor.state.doc, 1)).toBe('https://example.org');
    await openDialog();
    expect(screen.getByTestId('link-address')).toHaveValue('https://example.org');
    enter('anna@example.org');
    expect(session.text()).toBe('[![Alt](a.png)](mailto:anna@example.org) Text\n');
    await openDialog();
    fireEvent.click(screen.getByRole('button', { name: 'Link entfernen' }));
    expect(session.text()).toBe('![Alt](a.png) Text\n');
    await openDialog();
    enter('https://example.net');
    expect(session.text()).toBe('[![Alt](a.png)](https://example.net) Text\n');
  });

  it('removes every link in the selected text', async () => {
    const session = open('Vor [eins](a.md) und [![Alt](a.png)](b.md) nach\n');
    session.editor.commands.selectAll();
    await openDialog();
    fireEvent.click(screen.getByRole('button', { name: 'Link entfernen' }));
    expect(session.text()).toBe('Vor eins und ![Alt](a.png) nach\n');
  });

  it('does not select the text of a link whose address was changed', async () => {
    const session = open('Siehe [hier](https://example.org).\n');
    session.editor.commands.setTextSelection(position(session, 'hier') + 2);
    await openDialog();
    enter('https://example.com');
    type(session, 'X');
    // The cursor stood in the word; writing on must not delete the word.
    expect(session.text()).toBe('Siehe [hiXer](https://example.com).\n');
  });

  it('does not select the text of a link that was removed', async () => {
    const session = open('Siehe [hier](https://example.org).\n');
    session.editor.commands.setTextSelection(position(session, 'hier') + 2);
    await openDialog();
    fireEvent.click(screen.getByRole('button', { name: 'Link entfernen' }));
    type(session, 'X');
    expect(session.text()).toBe('Siehe hiXer.\n');
  });

  it('shows the address of a link when the cursor is before its first letter', async () => {
    const session = open('Siehe [hier](https://example.org).\n');
    session.editor.commands.setTextSelection(position(session, 'hier'));
    // The context menu offers "Link bearbeiten" there (`linkAt` finds the link).
    await openDialog();
    expect(screen.getByTestId('link-address')).toHaveValue('https://example.org');
  });
});
