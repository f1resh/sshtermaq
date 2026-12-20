import { describe, expect, it } from 'vitest';
import { MAC_KEYBINDINGS, PC_KEYBINDINGS } from '@shared/defaults';
import type { CommandId } from '@shared/types';
import { assignImported, freeShortcut, localShortcut, shortcutProblem, shortcutWarning, snippetForChord, type ShortcutContext } from './shortcuts';

const snip = (id: string, shortcut = '', name = id) => ({ id, name, shortcut });
// Both tables bind every command, so the defaults of the system the tests run on never show through.
const pc = (over: Partial<ShortcutContext> = {}): ShortcutContext => ({ bindings: PC_KEYBINDINGS, snippets: [], mac: false, ...over });
const mac = (over: Partial<ShortcutContext> = {}): ShortcutContext => ({ bindings: MAC_KEYBINDINGS, snippets: [], mac: true, ...over });

describe('shortcutProblem', () => {
  it('allows the suggested combinations and others that are free', () => {
    for (const c of ['Alt+Shift+1', 'Alt+Shift+9', 'Ctrl+Shift+K', 'Ctrl+Alt+J', 'Ctrl+1', 'Alt+3', 'F5', 'Ctrl+F8']) expect(shortcutProblem(c, pc()), c).toBeNull();
    for (const c of ['Alt+Meta+1', 'Meta+J', 'Ctrl+Meta+K', 'Ctrl+Alt+1', 'F5']) expect(shortcutProblem(c, mac()), c).toBeNull();
  });

  it('names the command or the snippet that has it', () => {
    const commandLabel = (id: CommandId) => (id === 'tab.new' ? 'New tab…' : undefined);
    expect(shortcutProblem('Ctrl+Shift+T', pc({ commandLabel }))).toBe('Ctrl+Shift+T is used by “New tab…”');
    expect(shortcutProblem('Ctrl+Alt+1', pc())).toContain('tab.goto1');
    const snippets = [snip('a', 'alt+shift+1', 'Disk usage')];   // as written by hand
    expect(shortcutProblem('Alt+Shift+1', pc({ snippets }))).toBe('Alt+Shift+1 is used by the snippet “Disk usage”');
    expect(shortcutProblem('Alt+Shift+1', pc({ snippets, exceptId: 'a' }))).toBeNull();
  });

  it('follows changed key bindings: a freed combination is free, a new one is not', () => {
    const bindings = { ...PC_KEYBINDINGS, 'tab.new': 'Alt+Shift+1' };
    expect(shortcutProblem('Ctrl+Shift+T', pc({ bindings }))).toBeNull();
    expect(shortcutProblem('Alt+Shift+1', pc({ bindings }))).toContain('tab.new');
  });

  it('leaves the system its own', () => {
    for (const c of ['Alt+F4', 'Alt+Tab', 'Ctrl+Shift+Escape', 'Meta+1']) expect(shortcutProblem(c, pc()), c).toContain('Windows');
    for (const c of ['Meta+Q', 'Shift+Meta+4', 'Alt+Meta+Escape', 'Ctrl+ArrowLeft']) expect(shortcutProblem(c, mac()), c).toContain('macOS');
  });

  it('leaves typing and the terminal’s Ctrl keys alone', () => {
    for (const c of ['A', 'Shift+1', 'Enter', 'Shift+PageUp', 'Escape']) expect(shortcutProblem(c, pc()), c).toContain('for typing');
    for (const c of ['Ctrl+C', 'Ctrl+D', 'Ctrl+[', 'Ctrl+Space']) expect(shortcutProblem(c, pc()), c).toContain('key of the terminal');
    expect(shortcutProblem('Ctrl+C', mac())).toContain('key of the terminal');
    expect(shortcutProblem('Alt+Shift+1', mac())).toContain('types a character');
    expect(shortcutProblem('', pc())).toBe('This key can’t be used');
  });
});

describe('shortcutWarning', () => {
  it('says what the terminal loses', () => {
    for (const c of ['F5', 'Shift+F3', 'Ctrl+3', 'Alt+B', 'Ctrl+Shift+6']) expect(shortcutWarning(c, false), c).toContain('no longer get');
    expect(shortcutWarning('Ctrl+Alt+E', false)).toContain('AltGr');
    for (const c of ['Alt+Shift+1', 'Ctrl+Shift+K', '']) expect(shortcutWarning(c, false), c).toBeNull();
    for (const c of ['Alt+Meta+1', 'Ctrl+Alt+E']) expect(shortcutWarning(c, true), c).toBeNull();
  });
});

describe('freeShortcut', () => {
  it('is the first of the nine that is free', () => {
    expect(freeShortcut(pc())).toBe('Alt+Shift+1');
    expect(freeShortcut(mac())).toBe('Alt+Meta+1');
    expect(freeShortcut(pc({ snippets: [snip('a', 'Alt+Shift+1'), snip('b', 'Alt+Shift+3')] }))).toBe('Alt+Shift+2');
    expect(freeShortcut(pc({ snippets: Array.from({ length: 9 }, (_, i) => snip(`s${i}`, `Alt+Shift+${i + 1}`)) }))).toBe('');
  });
});

describe('snippetForChord', () => {
  it('finds the snippet; a command’s binding wins', () => {
    const snippets = [snip('none'), snip('a', 'Alt+Shift+1'), snip('b', 'Ctrl+Shift+T')];
    expect(snippetForChord('Alt+Shift+1', snippets, PC_KEYBINDINGS)?.id).toBe('a');
    expect(snippetForChord('Ctrl+Shift+T', snippets, PC_KEYBINDINGS)).toBeUndefined();
    expect(snippetForChord('Ctrl+Shift+T', snippets, { ...PC_KEYBINDINGS, 'tab.new': '' })?.id).toBe('b');
    expect(snippetForChord('', snippets, PC_KEYBINDINGS)).toBeUndefined();
  });
});

describe('imported shortcuts', () => {
  it('Alt+Shift+1..9 and ⌥⌘1..9 stand for each other', () => {
    expect(localShortcut('Alt+Meta+3', false)).toBe('Alt+Shift+3');
    expect(localShortcut('Alt+Shift+3', true)).toBe('Alt+Meta+3');
    expect(localShortcut('alt+shift+3', false)).toBe('Alt+Shift+3');
    expect(localShortcut('F5', true)).toBe('F5');
    expect(localShortcut('nonsense+x+y', true)).toBe('');
  });

  it('keeps those that are free here, each once', () => {
    const ctx = pc({ snippets: [snip('mine', 'Alt+Shift+1'), snip('a'), snip('b'), snip('c'), snip('d')] });
    const r = assignImported(
      [
        { id: 'a', shortcut: 'Alt+Shift+1' },   // mine has it
        { id: 'b', shortcut: 'Alt+Meta+2' },   // from a Mac
        { id: 'c', shortcut: 'Alt+Shift+2' },   // b has it now
        { id: 'd', shortcut: 'Meta+K' }   // not possible on Windows
      ],
      ctx
    );
    expect([...r.assigned]).toEqual([['b', 'Alt+Shift+2']]);
    expect(r.dropped).toBe(3);
    expect(ctx.snippets.find((s) => s.id === 'b')?.shortcut).toBe('');   // the input is left alone
  });
});
