/**
 * Local terminals with administrator rights (Windows): whether this copy can open them, and which panes are one.
 */
import { create } from 'zustand';
import { api } from '@/bridge/api';
import type { AdminTerminals, SessionConfig } from '@shared/types';

/** 'none' until the host has answered, and on macOS. */
export const useAdminTerminals = create<{ mode: AdminTerminals }>(() => ({ mode: 'none' }));

export async function loadAdminTerminals(): Promise<void> {
  try {
    useAdminTerminals.setState({ mode: (await api.app.info()).adminTerminals ?? 'none' });
  } catch {
    /* stays 'none' */
  }
}

/** The program of this session runs (or would run) as administrator: asked for, or everything here does. */
export function runsAsAdmin(s: Pick<SessionConfig, 'protocol' | 'local'> | undefined, mode: AdminTerminals): boolean {
  return s?.protocol === 'local' && (mode === 'always' || (mode === 'prompt' && !!s.local.elevated));
}

/** Shells that make sense as administrator: not WSL, whose root has nothing to do with Windows' administrators. */
export const canRunAsAdmin = (shell: { id: string }): boolean => !shell.id.startsWith('wsl:');
