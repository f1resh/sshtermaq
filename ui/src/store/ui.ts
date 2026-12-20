/**
 * Transient UI state: which dialog is open, command palette, sidebar search.
 * Dialog components are rendered by <DialogHost/> based on `dialog.type`.
 */
import { create } from 'zustand';
import type { ImportSource, SessionConfig, Snippet, SnippetSyntax } from '@shared/types';
import type { ChromeInsets } from '@shared/ipc';
import { isMac } from '@shared/platform';

export type DialogState =
  | { type: 'sessionEditor'; sessionId?: string; draft?: SessionConfig; folder?: string; section?: string }
  | { type: 'settings'; section?: string }
  | { type: 'import'; source: ImportSource | 'json' }
  | { type: 'keygen' }
  | { type: 'about' }
  | { type: 'eventLog'; paneId: string }
  | { type: 'quickConnect'; initial?: string }
  /** A new snippet when snippetId is empty; draft prefills it (folder, text, session tags). */
  | { type: 'snippetEditor'; snippetId?: string; draft?: Partial<Snippet> }
  | {
      /** The values a snippet asks for ({{?Name}}), see askSnippetValues() in components/snippets/runSnippet.ts. */
      type: 'snippetValues';
      title: string;
      fields: { name: string; value: string; secret: boolean }[];
      confirmLabel: string;
      onSubmit: (values: Record<string, string>) => void;
    }
  | {
      type: 'confirm';
      title: string;
      message: string;
      /** Shown under the message as it is, in a monospace box (a command, a path). */
      details?: string;
      /** Syntax colours of the details, when they are a command. */
      detailsSyntax?: Exclude<SnippetSyntax, 'auto' | 'none'>;
      /** A checkbox under the message ("Don't ask again"); its state goes to onConfirm. */
      option?: string;
      confirmLabel?: string;
      danger?: boolean;
      onConfirm: (option: boolean) => void;
      onCancel?: () => void;
    }
  | {
      type: 'input';
      title: string;
      label: string;
      initial?: string;
      placeholder?: string;
      confirmLabel?: string;
      validate?: (v: string) => string | null;
      onSubmit: (value: string) => void;
    };

export type SidebarView = 'sessions' | 'snippets';

export interface UiState {
  dialog: DialogState | null;
  paletteOpen: boolean;
  paletteMode: 'all' | 'sessions' | 'commands';
  /** Sidebar search text. */
  sidebarFilter: string;
  /** Which list the sidebar shows (remembered in state.json, 'sidebar.view'). */
  sidebarView: SidebarView;
  /** Snippets list: search text, and the "This session" filter (remembered, 'snippets.onlySession'). */
  snippetsFilter: string;
  snippetsOnlySession: boolean;
  fullscreen: boolean;
  windowFocused: boolean;
  /** Room the OS keeps over the title bar (macOS: the traffic lights), CSS px. */
  chromeInsets: ChromeInsets;
  maximized: boolean;
  /** Tab whose title is being edited inline in the tab strip (null = none). */
  renamingTabId: string | null;
  /** The pane whose header shows the rename field (split tabs). */
  renamingPaneId: string | null;
  /** Initial query of the command palette when it opens (e.g. '>' or '@'). */
  paletteQuery: string;
  /**
   * Last request to give a pane keyboard focus (e.g. clicking its tab). The pane focuses its terminal, or the
   * password / passphrase prompt shown over it; `seq` changes on every request.
   */
  focusRequest: { paneId: string; seq: number } | null;
  /** SFTP side panels: tab id -> the pane whose remote files the tab's panel shows. */
  sftpPanels: Record<string, string>;

  openDialog(d: DialogState): void;
  closeDialog(): void;
  setPalette(open: boolean, mode?: UiState['paletteMode']): void;
  setSidebarFilter(v: string): void;
  setSidebarView(v: SidebarView): void;
  setSnippetsFilter(v: string): void;
  setSnippetsOnlySession(v: boolean): void;
  set(patch: Partial<Pick<UiState, 'fullscreen' | 'windowFocused' | 'maximized' | 'chromeInsets'>>): void;
  setRenamingPane(paneId: string | null): void;
  setRenamingTab(tabId: string | null): void;
  /** Opens the palette with a prefilled query (mode derived from the prefix). */
  openPalette(query?: string): void;
  requestPaneFocus(paneId: string): void;
  /** Shows the tab's SFTP panel for `paneId`, or closes it (null). */
  setSftpPanel(tabId: string, paneId: string | null): void;
}

export const useUi = create<UiState>((set) => ({
  dialog: null,
  paletteOpen: false,
  paletteMode: 'all',
  sidebarFilter: '',
  sidebarView: 'sessions',
  snippetsFilter: '',
  snippetsOnlySession: false,
  fullscreen: false,
  windowFocused: true,
  // macOS until the host reports them: about where the traffic lights are (none in full screen).
  chromeInsets: { left: isMac ? 78 : 0, right: 0 },
  maximized: false,
  renamingTabId: null,
  renamingPaneId: null,
  paletteQuery: '',
  focusRequest: null,
  sftpPanels: {},
  openDialog: (dialog) => set({ dialog, paletteOpen: false }),
  closeDialog: () => set({ dialog: null }),
  setPalette: (paletteOpen, paletteMode = 'all') =>
    set({ paletteOpen, paletteMode, paletteQuery: paletteMode === 'commands' ? '>' : paletteMode === 'sessions' ? '@' : '' }),
  setSidebarFilter: (sidebarFilter) => set({ sidebarFilter }),
  setSidebarView: (sidebarView) => set({ sidebarView }),
  setSnippetsFilter: (snippetsFilter) => set({ snippetsFilter }),
  setSnippetsOnlySession: (snippetsOnlySession) => set({ snippetsOnlySession }),
  set: (patch) => set(patch),
  setRenamingTab: (renamingTabId) => set({ renamingTabId }),
  setRenamingPane: (renamingPaneId) => set({ renamingPaneId }),
  openPalette: (query = '') =>
    set({
      paletteOpen: true,
      paletteQuery: query,
      paletteMode: query.startsWith('>') ? 'commands' : query.startsWith('@') ? 'sessions' : 'all'
    }),
  requestPaneFocus: (paneId) => set((s) => ({ focusRequest: { paneId, seq: (s.focusRequest?.seq ?? 0) + 1 } })),
  setSftpPanel: (tabId, paneId) =>
    set((s) => {
      if ((s.sftpPanels[tabId] ?? null) === paneId) return {};
      const sftpPanels = { ...s.sftpPanels };
      if (paneId) sftpPanels[tabId] = paneId;
      else delete sftpPanels[tabId];
      return { sftpPanels };
    })
}));

interface ConfirmOptions {
  title: string;
  message: string;
  details?: string;
  detailsSyntax?: Exclude<SnippetSyntax, 'auto' | 'none'>;
  confirmLabel?: string;
  danger?: boolean;
}

/** Promise-based confirm helper built on the 'confirm' dialog. */
export function confirmDialog(opts: ConfirmOptions): Promise<boolean> {
  return confirmWithOption(opts).then((r) => r.ok);
}

/** confirmDialog with a checkbox (`option` is its label); `checked` is its state when confirmed. */
export function confirmWithOption(opts: ConfirmOptions & { option?: string }): Promise<{ ok: boolean; checked: boolean }> {
  return new Promise((resolve) => {
    useUi.getState().openDialog({
      type: 'confirm',
      ...opts,
      onConfirm: (checked) => resolve({ ok: true, checked }),
      onCancel: () => resolve({ ok: false, checked: false })
    });
  });
}

/** Promise-based text input helper built on the 'input' dialog. Resolves null when cancelled. */
export function inputDialog(opts: {
  title: string;
  label: string;
  initial?: string;
  placeholder?: string;
  confirmLabel?: string;
  validate?: (v: string) => string | null;
}): Promise<string | null> {
  return new Promise((resolve) => {
    let done = false;
    const unsub = useUi.subscribe((s) => {
      if (!done && s.dialog?.type !== 'input') {
        done = true;
        unsub();
        resolve(null);
      }
    });
    useUi.getState().openDialog({
      type: 'input',
      ...opts,
      onSubmit: (v) => {
        done = true;
        unsub();
        resolve(v);
      }
    });
  });
}
