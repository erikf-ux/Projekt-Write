import { afterEach, describe, expect, it, vi } from 'vitest';
import { effectiveKeybindings } from './keymap';
import { registerCommands } from './registry';
import { installShortcuts } from './shortcuts';
import type { CommandDefinition, CommandId } from './types';

function command(id: CommandId, run: () => void, isAvailable = () => true): CommandDefinition {
  return { id, category: 'view', titleKey: 'command.focus.toggle', isAvailable, run };
}

function press(init: KeyboardEventInit): KeyboardEvent {
  const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
  document.body.dispatchEvent(event);
  return event;
}

describe('installShortcuts', () => {
  let remove: () => void = () => undefined;
  afterEach(() => {
    remove();
    registerCommands([]);
  });

  function install(overrides: Record<string, string[]> = {}, onConflict = vi.fn()) {
    const ids: CommandId[] = ['focus.toggle', 'document.new', 'palette.show'];
    remove = installShortcuts({
      platform: () => 'windows',
      bindings: () => effectiveKeybindings(ids, overrides),
      isRecording: () => false,
      onConflict,
    });
    return onConflict;
  }

  it('runs the bound command and prevents the browser default', () => {
    const focus = vi.fn();
    registerCommands([command('focus.toggle', focus)]);
    install();
    const event = press({ key: 'F11' });
    expect(focus).toHaveBeenCalledTimes(1);
    expect(event.defaultPrevented).toBe(true);
  });

  it('does not run unavailable commands', () => {
    const create = vi.fn();
    registerCommands([command('document.new', create, () => false)]);
    install();
    const event = press({ key: 'n', ctrlKey: true });
    expect(create).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(true);
  });

  it('reports conflicts instead of running one of the commands', () => {
    const create = vi.fn();
    const palette = vi.fn();
    registerCommands([command('document.new', create), command('palette.show', palette)]);
    const onConflict = install({ 'palette.show': ['Ctrl+N'] });
    press({ key: 'n', ctrlKey: true });
    expect(onConflict).toHaveBeenCalledWith('Ctrl+N');
    expect(create).not.toHaveBeenCalled();
    expect(palette).not.toHaveBeenCalled();
  });

  it('blocks reload and print of the webview but leaves typing alone', () => {
    registerCommands([]);
    install();
    expect(press({ key: 'F5' }).defaultPrevented).toBe(true);
    expect(press({ key: 'r', ctrlKey: true }).defaultPrevented).toBe(true);
    expect(press({ key: 'p', ctrlKey: true }).defaultPrevented).toBe(true);
    expect(press({ key: 'a' }).defaultPrevented).toBe(false);
    expect(press({ key: 'c', ctrlKey: true }).defaultPrevented).toBe(false);
  });

  // ADR 0044: in a focused code editor, Ctrl+/ comments lines instead of
  // switching the Markdown view; Alt+←/→ move by syntax.
  it('leaves the chords of a focused code editor to it', () => {
    const toggle = vi.fn();
    registerCommands([command('editor.toggleSource', toggle)]);
    remove = installShortcuts({
      platform: () => 'windows',
      bindings: () => effectiveKeybindings(['editor.toggleSource'], {}),
      isRecording: () => false,
      onConflict: vi.fn(),
    });
    const editor = document.createElement('div');
    editor.className = 'cm-editor';
    const content = document.createElement('div');
    editor.append(content);
    document.body.append(editor);
    const inEditor = (init: KeyboardEventInit, handle?: (event: KeyboardEvent) => void) => {
      const listener = (event: Event) => {
        handle?.(event as KeyboardEvent);
      };
      content.addEventListener('keydown', listener);
      const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
      content.dispatchEvent(event);
      content.removeEventListener('keydown', listener);
      return event;
    };
    // The editor handles Ctrl+/ itself; the command does not run.
    const comment = inEditor({ key: '/', ctrlKey: true }, (event) => {
      event.preventDefault();
    });
    expect(comment.defaultPrevented).toBe(true);
    expect(toggle).not.toHaveBeenCalled();
    // What the editor leaves of a browser function stays suppressed afterwards.
    expect(inEditor({ key: 'ArrowLeft', altKey: true }).defaultPrevented).toBe(true);
    // Outside the code editor Ctrl+/ is the app's again.
    press({ key: '/', ctrlKey: true });
    expect(toggle).toHaveBeenCalledTimes(1);
    editor.remove();
  });

  it('leaves a chord to the part of the app that uses it itself', () => {
    const rename = vi.fn();
    registerCommands([command('document.rename', rename)]);
    remove = installShortcuts({
      platform: () => 'windows',
      bindings: () => effectiveKeybindings(['document.rename'], {}),
      isRecording: () => false,
      onConflict: vi.fn(),
    });
    const tree = document.createElement('div');
    tree.dataset['ownChords'] = 'F2';
    document.body.append(tree);
    const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'F2' });
    tree.dispatchEvent(event);
    expect(rename).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(false);
    press({ key: 'F2' });
    expect(rename).toHaveBeenCalledTimes(1);
    tree.remove();
  });
});
