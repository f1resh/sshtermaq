/** Local terminals as administrator (Windows): how they are opened, how they are marked, the prompt declined. */
import { expect, test } from './fixtures';
import { activeTab, editSession, openPalette, sessionItem, sessionTabs, tabMenu, terminalText, useDomRenderer } from './helpers';
import { flip, storedSession } from './forms';
import type { Page } from '@playwright/test';

const bar = (page: Page) => page.getByRole('contentinfo');
const mark = (root: ReturnType<Page['locator']>) => root.getByRole('img', { name: 'Administrator' });

async function fromMenu(app: Page, shell: string): Promise<void> {
  await app.getByRole('button', { name: 'New tab options' }).click();
  await app.getByRole('menuitem', { name: 'As administrator' }).hover();
  await app.getByRole('menu').last().getByRole('menuitem', { name: shell, exact: true }).click();
}

test.describe('administrator terminals', () => {
  test.beforeEach(async ({ app, os }) => {
    test.skip(os !== 'win32', 'Windows only');
    await useDomRenderer(app);
  });

  test('opened from the new tab menu, beside a normal one: only the first is marked', async ({ app }) => {
    await app.getByRole('button', { name: 'New tab options' }).click();
    await app.getByRole('menuitem', { name: 'As administrator' }).hover();
    await expect(app.getByRole('menu').last().getByRole('menuitem')).toHaveText(['PowerShell 7', 'Command Prompt', 'Windows PowerShell', 'Git Bash']);   // no WSL
    await app.getByRole('menu').last().getByRole('menuitem', { name: 'Command Prompt' }).click();
    await expect(terminalText(app)).toContainText('$');
    await expect(mark(activeTab(app))).toBeVisible();
    await expect(activeTab(app)).toHaveAttribute('title', /Administrator/);
    await expect(mark(bar(app))).toHaveText('Administrator');
    await expect(app.locator('.pane-slot--admin')).toHaveCount(1);

    await app.getByRole('button', { name: 'New tab options' }).click();
    await app.getByRole('menuitem', { name: 'Command Prompt', exact: true }).first().click();
    await expect(sessionTabs(app)).toHaveCount(2);
    await expect(mark(activeTab(app))).toHaveCount(0);
    await expect(mark(bar(app))).toHaveCount(0);
    await expect(mark(app.getByRole('banner'))).toHaveCount(1);
  });

  test('in a split: the pane headers say which one it is, the tab that it has one', async ({ app }) => {
    await sessionItem(app, 'web-01').dblclick();
    await expect(terminalText(app)).toContainText('deploy@web-01');
    await fromMenu(app, 'PowerShell 7');
    await tabMenu(app, /^Split right/);
    const heads = app.locator('.pane-head:visible');
    await expect(heads).toHaveCount(2);
    await expect(mark(heads)).toHaveCount(2);   // a split of it is one too (and asks again)
    await app.getByRole('banner').getByRole('tab', { name: /web-01/ }).click();
    await expect(mark(bar(app))).toHaveCount(0);
  });

  test('from the command palette; declining the prompt says so, and Restart asks again', async ({ app, os }) => {
    await app.evaluate(() => void ((globalThis as { __mockAdminDeclined?: boolean }).__mockAdminDeclined = true));
    const palette = await openPalette(app, os);
    await app.keyboard.type('administrator command');
    await palette.getByRole('option', { name: /as administrator: Command Prompt/ }).click();
    await expect(app.getByText('Could not start')).toBeVisible();
    await expect(app.locator('.term-banner')).toContainText('The administrator prompt was declined');
    await app.evaluate(() => void ((globalThis as { __mockAdminDeclined?: boolean }).__mockAdminDeclined = false));
    await app.getByRole('button', { name: 'Restart' }).click();
    await expect(bar(app)).toContainText('Connected');
    await expect(mark(bar(app))).toBeVisible();
  });

  test('a saved session can ask for it; the sidebar says so', async ({ app }) => {
    await app.getByRole('complementary', { name: 'Saved sessions' }).getByRole('button', { name: 'New', exact: true }).click();
    const dialog = app.getByRole('dialog', { name: 'New session' });
    await dialog.getByRole('radio', { name: 'Local', exact: true }).click();
    await dialog.getByRole('textbox', { name: 'Name', exact: true }).fill('Admin shell');
    const admin = flip('Run as administrator', 'local.elevated', true);   // off at first
    await admin.apply(dialog);
    await dialog.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(sessionItem(app, 'Admin shell')).toContainText('administrator');
    expect((await storedSession(app, 'Admin shell')).local.elevated).toBe(true);
    await admin.shows(await editSession(app, 'Admin shell'));
    await app.keyboard.press('Escape');
    await sessionItem(app, 'Admin shell').dblclick();
    await expect(mark(activeTab(app))).toBeVisible();
  });

  test('SSHTermaq itself as administrator: every local terminal is marked, nothing extra in the menu', async ({ app }) => {
    await app.addInitScript(() => void ((globalThis as { __mockAdmin?: string }).__mockAdmin = 'always'));
    await app.reload();
    await expect(sessionItem(app, 'web-01')).toBeVisible({ timeout: 15_000 });
    await app.getByRole('button', { name: 'New tab options' }).click();
    await expect(app.getByRole('menuitem', { name: 'As administrator' })).toHaveCount(0);
    await app.getByRole('menuitem', { name: 'Command Prompt', exact: true }).click();
    await expect(mark(activeTab(app))).toBeVisible();
    await sessionItem(app, 'web-01').dblclick();
    await expect(mark(activeTab(app))).toHaveCount(0);   // a server's rights are another matter
  });
});

test('macOS offers no administrator terminals', async ({ app, os }) => {
  test.skip(os !== 'darwin', 'macOS only');
  await app.getByRole('button', { name: 'New tab options' }).click();
  await expect(app.getByRole('menuitem', { name: 'zsh' })).toBeVisible();
  await expect(app.getByRole('menuitem', { name: 'As administrator' })).toHaveCount(0);
});
