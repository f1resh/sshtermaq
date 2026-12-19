import { expect, test } from './fixtures';
import { openPalette } from './helpers';
import type { Locator, Page } from '@playwright/test';

/** The settings dialog; each change is saved at once through the bridge (mock: localStorage). */
async function openSettings(page: Page): Promise<Locator> {
  await page.getByRole('complementary', { name: 'Saved sessions' }).getByRole('button', { name: 'Settings' }).click();
  const dialog = page.getByRole('dialog', { name: 'Settings' });
  await expect(dialog).toBeVisible();
  return dialog;
}
async function section(dialog: Locator, name: string): Promise<void> {
  await dialog.getByRole('navigation', { name: 'Settings sections' }).getByRole('button', { name, exact: true }).click();
  // Every page but About starts with its name as a heading.
  if (name === 'About') await expect(dialog.getByRole('heading', { name: 'Third-party software' })).toBeVisible();
  else await expect(dialog.getByRole('heading', { level: 2, name })).toBeVisible();
}
/** The on/off switch of a settings row, by the row's label (the input itself is hidden; its label is what is clicked). */
const row = (dialog: Locator, label: string) => dialog.locator('.dlg-row', { has: dialog.page().getByText(label, { exact: true }) });
const toggle = (dialog: Locator, label: string) => row(dialog, label).getByRole('switch');
const flip = (dialog: Locator, label: string) => row(dialog, label).locator('label.switch').click();
function saved(page: Page): Promise<Record<string, Record<string, unknown>>> {
  return page.evaluate(async () => {
    const module = '/src/bridge/api.ts';
    const { api } = (await import(module)) as typeof import('../src/bridge/api');
    return (await api.settings.get()) as unknown as Record<string, Record<string, unknown>>;
  });
}

test.describe('settings', () => {
  test('the interface scale is applied when the mouse lets go, not during the drag; with the keys after a pause', async ({ app }) => {
    const dialog = await openSettings(app);
    await section(dialog, 'Appearance');
    const scaleRow = row(dialog, 'Interface scale');
    const slider = scaleRow.getByRole('slider');
    const stored = async () => (await saved(app)).appearance.uiScale;
    await expect(slider).toHaveValue('1');

    await slider.scrollIntoViewIfNeeded();
    const box = (await slider.boundingBox())!;
    const y = box.y + box.height / 2;
    await app.mouse.move(box.x + box.width * 0.3, y);
    await app.mouse.down();
    await app.mouse.move(box.x + box.width * 0.8, y, { steps: 5 });
    await expect(scaleRow).not.toContainText('100%');  // the number follows the drag
    await app.waitForTimeout(1000);  // held still for longer than any delay: the interface must not move yet
    expect(await stored()).toBe(1);
    await app.mouse.up();
    const dragged = Number(await slider.inputValue());
    expect(dragged).toBeGreaterThan(1.2);
    await expect.poll(stored).toBe(dragged);

    // Several key presses are one change.
    await slider.press('ArrowLeft');
    await slider.press('ArrowLeft');
    expect(await stored()).toBe(dragged);
    await expect.poll(stored).toBeCloseTo(dragged - 0.1, 5);
  });

  test('every section opens', async ({ app }) => {
    const dialog = await openSettings(app);
    for (const name of ['Appearance', 'Terminal', 'Behavior', 'File manager', 'Keybindings', 'Color schemes', 'Known hosts', 'Default session', 'Data & backup', 'About'])
      await section(dialog, name);
  });

  test('a theme is applied to the window at once and kept', async ({ app }) => {
    const dialog = await openSettings(app);
    await dialog.getByRole('button', { name: 'Dracula', exact: true }).click();
    await expect(app.locator('html')).toHaveAttribute('data-theme', 'dracula');
    await dialog.getByRole('button', { name: 'Solarized Light', exact: true }).click();
    await expect(app.locator('html')).toHaveAttribute('data-theme', 'solarized-light');
    await app.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    expect((await saved(app)).appearance.theme).toBe('solarized-light');
    await app.reload();
    await expect(app.locator('html')).toHaveAttribute('data-theme', 'solarized-light');
  });

  test('switches and choices are saved (behavior, file manager)', async ({ app }) => {
    const dialog = await openSettings(app);
    await section(dialog, 'Behavior');
    const copy = toggle(dialog, 'Copy on select');
    await expect(copy).toBeChecked();
    await flip(dialog, 'Copy on select');
    await expect(copy).not.toBeChecked();
    await expect.poll(async () => (await saved(app)).behavior.copyOnSelect).toBe(false);

    const names = toggle(dialog, 'Keep tab and pane names');
    await expect(names).toBeDisabled();
    await flip(dialog, 'Restore tabs on startup');
    await expect(names).toBeEnabled();
    await expect.poll(async () => (await saved(app)).behavior.restoreTabs).toBe(true);

    await section(dialog, 'File manager');
    await flip(dialog, 'Confirm before deleting');
    await expect(toggle(dialog, 'Confirm before deleting')).not.toBeChecked();
    await expect.poll(async () => (await saved(app)).files.confirmDelete).toBe(false);
  });

  test('rows only one system has', async ({ app, os }) => {
    const dialog = await openSettings(app);
    // Windows: the Mica / Acrylic backdrop.
    await expect(dialog.getByText('Background material', { exact: true })).toHaveCount(os === 'darwin' ? 0 : 1);
    // macOS: Option as Meta.
    await section(dialog, 'Terminal');
    await expect(dialog.getByText('Use Option as Meta key', { exact: true })).toHaveCount(os === 'darwin' ? 1 : 0);
  });

  test('the background material is saved; without Windows 11 22H2 only Solid can be chosen', async ({ app, os }) => {
    test.skip(os === 'darwin', 'Windows only');
    const material = (dialog: Locator) => dialog.getByRole('radiogroup', { name: 'Background material' });
    let dialog = await openSettings(app);
    await expect(material(dialog).getByRole('radio', { name: 'Solid' })).toBeChecked();
    await material(dialog).getByRole('radio', { name: 'Mica' }).click();
    await expect.poll(async () => (await saved(app)).appearance.backgroundMaterial).toBe('mica');

    // An older Windows: a saved choice is kept, but the window is solid and the row says why.
    await app.addInitScript(() => {
      (globalThis as { __mockNoBackdrops?: boolean }).__mockNoBackdrops = true;
    });
    await app.reload();
    dialog = await openSettings(app);
    await expect(dialog.getByText('Mica and Acrylic need Windows 11 22H2 or later.')).toBeVisible();
    await expect(material(dialog).getByRole('radio', { name: 'Mica' })).toBeDisabled();
    await expect(material(dialog).getByRole('radio', { name: 'Solid' })).toBeChecked();
  });

  test('a new key binding works at once; "Reset to default" brings the old one back', async ({ app, os }) => {
    const dialog = await openSettings(app);
    await section(dialog, 'Keybindings');
    await dialog.getByPlaceholder('Search commands').fill('Command palette');
    const row = dialog.locator('.kb-row', { hasText: 'Command palette' });
    await row.locator('.kb-chord').click();
    await expect(row.locator('.kb-chord')).toHaveText('Press keys…');
    await app.keyboard.press(os === 'darwin' ? 'Meta+Alt+K' : 'Control+Alt+K');
    await expect(row.locator('.kb-chord')).not.toHaveText('Press keys…');
    await expect.poll(async () => String((await saved(app)).keybindings['app.commandPalette'])).toMatch(/Alt\+(Meta\+)?K$/);
    await expect(row.getByRole('button', { name: 'Reset to default' })).toBeEnabled();

    await app.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await app.keyboard.press(os === 'darwin' ? 'Meta+Alt+K' : 'Control+Alt+K');
    await expect(app.getByRole('dialog', { name: 'Command palette' })).toBeVisible();
    await app.keyboard.press('Escape');

    const again = await openSettings(app);
    await section(again, 'Keybindings');
    await again.getByPlaceholder('Search commands').fill('Command palette');
    await again.locator('.kb-row', { hasText: 'Command palette' }).getByRole('button', { name: 'Reset to default' }).click();
    await expect.poll(async () => String((await saved(app)).keybindings['app.commandPalette'])).toBe(os === 'darwin' ? 'Shift+Meta+P' : 'Ctrl+Shift+P');
    await app.keyboard.press('Escape');
    await openPalette(app, os);
  });

  test('the font picker: installed monospace fonts first, missing suggestions greyed, a note for a missing font', async ({ app, os }) => {
    // The mock's computer has only the system fonts (src/bridge/mock/core.ts, app:listFonts).
    const dialog = await openSettings(app);
    await section(dialog, 'Terminal');
    const field = dialog.locator('.font-picker input[role="combobox"]');
    await field.click();
    const list = app.getByRole('listbox');
    const groups = list.locator('.dlg-combo__group');
    await expect(groups).toHaveText(['Monospace fonts', 'Not installed (free downloads)', 'Other installed fonts']);
    const systemMono = os === 'darwin' ? 'Menlo' : 'Consolas';
    await expect(list.getByRole('option', { name: new RegExp(`^${systemMono}`) })).not.toHaveAttribute('aria-disabled');
    const jb = list.getByRole('option', { name: /^JetBrains Mono/ });
    await expect(jb).toHaveAttribute('aria-disabled', 'true');
    await expect(jb).toContainText('not installed');
    await expect(jb.getByRole('button', { name: 'Get it' })).toBeVisible();

    // A missing suggestion cannot be picked; an installed one can.
    await jb.click({ force: true });   // Playwright itself won't click an aria-disabled option: force it, as a user might
    await expect(list).toBeVisible();
    await expect(field).not.toHaveValue('JetBrains Mono');
    await list.getByRole('option', { name: new RegExp(`^${systemMono}`) }).click();
    await expect.poll(async () => String((await saved(app)).terminal.fontFamily)).toContain(systemMono);
    await expect(dialog.locator('.font-picker__note')).toHaveCount(0);

    // A font typed by hand that is not installed gets the note (and where to get it, for a known one).
    await field.fill('JetBrains Mono');
    await expect(dialog.locator('.font-picker__note')).toContainText('JetBrains Mono is not installed on this computer');
    await expect(dialog.locator('.font-picker__note').getByRole('button', { name: 'Download JetBrains Mono' })).toBeVisible();
  });
});
