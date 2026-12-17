/**
 * Where the keyboard goes when the app comes to the front: the active terminal, unless something else is being used.
 * The page gets the browser's own event here; scripts/checks/focus.mjs checks it with real windows.
 */
import { expect, test } from './fixtures';
import { editSession, sessionItem, tabMenu, terminalText, useDomRenderer } from './helpers';
import type { Page } from '@playwright/test';

const comeBack = (page: Page) => page.evaluate(() => void window.dispatchEvent(new FocusEvent('focus')));
const inTerminal = (page: Page) => page.evaluate(() => !!document.activeElement?.closest('.xterm'));

test.describe('keyboard focus', () => {
  test.beforeEach(async ({ app }) => {
    await useDomRenderer(app);
    await sessionItem(app, 'web-01').dblclick();
    await expect(terminalText(app)).toContainText('deploy@web-01');
  });

  test('coming back to the app: typing reaches the active terminal without a click', async ({ app }) => {
    for (const leave of [() => sessionItem(app, 'router').click(), () => app.evaluate(() => (document.activeElement as HTMLElement).blur())]) {
      await leave();
      expect(await inTerminal(app)).toBe(false);
      await comeBack(app);
      await expect.poll(() => inTerminal(app)).toBe(true);
    }
    await app.keyboard.type('pwd');
    await expect(terminalText(app)).toContainText('$ pwd');
  });

  test('it stays in a text field and in a dialog', async ({ app }) => {
    const search = app.getByRole('textbox', { name: 'Search sessions' });
    await search.fill('db');
    await comeBack(app);
    await app.waitForTimeout(200);
    await expect(search).toBeFocused();
    await search.fill('');
    const dialog = await editSession(app, 'router');
    await dialog.getByRole('button', { name: 'Cancel' }).focus();
    await comeBack(app);
    await app.waitForTimeout(200);
    await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused();
  });

  test('a file manager tab keeps it', async ({ app }) => {
    await sessionItem(app, 'web-01').click({ button: 'right' });
    await app.getByRole('menuitem', { name: 'Open file manager' }).click();
    await expect(app.getByRole('contentinfo')).toContainText('files');
    await comeBack(app);
    await app.waitForTimeout(200);
    expect(await inTerminal(app)).toBe(false);
  });

  test("a tab's menu gives it back to the terminal, the sidebar's menu to the sidebar", async ({ app }) => {
    await tabMenu(app, /Broadcast input/);
    await expect.poll(() => inTerminal(app)).toBe(true);
    await app.getByRole('banner').getByRole('tab', { name: /web-01/ }).click({ button: 'right' });
    await app.keyboard.press('Escape');
    await expect.poll(() => inTerminal(app)).toBe(true);

    await sessionItem(app, 'router').click();
    await sessionItem(app, 'router').click({ button: 'right' });
    await app.keyboard.press('Escape');
    await expect(app.getByRole('menu')).toHaveCount(0);
    await app.keyboard.press('F2');
    await expect(app.getByRole('dialog', { name: 'Rename session' })).toBeVisible();
  });
});
