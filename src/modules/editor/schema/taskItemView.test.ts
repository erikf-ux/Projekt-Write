/**
 * A task item is drawn as the stylesheet expects it (checkbox and text on
 * one line), and its checkbox speaks the language of the interface.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { useLocale } from '@/i18n';
import { closeAllSessions, openSession, type EditorSession } from '../session';

function open(text: string): EditorSession {
  const session = openSession({
    id: `task-${String(Math.random())}`,
    format: 'md',
    text,
    label: 'Test',
    editable: true,
    onChange: () => undefined,
    onBlur: () => undefined,
  });
  document.body.append(session.root);
  return session;
}

const { locale } = useLocale.getState();

afterEach(() => {
  useLocale.setState({ locale });
  closeAllSessions();
});

describe('task items in the writing surface', () => {
  it('match the selectors of editor.css, which put checkbox and text on one line', () => {
    const { dom } = open('- [ ] Milch\n- [x] Brot').editor.view;
    // editor.css: `.pw-rich li[data-type='taskItem'] { display: flex; … }`
    expect(dom.querySelectorAll("ul[data-type='taskList'] > li[data-type='taskItem']")).toHaveLength(2);
  });

  it('keep the selector after ticking', () => {
    const session = open('- [ ] Milch');
    const box = session.editor.view.dom.querySelector<HTMLInputElement>('input[type="checkbox"]');
    box?.click();
    expect(session.text()).toBe('- [x] Milch\n');
    expect(session.editor.view.dom.querySelector("li[data-type='taskItem']")).not.toBeNull();
  });

  it('name the checkbox in the language of the interface, with its own text only', () => {
    useLocale.setState({ locale: 'de' });
    const labels = ({ editor }: EditorSession) =>
      [...editor.view.dom.querySelectorAll('input[type="checkbox"]')].map((box) =>
        box.getAttribute('aria-label'),
      );
    expect(labels(open('- [ ] Milch\n  - [ ] fettarm'))).toEqual(['Erledigt: Milch', 'Erledigt: fettarm']);
    const empty = open('');
    empty.editor.commands.toggleTaskList();
    expect(labels(empty)).toEqual(['Erledigt']);
    empty.editor.commands.insertContent('Brot');
    expect(labels(empty)).toEqual(['Erledigt: Brot']);
    useLocale.setState({ locale: 'en' });
    expect(labels(open('- [x] milk'))).toEqual(['Done: milk']);
  });
});
