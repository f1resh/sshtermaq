/**
 * SFTP opened from an SSH terminal starts in the folder its shell is in ("Open in the terminal's folder", on by
 * default), against the mock backend: the demo shell of web-01 answers `cd`, `cd -` and `pwd` with folders of the mock
 * server (src/bridge/mock/sftp.ts: home /home/demo, /var/log, /etc, /tmp, ...), and while `htop` runs (until Ctrl+C)
 * the folder isn't known, as on a real server with a program in front of the shell.
 */
import { expect, type Locator, type Page } from '@playwright/test';
import { test } from './fixtures';
import { editorPage, editSession, sessionItem, terminalText, useDomRenderer } from './helpers';

const HOME = '/home/demo';
const pathBox = (page: Page) => page.getByRole('textbox', { name: 'Path' });
const panelOf = (page: Page) => page.locator('.sftp').first();
const row = (panel: Locator, path: string) => panel.getByTitle(path, { exact: true });
const sftpButton = (page: Page) => page.getByRole('contentinfo').getByRole('button', { name: 'SFTP', exact: true });
const serverSide = (page: Page) => page.locator('section[data-pane-side="remote"]');
/** The session editor's "Initial remote folder" box (its label isn't tied to the input). */
const startFolderBox = (dialog: Locator) =>
  dialog.locator('.dlg-field', { has: dialog.page().getByText('Initial remote folder', { exact: true }) }).getByRole('textbox');
const toggle = (dialog: Locator, label: string) =>
  dialog.locator('.dlg-row', { has: dialog.page().getByText(label, { exact: true }) });

/** Connects web-01 in a tab and waits for its prompt. */
async function connectWeb01(page: Page): Promise<void> {
  await sessionItem(page, 'web-01').dblclick();
  await expect(terminalText(page)).toContainText('deploy@web-01');
}

/** Types a command line into the active terminal and waits until the shell is back at a prompt ending in `prompt`. */
async function run(page: Page, line: string, prompt?: string): Promise<void> {
  await page.locator('.xterm-helper-textarea').first().focus();
  await page.keyboard.type(line);
  await page.keyboard.press('Enter');
  if (prompt) await expect(terminalText(page)).toContainText(`deploy@web-01:${prompt}$`);
}

/** The connection's event log, as the Event Log dialog shows it. */
async function eventLog(page: Page): Promise<string[]> {
  return page.evaluate(async () => {
    const module = '/src/bridge/api.ts';
    const { api } = (await import(module)) as typeof import('../src/bridge/api');
    const { useWorkspace } = (await import('/src/store/workspace.ts' as string)) as typeof import('../src/store/workspace');
    const pane = Object.values(useWorkspace.getState().panes).find((p) => p.kind !== 'files');
    return (await api.conn.eventLog(pane!.connId)).map((e) => e.message);
  });
}

test.describe("SFTP starts in the terminal's folder", () => {
  test.beforeEach(async ({ app }) => {
    await useDomRenderer(app);
    await connectWeb01(app);
  });

  test('the side panel opens where the shell is, and the event log says so', async ({ app }) => {
    await run(app, 'cd /var/log', '/var/log');
    await sftpButton(app).click();
    await expect(pathBox(app)).toHaveValue('/var/log');
    await expect(row(panelOf(app), '/var/log/syslog')).toBeVisible();
    expect(await eventLog(app)).toContain('Terminal folder: /var/log');
  });

  test('"Terminal folder" goes where the shell is now: after cd, cd - and a relative cd', async ({ app }) => {
    await sftpButton(app).click();
    await expect(pathBox(app)).toHaveValue(HOME);
    const panel = panelOf(app);
    const terminalFolder = panel.getByRole('button', { name: 'Terminal folder' });

    await run(app, 'cd /etc', '/etc');
    await terminalFolder.click();
    await expect(pathBox(app)).toHaveValue('/etc');
    await expect(row(panel, '/etc/hosts')).toBeVisible();

    await run(app, 'cd -', '~');
    await terminalFolder.click();
    await expect(pathBox(app)).toHaveValue(HOME);

    await run(app, 'cd projects/sshtermaq', '~/projects/sshtermaq');
    await terminalFolder.click();
    await expect(pathBox(app)).toHaveValue(`${HOME}/projects/sshtermaq`);
    await expect(row(panel, `${HOME}/projects/sshtermaq/README.md`)).toBeVisible();
  });

  test('a program in front of the shell: the start folder, and the button stays and says why', async ({ app }) => {
    await run(app, 'cd /tmp', '/tmp');
    await run(app, 'htop');
    await sftpButton(app).click();
    await expect(pathBox(app)).toHaveValue(HOME);
    expect(await eventLog(app)).toContain('Terminal folder not known: htop is running in the terminal');

    const panel = panelOf(app);
    await panel.getByRole('button', { name: 'Terminal folder' }).click();
    await expect(app.getByText("The terminal's folder isn't known: htop is running in the terminal.")).toBeVisible();
    await expect(pathBox(app)).toHaveValue(HOME);

    // Back at the prompt (Ctrl+C), the folder is known again.
    await app.locator('.xterm-helper-textarea').first().focus();
    await app.keyboard.press('Control+C');
    await expect(terminalText(app)).toContainText('^C');
    await panel.getByRole('button', { name: 'Terminal folder' }).click();
    await expect(pathBox(app)).toHaveValue('/tmp');
  });

  test('the linked file manager opens where the shell is, and its Terminal folder button follows it', async ({ app }) => {
    await run(app, 'cd /var/log', '/var/log');
    await sftpButton(app).click();
    await expect(pathBox(app)).toHaveValue('/var/log');
    await panelOf(app).getByRole('button', { name: 'Open in the file manager' }).click();
    const server = serverSide(app);
    await expect(server).toHaveAttribute('data-pane-path', '/var/log');
    await expect(server.getByTitle('/var/log/auth.log', { exact: true })).toBeVisible();

    // cd in the terminal tab, then the button in the file manager's tab
    await app.getByRole('tab', { name: /web-01/ }).first().click();
    await run(app, 'cd /usr/share', '/usr/share');
    await app.getByRole('tab', { name: /web-01/ }).last().click();
    await server.getByRole('button', { name: 'Terminal folder' }).click();
    await expect(server).toHaveAttribute('data-pane-path', '/usr/share');
  });
});

test("the session switch off: the initial remote folder, and the button still asks", async ({ app }) => {
  await useDomRenderer(app);
  const dialog = await editSession(app, 'web-01');
  await editorPage(dialog, 'SSH');
  const followRow = toggle(dialog, "Open in the terminal's folder");
  await expect(followRow.getByRole('switch')).toBeChecked();
  await followRow.locator('label.switch').click();
  await expect(followRow.getByRole('switch')).not.toBeChecked();
  await startFolderBox(dialog).fill('/etc');
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(dialog).toBeHidden();

  await connectWeb01(app);
  await run(app, 'cd /var/log', '/var/log');
  await sftpButton(app).click();
  await expect(pathBox(app)).toHaveValue('/etc');
  expect((await eventLog(app)).some((m) => m.startsWith('Terminal folder'))).toBe(false);   // not asked

  await panelOf(app).getByRole('button', { name: 'Terminal folder' }).click();
  await expect(pathBox(app)).toHaveValue('/var/log');
});

test('the terminal folder wins over the initial remote folder; one that is gone falls back to it', async ({ app }) => {
  await useDomRenderer(app);
  const dialog = await editSession(app, 'web-01');
  await editorPage(dialog, 'SSH');
  await startFolderBox(dialog).fill('/etc');
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(dialog).toBeHidden();

  await connectWeb01(app);
  await run(app, 'cd /tmp', '/tmp');
  await sftpButton(app).click();
  await expect(pathBox(app)).toHaveValue('/tmp');
  await app.getByRole('button', { name: 'Close the SFTP panel' }).click();

  // The shell's folder is removed (here: through the panel) before SFTP opens again: the initial folder.
  await run(app, 'cd /var/log', '/var/log');
  await sftpButton(app).click();
  await expect(pathBox(app)).toHaveValue('/var/log');
  await app.evaluate(async () => {
    const module = '/src/bridge/api.ts';
    const { api } = (await import(module)) as typeof import('../src/bridge/api');
    const { useWorkspace } = (await import('/src/store/workspace.ts' as string)) as typeof import('../src/store/workspace');
    const pane = Object.values(useWorkspace.getState().panes).find((p) => p.kind !== 'files')!;
    const s = await api.sftp.open(pane.connId);
    await api.sftp.remove(s.sftpId, '/var/log', true);
    api.sftp.close(s.sftpId);
  });
  await app.getByRole('button', { name: 'Close the SFTP panel' }).click();
  await sftpButton(app).click();
  await expect(pathBox(app)).toHaveValue('/etc');
});
