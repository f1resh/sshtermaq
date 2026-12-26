/**
 * Keybindings: store-backed lookup + the global keydown listener. The chord format and the pure
 * parse/match helpers live in ./chords.ts (re-exported here so callers have a single import).
 *
 * Bindings come from settings.keybindings merged over DEFAULT_KEYBINDINGS. The listener runs in the
 * CAPTURE phase on window, so app shortcuts never reach xterm.js (which listens on its helper textarea).
 * Snippet shortcuts (stored with the snippets) come after them.
 */
import type { CommandId, Snippet } from '@shared/types';
import { snippetForChord } from '@/components/snippets/shortcuts';
import { useSettings, useSnippets } from '@/store/data';
import { useUi } from '@/store/ui';
import { buildKeymap, chordOf, formatChord, shouldHandle, type Bindings } from './chords';

export {
  buildKeymap,
  chordOf,
  formatChord,
  keyOf,
  matchChord,
  normalizeChord,
  shouldHandle,
  type Bindings,
  type KeyLike
} from './chords';

/* -------------------------------------------------------------------------- */
/* Lookup (cached per settings.keybindings object identity)                    */
/* -------------------------------------------------------------------------- */

let cacheSource: Bindings | null = null;
let cacheMap = new Map<string, CommandId>();
let cacheById = new Map<CommandId, string>();

function ensureCache(): void {
  const src = useSettings.getState().settings.keybindings ?? {};
  if (src === cacheSource) return;
  cacheSource = src;
  cacheMap = buildKeymap(src);
  cacheById = new Map();
  for (const [chord, id] of cacheMap) if (!cacheById.has(id)) cacheById.set(id, chord);
}

/** The command bound to this event under the current settings, if any. */
export function matchKeybinding(e: Pick<KeyboardEvent, 'key' | 'code' | 'ctrlKey' | 'altKey' | 'shiftKey' | 'metaKey'>): CommandId | null {
  const chord = chordOf(e);
  if (!chord) return null;
  ensureCache();
  return cacheMap.get(chord) ?? null;
}

/** Canonical chord currently bound to a command ('' when unbound). */
export function keybindingFor(id: CommandId): string {
  ensureCache();
  return cacheById.get(id) ?? '';
}

/** Display string for a command's shortcut ('' when unbound). */
export function shortcutLabel(id: CommandId): string {
  return formatChord(keybindingFor(id));
}

/** React hook variant: re-renders when keybindings change. */
export function useShortcutLabel(id: CommandId): string {
  useSettings((s) => s.settings.keybindings);
  return shortcutLabel(id);
}

/* -------------------------------------------------------------------------- */
/* Global listener                                                             */
/* -------------------------------------------------------------------------- */

/** True for focused elements that consume plain typing (inputs, textareas, contenteditable) — not xterm's textarea. */
export function isTextEntry(el: Element | null): boolean {
  if (!el) return false;
  const h = el as HTMLElement;
  if (h.classList?.contains('xterm-helper-textarea')) return false;
  if (h.isContentEditable) return true;
  if (el instanceof HTMLTextAreaElement) return true;
  if (el instanceof HTMLSelectElement) return true;
  if (el instanceof HTMLInputElement) {
    const t = (el.type || 'text').toLowerCase();
    return !['checkbox', 'radio', 'button', 'submit', 'reset', 'range', 'color', 'file', 'image'].includes(t);
  }
  return false;
}

/** Elements can opt out of global shortcuts (e.g. a keybinding recorder) with data-capture-keys. */
function capturesKeys(el: Element | null): boolean {
  return !!(el as HTMLElement | null)?.closest?.('[data-capture-keys]');
}

/** ...or keep some chords for themselves with data-own-keys="Meta+F Meta+D" (the file lists: components/files/listKeys.ts). */
function ownsChord(el: Element | null, e: KeyboardEvent): boolean {
  const owner = (el as HTMLElement | null)?.closest?.('[data-own-keys]') as HTMLElement | null;
  return !!owner?.dataset.ownKeys && owner.dataset.ownKeys.split(' ').includes(chordOf(e));
}

/**
 * macOS: ⌘C is both the terminal's Copy and the system's. Text selected elsewhere on the page (an opened snippet) is
 * what the user means then, unless the keyboard is in the terminal.
 */
function copiesPageText(id: CommandId, e: KeyboardEvent, active: Element | null): boolean {
  if (id !== 'term.copy' || chordOf(e) !== 'Meta+C' || active?.classList.contains('xterm-helper-textarea')) return false;
  return !!window.getSelection()?.toString();
}

/**
 * Installs the global keydown listener (capture phase, so xterm never sees app shortcuts).
 * `run` executes a matched command, `runSnippet` the snippet with that shortcut. Returns an uninstall function.
 */
export function installKeybindings(run: (id: CommandId) => void, runSnippet: (s: Snippet) => void): () => void {
  /** A snippet's shortcut works where typing goes to the terminal: not in a dialog, the palette or a text field. */
  const onSnippetKey = (e: KeyboardEvent, active: Element | null) => {
    const snippet = snippetForChord(chordOf(e), useSnippets.getState().snippets, useSettings.getState().settings.keybindings ?? {});
    // AltGr is Ctrl+Alt on Windows, but it types a character.
    if (!snippet || e.getModifierState?.('AltGraph')) return;
    const ui = useUi.getState();
    if (ui.dialog !== null || ui.paletteOpen || isTextEntry(active)) return;
    e.preventDefault();
    e.stopPropagation();
    if (!e.repeat) runSnippet(snippet);   // a held key runs it once
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.defaultPrevented || e.isComposing) return;
    const active = document.activeElement;
    if (capturesKeys(active) || ownsChord(active, e)) return;
    const id = matchKeybinding(e);
    if (!id) {
      onSnippetKey(e, active);
      return;
    }
    if (copiesPageText(id, e, active)) return;
    const ui = useUi.getState();
    const dialogOpen = ui.dialog !== null;
    const textEntryFocused = isTextEntry(active);
    // The palette handles its own keys except its own toggle chord and fullscreen.
    if (ui.paletteOpen && id !== 'app.commandPalette' && id !== 'app.fullscreen') return;
    if (!shouldHandle(id, e, { dialogOpen, textEntryFocused })) {
      // Swallow repeats of a bound chord so a held key doesn't leak into the terminal.
      if (e.repeat && !dialogOpen && !textEntryFocused) {
        e.preventDefault();
        e.stopPropagation();
      }
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    run(id);
  };
  window.addEventListener('keydown', onKeyDown, true);
  return () => window.removeEventListener('keydown', onKeyDown, true);
}
