/**
 * Where the server side starts when SFTP is opened from an SSH terminal (the SFTP side panel, a file manager linked to
 * the terminal): the folder the terminal's shell is in, when the session follows it ("Open in the terminal's folder",
 * on by default) and the server can tell for sure (sftp.shellFolder); otherwise the session's initial remote folder,
 * else the home folder. A folder that turns out not to list falls back to that default too (the callers do).
 */
import { api } from '@/bridge/api';
import { toast } from '@/components/ui';
import type { SessionConfig, ShellFolderResult } from '@shared/types';

/** The session asks for the terminal's folder (SSH, the switch not turned off; sessions saved before it count as on). */
export function followsShell(session: SessionConfig): boolean {
  return session.protocol === 'ssh' && session.ssh.sftpFollowShell !== false;
}

/** The folder when the terminal's isn't used: the initial remote folder, else home. */
export function defaultRemoteFolder(session: SessionConfig, home: string): string {
  return session.ssh.sftpStartPath || home;
}

/** The start folder from what the server said about the terminal (null: not asked). */
export function chooseStartFolder(session: SessionConfig, home: string, shell: ShellFolderResult | null): string {
  if (shell?.path && followsShell(session)) return shell.path;
  return defaultRemoteFolder(session, home);
}

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** The terminal's folder, or why it is unknown (a failed call is a reason too). */
export async function terminalFolder(connId: string, ask = api.sftp.shellFolder): Promise<ShellFolderResult> {
  try {
    const r = await ask(connId);
    return r?.path ? { path: r.path } : { reason: r?.reason || 'no answer' };
  } catch (e) {
    return { reason: errorText(e) };
  }
}

/**
 * The "Terminal folder" button: asks again and goes there (go(path)); when the folder isn't known, says why and stays
 * put. Works whatever the session's switch says (the click is the question).
 */
export async function goToTerminalFolder(connId: string, go: (path: string) => void, ask = api.sftp.shellFolder): Promise<void> {
  const r = await terminalFolder(connId, ask);
  if (r.path) go(r.path);
  else toast.info('Staying in this folder', `The terminal's folder isn't known: ${r.reason}.`);
}

/** The start folder of a terminal's connection: asks the server only when the session follows the shell. */
export async function startFolder(session: SessionConfig, connId: string, home: string, ask = api.sftp.shellFolder): Promise<string> {
  const shell = followsShell(session) ? await terminalFolder(connId, ask) : null;
  return chooseStartFolder(session, home, shell);
}
