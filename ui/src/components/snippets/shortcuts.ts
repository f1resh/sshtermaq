/**
 * Snippet shortcuts (pure; unit-tested): which key combinations a snippet may have, the next free one to offer, the
 * snippet a key press runs, and what an imported shortcut becomes on this system. A shortcut is stored with its
 * snippet in the canonical form of commands/chords.ts ("Alt+Shift+1"; '' = none).
 */
import { buildKeymap, formatChord, normalizeChord, type Bindings } from '@/commands/chords';
import { isMac } from '@shared/platform';
import type { CommandId, Snippet } from '@shared/types';

export interface ShortcutContext {
  /** settings.keybindings. */
  bindings: Bindings;
  snippets: Pick<Snippet, 'id' | 'name' | 'shortcut'>[];
  /** The snippet the shortcut is for (its own one is not in the way). */
  exceptId?: string;
  /** Names a command in a message. */
  commandLabel?: (id: CommandId) => string | undefined;
  mac?: boolean;
}

/** Combinations the system keeps for itself, or uses everywhere (not every one it has: programs can register more). */
const WINDOWS_KEYS = new Set([
  'Alt+F4', 'Alt+Tab', 'Alt+Shift+Tab', 'Ctrl+Alt+Tab', 'Alt+Escape', 'Alt+Shift+Escape', 'Alt+Space', 'Ctrl+Escape',
  'Ctrl+Shift+Escape', 'Ctrl+Alt+Delete', 'Shift+F10'
]);
const MAC_KEYS = new Set([
  'Meta+Q', 'Meta+H', 'Meta+M', 'Meta+Tab', 'Shift+Meta+Tab', 'Meta+`', 'Shift+Meta+`', 'Meta+Space', 'Alt+Meta+Space',
  'Ctrl+Meta+Space', 'Alt+Meta+Escape', 'Alt+Meta+H', 'Alt+Meta+M', 'Alt+Meta+D', 'Ctrl+Meta+Q', 'Shift+Meta+Q',
  'Alt+Shift+Meta+Q', 'Shift+Meta+3', 'Shift+Meta+4', 'Shift+Meta+5', 'Shift+Meta+/', 'Meta+Z', 'Shift+Meta+Z', 'Meta+X',
  'Ctrl+ArrowUp', 'Ctrl+ArrowDown', 'Ctrl+ArrowLeft', 'Ctrl+ArrowRight', 'Ctrl+Space'
]);

const FUNCTION_KEY = /^F([1-9]|1[0-9]|2[0-4])$/;

function partsOf(chord: string): { mods: Set<string>; key: string } {
  const parts = chord.split('+');
  const key = parts.pop() ?? '';
  return { mods: new Set(parts), key };
}

/** The reason a snippet can't have this combination; null when it can. */
export function shortcutProblem(chord: string, ctx: ShortcutContext): string | null {
  const c = normalizeChord(chord);
  if (!c) return 'This key can’t be used';
  const mac = ctx.mac ?? isMac;
  const label = formatChord(c, mac);
  const { mods, key } = partsOf(c);

  const command = buildKeymap(ctx.bindings).get(c);
  if (command) return `${label} is used by “${ctx.commandLabel?.(command) ?? command}”`;
  const other = ctx.snippets.find((s) => s.id !== ctx.exceptId && normalizeChord(s.shortcut) === c);
  if (other) return `${label} is used by the snippet “${other.name}”`;
  if ((mac ? MAC_KEYS : WINDOWS_KEYS).has(c)) return `${label} belongs to ${mac ? 'macOS' : 'Windows'}`;
  if (!mac && mods.has('Meta')) return 'Combinations with the Windows key belong to Windows';

  if (!FUNCTION_KEY.test(key)) {
    if (!mods.has('Ctrl') && !mods.has('Alt') && !mods.has('Meta')) return `${label} is for typing: add ${mac ? '⌘, ⌥ or ⌃' : 'Ctrl or Alt'}`;
    if (mac && mods.has('Alt') && !mods.has('Ctrl') && !mods.has('Meta') && (key.length === 1 || key === 'Space'))
      return `${label} types a character on a Mac: add ⌘ or ⌃`;
    // Ctrl+C, Ctrl+D, Ctrl+[ (Esc)...: without them a terminal is hard to use.
    if (mods.has('Ctrl') && mods.size === 1 && /^([A-Z[\]\\/]|Space)$/.test(key)) return `${label} is a key of the terminal`;
  }
  return null;
}

/** What the user gives up with an allowed combination; null when nothing. */
export function shortcutWarning(chord: string, mac: boolean = isMac): string | null {
  const c = normalizeChord(chord);
  if (!c) return null;
  const { mods, key } = partsOf(c);
  if (FUNCTION_KEY.test(key) && !mods.has('Meta') && mods.size < 2) return 'Programs in the terminal, such as mc and htop, no longer get this key';
  if (!mac && mods.has('Ctrl') && mods.has('Alt') && !mods.has('Shift') && key.length === 1)
    return 'Some keyboard layouts type a character with these keys (AltGr)';
  if ((mods.has('Ctrl') || mods.has('Alt')) && mods.size === 1) return 'Programs in the terminal no longer get this key';
  // Ctrl+Shift+6 is Ctrl+^ (the break key of Cisco devices), Ctrl+Shift+2 is Ctrl+@.
  if (c === 'Ctrl+Shift+6' || c === 'Ctrl+Shift+2') return 'Programs in the terminal no longer get this key';
  return null;
}

/** The combinations offered by themselves: Alt+Shift+1 to 9; macOS ⌥⌘1 to 9 (Option+Shift types characters there). */
export const suggestedShortcuts = (mac: boolean = isMac): string[] =>
  [1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => (mac ? `Alt+Meta+${n}` : `Alt+Shift+${n}`));

/** The next free suggested combination ('' when all nine are taken). */
export function freeShortcut(ctx: ShortcutContext): string {
  return suggestedShortcuts(ctx.mac).find((c) => !shortcutProblem(c, ctx)) ?? '';
}

/** The snippet a combination runs; a command's key binding wins over it. */
export function snippetForChord<T extends Pick<Snippet, 'shortcut'>>(chord: string, snippets: T[], bindings: Bindings): T | undefined {
  if (!chord) return undefined;
  const snippet = snippets.find((s) => !!s.shortcut && normalizeChord(s.shortcut) === chord);
  return snippet && !buildKeymap(bindings).has(chord) ? snippet : undefined;
}

/** An imported shortcut on this system: Alt+Shift+1..9 and ⌥⌘1..9 stand for each other. */
export function localShortcut(chord: string, mac: boolean = isMac): string {
  const c = normalizeChord(chord);
  const m = (mac ? /^Alt\+Shift\+([1-9])$/ : /^Alt\+Meta\+([1-9])$/).exec(c);
  return m ? (mac ? `Alt+Meta+${m[1]}` : `Alt+Shift+${m[1]}`) : c;
}

/**
 * The shortcuts of imported snippets (stored without them): those still free here, each given once, and how many
 * could not be kept. `ctx.snippets` are the snippets now, the imported ones included.
 */
export function assignImported(wanted: { id: string; shortcut: string }[], ctx: ShortcutContext): { assigned: Map<string, string>; dropped: number } {
  const assigned = new Map<string, string>();
  const now = ctx.snippets.map((s) => ({ ...s }));
  for (const w of wanted) {
    const chord = localShortcut(w.shortcut, ctx.mac);
    const s = now.find((x) => x.id === w.id);
    if (!s || !chord || shortcutProblem(chord, { ...ctx, snippets: now, exceptId: w.id })) continue;
    s.shortcut = chord;
    assigned.set(w.id, chord);
  }
  return { assigned, dropped: wanted.length - assigned.size };
}
