/**
 * Split panes: splitting, where typing goes, broadcast, sizes, closing and restarting. The mock shell answers "pwd" with
 * the folder of its own connection, so a `cd` in one pane shows which pane a command reached.
 */
import { expect, test } from './fixtures';
import { activeTab, dropConnections, openPalette, sessionItem, sessionTabs, tabMenu, updateSettings, useDomRenderer } from './helpers';
import type { Locator, Page } from '@playwright/test';

const panes = (page: Page) => page.locator('.pane-slot');
const text = (pane: Locator) => pane.locator('.xterm-rows');
const header = (pane: Locator) => pane.locator('.pane-head');

async function connected(pane: Locator): Promise<void> {
  await expect(text(pane)).toContainText(/@[\w-]+:/);
}

async function run(page: Page, command: string): Promise<void> {
  // A closing menu gives the keyboard back a moment later (about 30 ms); the test types faster than that.
  await expect(page.locator('.xterm-helper-textarea:focus')).toHaveCount(1);
  await page.keyboard.type(command);
  await page.keyboard.press('Enter');
}

const box = async (l: Locator) => (await l.boundingBox())!;

test.describe('split panes', () => {
  test.beforeEach(async ({ app }) => {
    await useDomRenderer(app);
    await sessionItem(app, 'web-01').dblclick();
    await connected(panes(app).first());
  });

  test('split right and split down, from the tab menu and with the keys', async ({ app, os }) => {
    const keys = os === 'darwin' ? ['Meta+D', 'Shift+Meta+D'] : ['Alt+Shift+Equal', 'Alt+Shift+Minus'];
    await expect(header(panes(app).first())).toHaveCount(0);   // a single pane has no header
    await tabMenu(app, /^Split right/);
    await expect(panes(app)).toHaveCount(2);
    let [a, b] = [await box(panes(app).nth(0)), await box(panes(app).nth(1))];
    expect(b.x).toBeGreaterThanOrEqual(a.x + a.width);
    expect(b.y).toBe(a.y);
    expect(Math.abs(a.width - b.width)).toBeLessThanOrEqual(2);
    await connected(panes(app).nth(1));
    await expect(panes(app).nth(1)).toHaveClass(/pane-slot--active/);   // the new pane takes over

    await tabMenu(app, /^Split down/);
    await expect(panes(app)).toHaveCount(3);
    [a, b] = [await box(panes(app).nth(1)), await box(panes(app).nth(2))];
    expect(b.y).toBeGreaterThanOrEqual(a.y + a.height);
    expect(b.x).toBe(a.x);

    await app.keyboard.press(keys[0]);
    await expect(panes(app)).toHaveCount(4);
    await app.keyboard.press(keys[1]);
    await expect(panes(app)).toHaveCount(5);
    await expect(sessionTabs(app)).toHaveCount(1);
  });

  test('typing goes to the active pane: clicked, or chosen with the keys', async ({ app, os }) => {
    const [next, prev] = os === 'darwin' ? ['Alt+Meta+ArrowRight', 'Alt+Meta+ArrowLeft'] : ['Alt+Shift+ArrowRight', 'Alt+Shift+ArrowLeft'];
    await tabMenu(app, /^Split right/);
    const [left, right] = [panes(app).nth(0), panes(app).nth(1)];
    await connected(right);
    await run(app, 'cd /var/log');
    await expect(text(right)).toContainText('/var/log$');
    await expect(text(left)).not.toContainText('/var/log');

    await left.locator('.xterm-screen').click();
    await expect(left).toHaveClass(/pane-slot--active/);
    await run(app, 'pwd');
    await expect(text(left)).toContainText('/home/demo');
    await expect(text(right)).not.toContainText('pwd');

    await app.keyboard.press(next);
    await expect(right).toHaveClass(/pane-slot--active/);
    await run(app, 'date');
    await expect(text(right)).toContainText('$ date');
    await expect(text(left)).not.toContainText('$ date');
    await app.keyboard.press(prev);
    await expect(left).toHaveClass(/pane-slot--active/);
  });

  test('broadcast: typing reaches every pane of the tab, and only that tab, until it is switched off', async ({ app }) => {
    await tabMenu(app, /^Split down/);
    await connected(panes(app).nth(1));
    await sessionItem(app, 'db-primary').dblclick();
    await connected(panes(app).nth(2));
    await app.getByRole('tab', { name: /web-01/ }).click();
    await tabMenu(app, /Broadcast input/);
    await expect(activeTab(app).getByLabel('Broadcasting input')).toBeVisible();
    await run(app, 'cd /etc');   // the menu gave the keyboard back to the terminal
    await expect(text(panes(app).nth(0))).toContainText('/etc$');
    await expect(text(panes(app).nth(1))).toContainText('/etc$');
    await expect(text(panes(app).nth(2))).not.toContainText('/etc');

    await tabMenu(app, /Broadcast input/);
    await expect(activeTab(app).getByLabel('Broadcasting input')).toHaveCount(0);
    await run(app, 'cd /var');
    await expect(text(panes(app).nth(1))).toContainText('/var$');
    await expect(text(panes(app).nth(0))).not.toContainText('/var$');
  });

  test('the splitter resizes the panes; a double-click makes them equal', async ({ app }) => {
    await tabMenu(app, /^Split right/);
    const [left, right] = [panes(app).nth(0), panes(app).nth(1)];
    const splitter = app.getByTitle('Drag to resize · double-click to equalize');
    const [l0, r0, s] = [await box(left), await box(right), await box(splitter)];
    await app.mouse.move(s.x + s.width / 2, 400);
    await app.mouse.down();
    await app.mouse.move(s.x + s.width / 2 - 200, 400, { steps: 8 });
    await app.mouse.up();
    await expect.poll(async () => Math.round(l0.width - (await box(left)).width)).toBeGreaterThan(190);
    expect(Math.round((await box(right)).width - r0.width)).toBeGreaterThan(190);

    // However far it is dragged, a pane keeps a usable width.
    const now = await box(splitter);
    await app.mouse.move(now.x + now.width / 2, 400);
    await app.mouse.down();
    await app.mouse.move(5, 400, { steps: 8 });
    await app.mouse.up();
    await expect.poll(async () => Math.round((await box(left)).width)).toBe(120);

    await splitter.dblclick();
    await expect.poll(async () => Math.abs((await box(left)).width - (await box(right)).width)).toBeLessThanOrEqual(2);
  });

  test('closing a connected pane asks; the other one stays as it was', async ({ app, os }) => {
    await run(app, 'cd /var/log');
    await tabMenu(app, /^Split right/);
    await connected(panes(app).nth(1));
    const dialog = app.getByRole('dialog', { name: 'Close pane?' });
    await header(panes(app).nth(1)).getByRole('button', { name: 'Close pane' }).click();
    await expect(dialog).toContainText('"web-01" is still connected. Closing will disconnect it.');
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(panes(app)).toHaveCount(2);
    await header(panes(app).nth(1)).getByRole('button', { name: 'Close pane' }).click();
    await dialog.getByRole('button', { name: 'Close', exact: true }).last().click();
    await expect(panes(app)).toHaveCount(1);
    await expect(text(panes(app))).toContainText('/var/log$');
    await expect(header(panes(app))).toHaveCount(0);

    // With the question switched off, and the last pane closes its tab.
    await updateSettings(app, { behavior: { confirmCloseConnected: false } });
    await panes(app).locator('.xterm-screen').click();
    await app.keyboard.press(os === 'darwin' ? 'Shift+Meta+W' : 'Alt+Shift+W');
    await expect(dialog).toHaveCount(0);
    await expect(sessionTabs(app)).toHaveCount(0);
  });

  test('a pane that lost its connection restarts alone; "Restart session" too', async ({ app, os }) => {
    const logins = async (pane: Locator) => (await text(pane).innerText()).split('Last login').length - 1;
    await dropConnections(app);
    await tabMenu(app, /^Split down/);
    const [top, bottom] = [panes(app).nth(0), panes(app).nth(1)];
    await connected(bottom);
    await expect(top.getByText('Connection failed')).toBeVisible();
    await top.getByRole('button', { name: 'Restart' }).click();
    await expect(top.getByText('Connection failed')).toHaveCount(0);
    await expect.poll(() => logins(top)).toBe(2);
    expect(await logins(bottom)).toBe(1);

    await bottom.locator('.xterm-screen').click();
    const palette = await openPalette(app, os);
    await app.keyboard.type('restart session');
    await palette.getByRole('option', { name: /Restart session/ }).click();
    await expect.poll(() => logins(bottom)).toBe(2);
    expect(await logins(top)).toBe(2);
  });

  test("the header's menu renames the pane and brings the automatic name back", async ({ app }) => {
    await tabMenu(app, /^Split right/);
    const head = header(panes(app).nth(1));
    await head.click({ button: 'right' });
    await expect(app.getByRole('menuitem', { name: 'Use the automatic name' })).toBeDisabled();
    await app.getByRole('menuitem', { name: 'Rename pane…' }).click();
    const name = app.getByRole('textbox', { name: 'Pane name' });
    await name.fill('not kept');
    await name.press('Escape');
    await expect(head).toContainText('web-01');
    await head.click({ button: 'right' });
    await app.getByRole('menuitem', { name: 'Rename pane…' }).click();
    await name.fill('logs');
    await name.press('Enter');
    await expect(head).toContainText('logs');
    await head.click({ button: 'right' });
    await app.getByRole('menuitem', { name: 'Use the automatic name' }).click();
    await expect(head).toContainText('web-01');
  });
});
