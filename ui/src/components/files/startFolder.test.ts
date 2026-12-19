import { describe, expect, it, vi } from 'vitest';
import { createDefaultSession } from '@shared/defaults';
import type { SessionConfig, ShellFolderResult } from '@shared/types';
import { chooseStartFolder, defaultRemoteFolder, followsShell, goToTerminalFolder, startFolder, terminalFolder } from './startFolder';

const HOME = '/home/demo';
const ssh = (ssh: Partial<SessionConfig['ssh']> = {}, rest: Partial<SessionConfig> = {}): SessionConfig => {
  const s = createDefaultSession({ host: 'web-01.example.com', ...rest });
  s.ssh = { ...s.ssh, ...ssh };
  return s;
};
const answer = (r: ShellFolderResult) => vi.fn(async () => r);

describe('the start folder of SFTP opened from a terminal', () => {
  it('follows the shell by default, also for sessions saved before the switch existed', () => {
    expect(createDefaultSession().ssh.sftpFollowShell).toBe(true);
    expect(followsShell(ssh())).toBe(true);
    const old = ssh();
    delete (old.ssh as Partial<SessionConfig['ssh']>).sftpFollowShell;
    expect(followsShell(old)).toBe(true);
    expect(followsShell(ssh({ sftpFollowShell: false }))).toBe(false);
    expect(followsShell(ssh({}, { protocol: 's3' }))).toBe(false);
  });

  it('without the terminal: the initial remote folder, else home', () => {
    expect(defaultRemoteFolder(ssh(), HOME)).toBe(HOME);
    expect(defaultRemoteFolder(ssh({ sftpStartPath: '/srv/app' }), HOME)).toBe('/srv/app');
  });

  it("the terminal's folder wins over the initial remote folder when it is known", () => {
    expect(chooseStartFolder(ssh(), HOME, { path: '/var/log' })).toBe('/var/log');
    expect(chooseStartFolder(ssh({ sftpStartPath: '/srv/app' }), HOME, { path: '/var/log' })).toBe('/var/log');
  });

  it('an unknown folder, no answer, or the switch off: the default', () => {
    expect(chooseStartFolder(ssh({ sftpStartPath: '/srv/app' }), HOME, { reason: 'mc is running in the terminal' })).toBe('/srv/app');
    expect(chooseStartFolder(ssh(), HOME, { reason: 'no answer within 2 s' })).toBe(HOME);
    expect(chooseStartFolder(ssh(), HOME, null)).toBe(HOME);
    expect(chooseStartFolder(ssh({ sftpFollowShell: false }), HOME, { path: '/var/log' })).toBe(HOME);
  });

  it('asks the server only when the session follows the shell', async () => {
    const ask = answer({ path: '/var/log' });
    expect(await startFolder(ssh(), 'pane#1', HOME, ask)).toBe('/var/log');
    expect(ask).toHaveBeenCalledWith('pane#1');

    const notAsked = answer({ path: '/var/log' });
    expect(await startFolder(ssh({ sftpFollowShell: false, sftpStartPath: '/srv' }), 'pane#1', HOME, notAsked)).toBe('/srv');
    expect(notAsked).not.toHaveBeenCalled();
  });

  it('a failed question is a reason, not an error', async () => {
    const failing = vi.fn(async (): Promise<ShellFolderResult> => {
      throw new Error('Not connected');
    });
    expect(await terminalFolder('pane#1', failing)).toEqual({ reason: 'Not connected' });
    expect(await startFolder(ssh({ sftpStartPath: '/srv' }), 'pane#1', HOME, failing)).toBe('/srv');
    // An empty answer (an older host without the channel answers null)
    expect(await terminalFolder('pane#1', vi.fn(async () => null as unknown as ShellFolderResult))).toEqual({ reason: 'no answer' });
  });

  it('the Terminal folder button goes there, or stays and says why', async () => {
    const go = vi.fn();
    await goToTerminalFolder('pane#1', go, answer({ path: '/etc' }));
    expect(go).toHaveBeenCalledWith('/etc');

    go.mockClear();
    await goToTerminalFolder('pane#1', go, answer({ reason: 'htop is running in the terminal' }));
    expect(go).not.toHaveBeenCalled();
  });
});
