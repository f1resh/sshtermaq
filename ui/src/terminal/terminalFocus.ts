/**
 * The active terminal takes the keyboard when the app comes to the front (Alt+Tab, the taskbar, a click), when a
 * menu closes and leaves the keyboard nowhere, and when the command palette closes (CommandPalette.tsx), so typing
 * works without a click on the terminal first. It stays where it is while a dialog, the command palette or a menu is
 * open and while a text field has it (the search, a file name being typed, the find bar, a password prompt).
 */
import { focusTabPane } from '@/commands/actions';
import { onContextMenuClosed } from '@/components/ui/ContextMenu';
import { useWorkspace } from '@/store/workspace';

const OPEN_ABOVE = '.modal-overlay, .palette-overlay, .ctx-menu';
const TEXT_FIELD = 'input, textarea, select, [contenteditable]';

export function focusTerminalIfFree(): void {
  if (document.querySelector(OPEN_ABOVE)) return;
  const el = document.activeElement;
  if (el?.matches(TEXT_FIELD) && !el.closest('.xterm')) return;
  const ws = useWorkspace.getState();
  const tab = ws.tabs.find((t) => t.id === ws.activeTabId);
  if (tab && ws.panes[tab.activePaneId]?.kind !== 'files') focusTabPane(tab.id);
}

export function installTerminalFocus(): () => void {
  // The page's own event rather than the host's message: when a click brings the app to the front, this comes before
  // the click, which then puts the keyboard where the user clicked.
  const onFocus = (e: FocusEvent) => {
    if (e.target === window) focusTerminalIfFree();
  };
  window.addEventListener('focus', onFocus);
  const off = onContextMenuClosed(() => {
    if (!document.activeElement || document.activeElement === document.body) focusTerminalIfFree();
  });
  return () => {
    window.removeEventListener('focus', onFocus);
    off();
  };
}
