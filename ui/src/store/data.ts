/**
 * Stores mirroring host-side data: saved sessions/folders, snippets, settings, pending prompts.
 * Call `initDataStores()` once at startup (App.tsx); it loads data and subscribes to host change events.
 */
import { create } from 'zustand';
import { api } from '@/bridge/api';
import { createDefaultSettings, normalizeSettings } from '@shared/defaults';
import type { AppSettings, DeepPartial, PromptRequest, PromptResponse, SessionConfig, Snippet } from '@shared/types';

/* -------------------------------------------------------------------------- */

interface SessionsState {
  sessions: SessionConfig[];
  folders: string[];
  loaded: boolean;
  reload(): Promise<void>;
  byId(id: string | null | undefined): SessionConfig | undefined;
}

export const useSessions = create<SessionsState>((set, get) => ({
  sessions: [],
  folders: [],
  loaded: false,
  async reload() {
    const [sessions, folders] = await Promise.all([api.sessions.list(), api.sessions.folders()]);
    set({ sessions, folders, loaded: true });
  },
  byId(id) {
    return id ? get().sessions.find((s) => s.id === id) : undefined;
  }
}));

/* -------------------------------------------------------------------------- */

interface SnippetsState {
  snippets: Snippet[];
  /** Folders of the snippets tree (explicit and implied, with parents, sorted). */
  folders: string[];
  loaded: boolean;
  reload(): Promise<void>;
  byId(id: string | null | undefined): Snippet | undefined;
}

export const useSnippets = create<SnippetsState>((set, get) => ({
  snippets: [],
  folders: [],
  loaded: false,
  async reload() {
    const { snippets, folders } = await api.snippets.list();
    set({ snippets, folders, loaded: true });
  },
  byId(id) {
    return id ? get().snippets.find((s) => s.id === id) : undefined;
  }
}));

/* -------------------------------------------------------------------------- */

interface SettingsState {
  settings: AppSettings;
  loaded: boolean;
  update(patch: DeepPartial<AppSettings>): Promise<void>;
}

export const useSettings = create<SettingsState>((set) => ({
  settings: createDefaultSettings(),
  loaded: false,
  async update(patch) {
    const s = await api.settings.update(patch);
    set({ settings: normalizeSettings(s) });
  }
}));

/* -------------------------------------------------------------------------- */

interface PromptsState {
  pending: PromptRequest[];
  respond(id: string, response: PromptResponse): void;
}

export const usePrompts = create<PromptsState>((set, get) => ({
  pending: [],
  respond(id, response) {
    api.prompts.respond(id, response);
    set({ pending: get().pending.filter((p) => p.id !== id) });
  }
}));

/* -------------------------------------------------------------------------- */

let loading: Promise<void> | undefined;

/**
 * Loads settings and sessions once. Every call waits for that one load: React's StrictMode runs the startup effect
 * twice in development, and the second call must not report "ready" before the settings are there.
 */
export function initDataStores(): Promise<void> {
  loading ??= loadDataStores();
  return loading;
}

async function loadDataStores(): Promise<void> {
  api.sessions.onChanged(() => void useSessions.getState().reload());
  api.snippets.onChanged(() => void useSnippets.getState().reload());
  api.settings.onChanged((s) => useSettings.setState({ settings: normalizeSettings(s) }));
  api.prompts.onPrompt((p) => usePrompts.setState((st) => ({ pending: [...st.pending, p] })));
  api.prompts.onCancel((id) => usePrompts.setState((st) => ({ pending: st.pending.filter((p) => p.id !== id) })));

  const [settings] = await Promise.all([api.settings.get(), useSessions.getState().reload()]);
  // Not awaited: the window does not wait for the Snippets list.
  useSnippets
    .getState()
    .reload()
    .catch((e: unknown) => console.warn('Snippets could not be loaded', e));
  useSettings.setState({ settings: normalizeSettings(settings), loaded: true });
}
