import { describe, expect, it } from 'vitest';
import { createLocalSession, normalizeSession, sessionLabel } from '@shared/defaults';
import { sessionSubtitle } from '@/components/layout/sessionVisuals';
import { canRunAsAdmin, runsAsAdmin } from './adminTerminals';

const shell = { id: 'cmd', name: 'Command Prompt', command: '"C:\\Windows\\System32\\cmd.exe"', environment: [], isDefault: true };

describe('administrator terminals', () => {
  it('marks a local session that asked for it, and every local one when the app runs as administrator', () => {
    const normal = createLocalSession(shell);
    const admin = createLocalSession(shell, undefined, true);
    const ssh = normalizeSession({ protocol: 'ssh', local: { ...admin.local } });
    expect([normal, admin, ssh].map((s) => runsAsAdmin(s, 'prompt'))).toEqual([false, true, false]);
    expect([normal, admin, ssh].map((s) => runsAsAdmin(s, 'always'))).toEqual([true, true, false]);
    expect([normal, admin, ssh].map((s) => runsAsAdmin(s, 'none'))).toEqual([false, false, false]);
    expect(runsAsAdmin(undefined, 'always')).toBe(false);
  });

  it('is off for new and older saved sessions', () => {
    expect(createLocalSession(shell).local.elevated).toBe(false);
    expect(normalizeSession({ protocol: 'local', local: { command: 'cmd.exe', startDir: '' } as never }).local.elevated).toBe(false);
  });

  it('shows in the line under a saved session, not in its name', () => {
    const admin = createLocalSession(shell, undefined, true);
    expect(sessionSubtitle(admin)).toBe('cmd · ~ · administrator');
    expect(sessionLabel(admin)).toBe('cmd');
  });

  it('is not offered for WSL', () => {
    expect(['cmd', 'pwsh', 'git-bash', 'wsl:Ubuntu'].map((id) => canRunAsAdmin({ id }))).toEqual([true, true, true, false]);
  });
});
