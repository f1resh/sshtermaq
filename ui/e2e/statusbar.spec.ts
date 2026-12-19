/** The status bar at the bottom: what it says about the active pane, and its Broadcast and SFTP buttons. */
import { expect, test } from './fixtures';
import { dropConnections, sessionItem, tabMenu, terminalText, useDomRenderer } from './helpers';
import type { Page } from '@playwright/test';

const bar = (page: Page) => page.getByRole('contentinfo');
const sftp = (page: Page) => bar(page).getByRole('button', { name: 'SFTP', exact: true });
const broadcast = (page: Page) => bar(page).getByRole('button', { name: 'Broadcast' });

test.describe('status bar', () => {
  test.beforeEach(async ({ app }) => {
    await useDomRenderer(app);
  });

  test('without a tab: Ready, and no buttons', async ({ app }) => {
    await expect(bar(app)).toContainText('Ready');
    await expect(bar(app)).toContainText('0 tabs');
    await expect(bar(app).getByRole('button')).toHaveCount(0);
  });

  test('says where the active pane is connected, for each kind of session', async ({ app, os }) => {
    await sessionItem(app, 'web-01').dblclick();
    await expect(bar(app)).toContainText('Connected');
    await expect(bar(app)).toContainText('deploy@web-01.example.com');
    await expect(bar(app)).toContainText('UTF-8');

    await sessionItem(app, 'router').dblclick();
    await expect(bar(app)).toContainText('telnet');
    await expect(bar(app)).toContainText('192.168.1.1:23');
    await expect(sftp(app)).toHaveCount(0);

    await sessionItem(app, 'Console COM3').dblclick();
    await expect(bar(app)).toContainText('COM3 · 115200 baud');
    await expect(sftp(app)).toHaveCount(0);

    await app.getByRole('button', { name: 'New tab options' }).click();
    await app.getByRole('menuitem', { name: os === 'darwin' ? 'bash' : 'Command Prompt', exact: true }).click();
    await expect(bar(app)).toContainText(`${os === 'darwin' ? 'bash' : 'cmd'} · ~`);
    await expect(sftp(app)).toHaveCount(0);

    // Back to the first tab: the bar follows.
    await app.getByRole('tab', { name: /web-01/ }).click();
    await expect(bar(app)).toContainText('deploy@web-01.example.com');
    await expect(sftp(app)).toBeEnabled();
  });

  test('the SFTP button shows and hides the panel of the active tab', async ({ app }) => {
    await sessionItem(app, 'web-01').dblclick();
    const path = app.getByRole('textbox', { name: 'Path' });
    await expect(sftp(app)).toHaveAttribute('aria-pressed', 'false');
    await expect(sftp(app)).toHaveAttribute('title', /^Show this server's files in the SFTP panel \(.+\)$/);
    await sftp(app).click();
    await expect(path).toHaveValue('/home/demo');
    await expect(sftp(app)).toHaveAttribute('aria-pressed', 'true');

    // Another tab has its own panel, closed.
    await sessionItem(app, 'db-primary').dblclick();
    await expect(bar(app)).toContainText('postgres@10.0.0.12');
    await expect(sftp(app)).toHaveAttribute('aria-pressed', 'false');
    await expect(path).toBeHidden();
    await app.getByRole('tab', { name: /web-01/ }).click();
    await expect(path).toBeVisible();
    await sftp(app).click();
    await expect(path).toHaveCount(0);
    await expect(sftp(app)).toHaveAttribute('aria-pressed', 'false');
  });

  test('a lost connection: the state says so and SFTP waits; an open panel can still be closed', async ({ app }) => {
    await sessionItem(app, 'web-01').dblclick();
    await sftp(app).click();
    await dropConnections(app);
    await expect(bar(app)).toContainText('Error');
    await expect(bar(app).getByTitle('Connection reset by peer')).toBeVisible();
    await expect(sftp(app)).toBeEnabled();
    await sftp(app).click();
    await expect(sftp(app)).toBeDisabled();
    await app.getByRole('button', { name: 'Restart' }).click();
    await expect(bar(app)).toContainText('Connected');
    await expect(sftp(app)).toBeEnabled();
  });

  test('the Broadcast button shows while typing goes to every pane; a click switches it off', async ({ app }) => {
    await sessionItem(app, 'web-01').dblclick();
    await expect(terminalText(app)).toContainText('deploy@web-01');
    await tabMenu(app, /^Split right/);
    await expect(app.locator('.xterm-rows').nth(1)).toContainText('deploy@web-01');
    await expect(broadcast(app)).toHaveCount(0);
    await tabMenu(app, /Broadcast input/);
    await expect(broadcast(app)).toBeVisible();

    // Only for the tab that broadcasts.
    await sessionItem(app, 'db-primary').dblclick();
    await expect(broadcast(app)).toHaveCount(0);
    await app.getByRole('tab', { name: /web-01/ }).click();
    await broadcast(app).click();
    await expect(broadcast(app)).toHaveCount(0);
    await app.locator('.pane-slot--active .xterm-screen').first().click();
    await app.keyboard.type('pwd');
    await expect(app.locator('.xterm-rows').nth(1)).toContainText('$ pwd');
    await expect(terminalText(app)).not.toContainText('$ pwd');
  });

  test('a file manager tab: its own connection state, no SFTP button or character set', async ({ app }) => {
    await sessionItem(app, 'web-01').click({ button: 'right' });
    await app.getByRole('menuitem', { name: 'Open file manager' }).click();
    await expect(bar(app)).toContainText('files');
    await expect(bar(app)).toContainText('Connected');
    await expect(bar(app)).toContainText('deploy@web-01.example.com');
    await expect(bar(app)).not.toContainText('UTF-8');
    await expect(bar(app).getByRole('button')).toHaveCount(0);
  });
});
