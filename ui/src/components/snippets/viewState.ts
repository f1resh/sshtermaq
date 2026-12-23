/**
 * Remembered state of the sidebar's lists (state.json): which list it shows ('sidebar.view'), the Snippets list's
 * "This session" filter ('snippets.onlySession') and its collapsed folders ('snippets.collapsed').
 * initSnippetsViewState() loads them once, then saves every change.
 */
import { create } from 'zustand';
import { api } from '@/bridge/api';
import { useUi, type SidebarView } from '@/store/ui';

const VIEW_KEY = 'sidebar.view';
const ONLY_SESSION_KEY = 'snippets.onlySession';
const COLLAPSED_KEY = 'snippets.collapsed';

interface CollapsedState {
  collapsed: ReadonlySet<string>;
  setCollapsed(path: string, value: boolean): void;
  setAll(paths: string[]): void;
}

let loaded = false;

export const useSnippetFolders = create<CollapsedState>((set, get) => ({
  collapsed: new Set(),
  setCollapsed(path, value) {
    const prev = get().collapsed;
    if (prev.has(path) === value) return;
    const next = new Set(prev);
    if (value) next.add(path);
    else next.delete(path);
    set({ collapsed: next });
  },
  setAll(paths) {
    set({ collapsed: new Set(paths) });
  }
}));

/** Snippets whose text is shown in the list, by id. For this window only: all are closed after a restart. */
interface OpenedState {
  opened: ReadonlySet<string>;
  setOpened(id: string, value: boolean): void;
  closeAll(): void;
}

export const useOpenedSnippets = create<OpenedState>((set, get) => ({
  opened: new Set(),
  setOpened(id, value) {
    const prev = get().opened;
    if (prev.has(id) === value) return;
    const next = new Set(prev);
    if (value) next.add(id);
    else next.delete(id);
    set({ opened: next });
  },
  closeAll() {
    if (get().opened.size) set({ opened: new Set() });
  }
}));

let started = false;

export function initSnippetsViewState(): void {
  if (started) return;
  started = true;
  const save = (key: string, value: unknown) => {
    if (loaded) api.app.setState(key, value).catch(() => undefined);
  };
  useUi.subscribe((s, prev) => {
    if (s.sidebarView !== prev.sidebarView) save(VIEW_KEY, s.sidebarView);
    if (s.snippetsOnlySession !== prev.snippetsOnlySession) save(ONLY_SESSION_KEY, s.snippetsOnlySession);
  });
  useSnippetFolders.subscribe((s, prev) => {
    if (s.collapsed !== prev.collapsed) save(COLLAPSED_KEY, [...s.collapsed]);
  });
  Promise.all([
    api.app.getState<SidebarView>(VIEW_KEY),
    api.app.getState<boolean>(ONLY_SESSION_KEY),
    api.app.getState<string[]>(COLLAPSED_KEY)
  ])
    .then(([view, only, collapsed]) => {
      // A choice made before the saved state arrived wins.
      const ui = useUi.getState();
      if ((view === 'snippets' || view === 'sessions') && ui.sidebarView === 'sessions') ui.setSidebarView(view);
      if (typeof only === 'boolean' && !ui.snippetsOnlySession) ui.setSnippetsOnlySession(only);
      if (Array.isArray(collapsed) && useSnippetFolders.getState().collapsed.size === 0)
        useSnippetFolders.getState().setAll(collapsed.filter((x) => typeof x === 'string'));
    })
    .catch(() => undefined)
    .finally(() => (loaded = true));
}
