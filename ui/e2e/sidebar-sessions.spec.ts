/**
 * Managing saved sessions and their folders in the sidebar: what changes or deletes the user's data. Each test checks
 * the tree and what the host has stored. The mock's seed: web-01 and web-02 in Production/Web, db-primary in Production,
 * staging in Staging; router, Console COM3, raspberrypi and media (S3) at the top level.
 */
import { expect, test } from './fixtures';
import { editSession, sessionItem, sessionTabs } from './helpers';
import { changed, stored, storedSession } from './forms';
import type { Locator, Page } from '@playwright/test';

const tree = (page: Page) => page.getByRole('tree', { name: 'Sessions' });
/** A folder's row: its name, then the number of sessions in it. */
const folderItem = (page: Page, name: string): Locator => tree(page).getByRole('treeitem', { name: new RegExp(`^${name} ?\\d+$`) });
const menu = (page: Page, item: string | RegExp) => page.getByRole('menuitem', { name: item, exact: typeof item === 'string' });
const names = async (page: Page) => (await stored(page)).sessions.map((s) => s.name);
const folderOf = async (page: Page, name: string) => (await storedSession(page, name)).folder;

/** Fills a one-field dialog and confirms it. */
async function answer(page: Page, title: string, text: string, button: string): Promise<void> {
  const dialog = page.getByRole('dialog', { name: title });
  await dialog.getByRole('textbox').fill(text);
  await dialog.getByRole('button', { name: button, exact: true }).click();
  await expect(dialog).toBeHidden();
}

test.describe('sidebar: saved sessions', () => {
  test('rename: from the menu and with F2; an empty name is refused, Cancel keeps the name', async ({ app }) => {
    const before = await storedSession(app, 'web-01');
    await sessionItem(app, 'web-01').click({ button: 'right' });
    await menu(app, /^Rename…/).click();
    const dialog = app.getByRole('dialog', { name: 'Rename session' });
    const name = dialog.getByRole('textbox', { name: 'Name' });
    await expect(name).toHaveValue('web-01');
    await name.fill('  ');
    await expect(dialog.getByText('Name cannot be empty')).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Rename' })).toBeDisabled();
    await name.fill('frontend');
    await name.press('Enter');
    await expect(sessionItem(app, 'frontend')).toBeVisible();
    await expect(sessionItem(app, 'web-01')).toHaveCount(0);
    expect(changed(before, await storedSession(app, 'frontend'))).toEqual({ name: 'frontend' });

    await sessionItem(app, 'frontend').click();
    await tree(app).press('F2');
    await dialog.getByRole('textbox').fill('something else');
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(dialog).toBeHidden();
    expect(await names(app)).toContain('frontend');
  });

  test('delete asks first; Cancel keeps the session, Delete removes only that one', async ({ app }) => {
    const before = await names(app);
    await sessionItem(app, 'web-01').click();
    await tree(app).press('Delete');
    const dialog = app.getByRole('dialog', { name: 'Delete session' });
    await expect(dialog).toContainText('Delete "web-01"? This cannot be undone.');
    await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused();   // Enter alone deletes nothing
    await app.keyboard.press('Enter');
    await expect(dialog).toBeHidden();
    expect(await names(app)).toEqual(before);

    await sessionItem(app, 'web-01').click({ button: 'right' });
    await menu(app, /^Delete/).click();
    await dialog.getByRole('button', { name: 'Delete', exact: true }).click();
    await expect(sessionItem(app, 'web-01')).toHaveCount(0);
    await expect(sessionItem(app, 'web-02')).toBeVisible();
    expect(await names(app)).toEqual(before.filter((n) => n !== 'web-01'));
    await app.reload();
    await expect(sessionItem(app, 'web-02')).toBeVisible({ timeout: 15_000 });
    await expect(sessionItem(app, 'web-01')).toHaveCount(0);
  });

  test('"Move to folder": another folder, the top level, a new folder', async ({ app }) => {
    const move = async (to: string) => {
      await sessionItem(app, 'web-01').click({ button: 'right' });
      await menu(app, 'Move to folder').hover();
      await menu(app, to).click();
    };
    await sessionItem(app, 'web-01').click({ button: 'right' });
    await menu(app, 'Move to folder').hover();
    await expect(menu(app, 'Staging')).toBeVisible();
    await expect(menu(app, 'Production / Web')).toHaveCount(0);   // where it already is
    await menu(app, 'Staging').click();
    await expect.poll(() => folderOf(app, 'web-01')).toBe('Staging');
    await expect(folderItem(app, 'Staging')).toHaveAccessibleName(/2$/);
    await move('(Top level)');
    await expect.poll(() => folderOf(app, 'web-01')).toBe('');
    await move('New folder…');
    await answer(app, 'New folder', 'Archive', 'Create');
    await expect.poll(() => folderOf(app, 'web-01')).toBe('Archive');
    await expect(folderItem(app, 'Archive')).toBeVisible();
  });

  test('dragging a session onto a folder and to the top level moves it', async ({ app }) => {
    await sessionItem(app, 'raspberrypi').dragTo(folderItem(app, 'Staging'));
    await expect.poll(() => folderOf(app, 'raspberrypi')).toBe('Staging');
    await sessionItem(app, 'raspberrypi').dragTo(sessionItem(app, 'router'));   // beside a session of the top level
    await expect.poll(() => folderOf(app, 'raspberrypi')).toBe('');
  });

  test('"Connect in split down" opens the session in a pane of the current tab', async ({ app }) => {
    await sessionItem(app, 'web-01').dblclick();
    await sessionItem(app, 'db-primary').click({ button: 'right' });
    await menu(app, 'Connect in split down').click();
    await expect(sessionTabs(app)).toHaveCount(1);
    await expect(app.locator('.pane-head__title')).toHaveText([/web-01/, /db-primary/]);
  });

  test('the keyboard: search, arrows, open a folder, Enter connects', async ({ app }) => {
    const row = (name: RegExp) => tree(app).getByRole('treeitem', { name });
    const search = app.getByRole('textbox', { name: 'Search sessions' });
    await search.fill('no-such-host');
    await expect(app.getByText('No sessions match “no-such-host”.')).toBeVisible();
    await search.press('Escape');
    await expect(search).toHaveValue('');

    await search.press('ArrowDown');
    await app.keyboard.press('Home');
    await expect(row(/^Production/)).toHaveAttribute('aria-selected', 'true');
    await app.keyboard.press('ArrowLeft');
    await expect(row(/^Production/)).toHaveAttribute('aria-expanded', 'false');
    await expect(sessionItem(app, 'db-primary')).toHaveCount(0);
    await app.keyboard.press('ArrowRight');
    await app.keyboard.press('ArrowRight');
    await expect(row(/^Web/)).toHaveAttribute('aria-selected', 'true');
    await app.keyboard.press('ArrowDown');
    await expect(sessionItem(app, 'web-01')).toHaveAttribute('aria-selected', 'true');
    await app.keyboard.press('Enter');
    await expect(app.getByRole('tab', { name: /web-01/, selected: true })).toBeVisible();
  });

  test('the width of the sidebar is kept', async ({ app }) => {
    const sidebar = app.getByRole('complementary', { name: 'Saved sessions' });
    const width = async () => Math.round((await sidebar.boundingBox())!.width);
    expect(await width()).toBe(260);
    const edge = (await app.getByRole('separator', { name: 'Resize sidebar' }).boundingBox())!;
    await app.mouse.move(edge.x + edge.width / 2, 400);
    await app.mouse.down();
    await app.mouse.move(edge.x + edge.width / 2 + 90, 400, { steps: 5 });
    await app.mouse.up();
    await expect.poll(async () => (await stored(app)).settings.appearance.sidebarWidth).toBe(350);
    await app.reload();
    await expect(sessionItem(app, 'web-01')).toBeVisible({ timeout: 15_000 });
    expect(await width()).toBe(350);
  });
});

test.describe('sidebar: folders', () => {
  test('create (names with "/" refused), one inside another, and a new session in it', async ({ app }) => {
    await app.getByRole('complementary', { name: 'Saved sessions' }).getByRole('button', { name: 'New folder' }).click();
    const dialog = app.getByRole('dialog', { name: 'New folder' });
    await dialog.getByRole('textbox').fill('a/b');
    await expect(dialog.getByText('Use a name without "/"')).toBeVisible();
    await answer(app, 'New folder', 'Lab', 'Create');
    await expect(folderItem(app, 'Lab')).toBeVisible();

    await folderItem(app, 'Lab').click({ button: 'right' });
    await menu(app, 'New folder…').click();
    await answer(app, 'New folder in "Lab"', 'Rack', 'Create');
    await expect.poll(async () => (await stored(app)).folders).toContain('Lab/Rack');

    await folderItem(app, 'Rack').click({ button: 'right' });
    await menu(app, 'New session here…').click();
    const editor = app.getByRole('dialog', { name: 'New session' });
    await expect(editor.getByRole('combobox', { name: 'Folder' })).toHaveValue('Lab/Rack');
    await editor.getByRole('textbox', { name: 'Name', exact: true }).fill('rack-1');
    await editor.getByRole('textbox', { name: 'Host name or IP address' }).fill('rack-1.example.com');
    await editor.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(sessionItem(app, 'rack-1')).toBeVisible();
    expect(await folderOf(app, 'rack-1')).toBe('Lab/Rack');
  });

  test('rename and move: the sessions and folders inside go along', async ({ app }) => {
    await folderItem(app, 'Production').click({ button: 'right' });
    await menu(app, /^Rename…/).click();
    await answer(app, 'Rename folder', 'Live', 'Rename');
    await expect.poll(() => folderOf(app, 'web-01')).toBe('Live/Web');
    expect(await folderOf(app, 'db-primary')).toBe('Live');
    expect((await stored(app)).folders).toEqual(['Live', 'Live/Web', 'Staging']);

    await folderItem(app, 'Web').click({ button: 'right' });
    await menu(app, 'Move to').hover();
    await expect(menu(app, 'Live / Web')).toHaveCount(0);   // not into itself, nor where it is
    await expect(menu(app, 'Live')).toHaveCount(0);
    await menu(app, 'Staging').click();
    await expect.poll(() => folderOf(app, 'web-01')).toBe('Staging/Web');
    expect((await stored(app)).folders).toEqual(['Live', 'Staging', 'Staging/Web']);
  });

  const remove = async (app: Page, folder: string): Promise<Locator> => {
    await folderItem(app, folder).click({ button: 'right' });
    await menu(app, /^Delete…/).click();
    return app.getByRole('dialog', { name: 'Delete folder' });
  };

  test('delete an empty folder: it asks first', async ({ app }) => {
    await app.getByRole('complementary', { name: 'Saved sessions' }).getByRole('button', { name: 'New folder' }).click();
    await answer(app, 'New folder', 'Empty', 'Create');
    const dialog = await remove(app, 'Empty');
    await expect(dialog).toContainText('Delete the empty folder "Empty"?');
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(folderItem(app, 'Empty')).toBeVisible();
    await remove(app, 'Empty');
    await dialog.getByRole('button', { name: 'Delete', exact: true }).click();
    await expect.poll(async () => (await stored(app)).folders).toEqual(['Production', 'Production/Web', 'Staging']);
  });

  test('delete a folder with sessions: Cancel, "Keep sessions" moves them up, "Delete all" removes them', async ({ app }) => {
    const before = await names(app);
    const dialog = await remove(app, 'Web');
    await expect(dialog).toContainText('"Production/Web" contains 2 sessions.');
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    expect(await folderOf(app, 'web-01')).toBe('Production/Web');

    await remove(app, 'Web');
    await dialog.getByRole('button', { name: 'Keep sessions' }).click();
    await expect.poll(() => folderOf(app, 'web-01')).toBe('Production');
    expect(await names(app)).toEqual(before);
    expect((await stored(app)).folders).toEqual(['Production', 'Staging']);

    await remove(app, 'Production');
    await expect(dialog).toContainText('contains 3 sessions');
    await dialog.getByRole('button', { name: 'Delete all' }).click();
    await expect(folderItem(app, 'Production')).toHaveCount(0);
    expect(await names(app)).toEqual(before.filter((n) => !['web-01', 'web-02', 'db-primary'].includes(n)));
  });

  test('collapsed folders stay collapsed after a restart; "Collapse all folders"; searching looks inside', async ({ app }) => {
    await folderItem(app, 'Staging').click();
    await expect(sessionItem(app, 'staging')).toHaveCount(0);
    await app.reload();
    await expect(sessionItem(app, 'web-01')).toBeVisible({ timeout: 15_000 });
    await expect(folderItem(app, 'Staging')).toHaveAttribute('aria-expanded', 'false');

    await app.getByRole('button', { name: 'Collapse all folders' }).click();
    await expect(sessionItem(app, 'db-primary')).toHaveCount(0);
    await app.getByRole('textbox', { name: 'Search sessions' }).fill('db-prim');
    await expect(tree(app).getByRole('treeitem', { name: /db-primary/ })).toBeVisible();
    await app.getByRole('button', { name: 'Clear search' }).click();
    await expect(sessionItem(app, 'db-primary')).toHaveCount(0);
    await folderItem(app, 'Production').click();
    await expect(sessionItem(app, 'db-primary')).toBeVisible();
    await (await editSession(app, 'db-primary')).getByRole('button', { name: 'Cancel' }).click();
  });
});
