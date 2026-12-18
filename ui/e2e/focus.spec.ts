/**
 * Where the keyboard goes when the app comes to the front, and when a menu or the command palette closes: the active
 * terminal, unless something else is being used.
 * The page gets the browser's own event here; scripts/checks/focus.mjs checks it with real windows.
 */
import { expect, test } from './fixtures';
import { editSession, openPalette, sessionItem, tabMenu, terminalText, useDomRenderer } from './helpers';
import type { Locator, Page } from '@playwright/test';

const comeBack = (page: Page) => page.evaluate(() => void window.dispatchEvent(new FocusEvent('focus')));
const inTerminal = (page: Page) => page.evaluate(() => !!document.activeElement?.closest('.xterm'));
const inside = (box: Locator) => box.evaluate((el) => el.contains(document.activeElement));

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

  test('the command palette closed without a command (Esc, a click beside it) gives it back to the terminal', async ({ app, os }) => {
    for (const close of [() => app.keyboard.press('Escape'), () => app.locator('.palette-overlay').click({ position: { x: 20, y: 400 } })]) {
      const palette = await openPalette(app, os);
      expect(await inTerminal(app)).toBe(false);
      await close();
      await expect(palette).toBeHidden();
      await expect.poll(() => inTerminal(app)).toBe(true);
    }
    await app.waitForTimeout(200);
    expect(await inTerminal(app)).toBe(true);   // and nothing takes it away afterwards
    await app.keyboard.type('pwd');
    await expect(terminalText(app)).toContainText('$ pwd');
  });

  test('so does a command of the palette, run with Enter or the mouse', async ({ app, os }) => {
    for (const run of [() => app.keyboard.press('Enter'), (o: Locator) => o.click()]) {
      const palette = await openPalette(app, os);
      await app.keyboard.type('reset terminal');
      const option = palette.getByRole('option', { name: /Reset terminal/ });
      await expect(option).toBeVisible();
      await run(option);
      await expect(palette).toBeHidden();
      await expect.poll(() => inTerminal(app)).toBe(true);
    }
    await app.keyboard.type('pwd');
    await expect(terminalText(app)).toContainText('pwd');
  });

  test('what a command of the palette opens keeps it: a dialog, the find bar', async ({ app, os }) => {
    let palette = await openPalette(app, os);
    await app.keyboard.type('settings');
    await palette.getByRole('option', { name: /App: Settings/ }).click();
    const dialog = app.getByRole('dialog', { name: 'Settings' });
    await expect(dialog).toBeVisible();
    await expect.poll(() => inside(dialog)).toBe(true);
    await app.waitForTimeout(200);
    expect(await inside(dialog)).toBe(true);
    await app.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect.poll(() => inTerminal(app)).toBe(true);   // the dialog gives it back

    palette = await openPalette(app, os);
    await app.keyboard.type('find');
    await palette.getByRole('option', { name: /Terminal: Find…/ }).click();
    const find = app.getByPlaceholder('Find', { exact: true });
    await expect(find).toBeFocused();
    await app.waitForTimeout(200);
    await expect(find).toBeFocused();
  });
});
