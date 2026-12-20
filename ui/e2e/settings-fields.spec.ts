/**
 * Every setting is saved where it belongs (as session-fields.spec.ts does for sessions), and the pages with actions of
 * their own: key bindings, colour schemes, known hosts, the default session, data and backup. Settings are saved as
 * they are changed, without a Save button. Themes, the background material, fonts and one key binding are in
 * settings.spec.ts; Credentials in credentials*.spec.ts; the version check in updates.spec.ts.
 */
import { expect, test } from './fixtures';
import { editorPage, mockDialog, openPalette, savedFiles, sessionItem, sessionTabs, updateSettings, useDomRenderer } from './helpers';
import { applyAll, changed, choose, field, flip, pick, showsAll, slide, stored, storedBy, type, type Change } from './forms';
import type { Locator, Page } from '@playwright/test';

async function openSettings(page: Page, section: string): Promise<Locator> {
  await page.keyboard.press('Escape');   // nothing open over the sidebar
  await page.getByRole('complementary').getByRole('button', { name: 'Settings' }).click();
  const dialog = page.getByRole('dialog', { name: 'Settings' });
  await dialog.getByRole('navigation', { name: 'Settings sections' }).getByRole('button', { name: section, exact: true }).click();
  await expect(dialog.getByRole('heading', { level: 2, name: section })).toBeVisible();
  return dialog;
}
async function close(dialog: Locator): Promise<void> {
  await dialog.getByRole('button', { name: 'Close' }).first().click();
  await expect(dialog).toBeHidden();
}
const settings = async (page: Page) => (await stored(page)).settings;

/** Changes the fields of a page, checks exactly those settings changed, and that the page shows them after a restart. */
async function setAndCompare(app: Page, section: string, changes: Change[]): Promise<void> {
  const before = await settings(app);
  await applyAll(await openSettings(app, section), changes);
  await expect.poll(async () => changed(before, await settings(app))).toEqual(storedBy(changes));
  await app.reload();
  await expect(app.getByRole('complementary')).toBeVisible({ timeout: 15_000 });
  await showsAll(await openSettings(app, section), changes);
}

test.describe('settings: every setting is saved', () => {
  test('Appearance', async ({ app }) => {
    await setAndCompare(app, 'Appearance', [
      pick({ section: 'Accent color' }, '#3fb950', 'appearance.accentColor', '#3fb950'),
      slide('Interface scale', 1.1, 'appearance.uiScale'),
      pick('Tab titles', 'Host address', 'appearance.tabTitle', 'host'),
      flip('Highlight snippet syntax', 'appearance.highlightSnippets', false)
    ]);
  });

  test('Terminal', async ({ app, os }) => {
    await setAndCompare(app, 'Terminal', [
      type('Size', '16', 'terminal.fontSize', 16),
      slide('Line height', 1.4, 'terminal.lineHeight'),
      slide('Letter spacing', 1, 'terminal.letterSpacing'),
      choose('Weight', '500', 'terminal.fontWeight', '500'),
      choose('Bold weight', '800', 'terminal.fontWeightBold', '800'),
      pick({ section: 'Color scheme' }, 'Nord', 'terminal.colorScheme', 'nord'),
      pick('Cursor style', 'Bar', 'terminal.cursorStyle', 'bar'),
      flip('Blinking cursor', 'terminal.cursorBlink', false),
      ...(os === 'darwin' ? [flip('Use Option as Meta key', 'terminal.optionAsMeta', true)] : []),
      flip('Show bold text in bright colors', 'terminal.drawBoldTextInBrightColors', false),
      type('Scrollback lines', '2000', 'terminal.scrollback', 2000),
      slide('Minimum contrast', 4.5, 'terminal.minimumContrastRatio'),
      slide('Padding', 12, 'terminal.padding'),
      pick('Renderer', 'DOM', 'terminal.renderer', 'dom'),
      os === 'darwin' ? choose('Default shell', 'bash', 'terminal.defaultShell', '/bin/bash') : choose('Default shell', 'Git Bash', 'terminal.defaultShell', 'git-bash')
    ]);
  });

  test('Behavior', async ({ app }) => {
    await setAndCompare(app, 'Behavior', [
      flip('Copy on select', 'behavior.copyOnSelect', false),
      pick('Right click', 'Context menu', 'behavior.rightClick', 'menu'),
      flip('Middle click pastes', 'behavior.middleClickPaste', true),
      flip('Warn before pasting multiple lines', 'behavior.warnOnMultilinePaste', false),
      type('Word separators (double-click selection)', ' ,;', 'behavior.wordSeparators'),
      pick('Reconnect when a connection drops', 'Automatically', 'behavior.reconnect', 'auto'),
      pick('Double-click on a saved session', 'Splits the pane', 'behavior.sessionDoubleClick', 'split'),
      flip('Confirm before closing connected sessions', 'behavior.confirmCloseConnected', false),
      flip('Ask before opening links', 'behavior.confirmLinks', false),
      flip('Restore tabs on startup', 'behavior.restoreTabs', true),
      flip('Keep tab and pane names', 'behavior.restoreNames', false),
      flip('Scroll to the bottom on output', 'behavior.scrollOnOutput', true),
      flip('Scroll to the bottom on keystroke', 'behavior.scrollOnKeystroke', false)
    ]);
  });

  test('File manager', async ({ app, os }) => {
    const mac = os === 'darwin';
    const editor = mac ? '/Applications/Zed.app' : 'C:\\Tools\\edit.exe';
    await setAndCompare(app, 'File manager', [
      choose('When a file already exists', 'Overwrite if newer', 'files.defaultConflict', 'newer'),
      type('Parallel transfers per connection', '4', 'files.parallelTransfers', 4),
      type('Files at once in a folder', '6', 'files.filesAtOnce', 6),
      flip('Keep modification times', 'files.preserveTimestamps', false),
      flip('Leave out .DS_Store and ._ files', 'files.skipMacFiles', !mac),
      flip('Show hidden files', 'files.showHidden', true),
      flip('Confirm before deleting', 'files.confirmDelete', false),
      flip(`Delete local files to the ${mac ? 'Trash' : 'Recycle Bin'}`, 'files.deleteToRecycleBin', false),
      type('Editor', editor, 'files.editor')
    ]);

    const dialog = app.getByRole('dialog', { name: 'Settings' });
    await field(dialog, 'Editor').getByRole('button', { name: 'Reset' }).click();
    await expect.poll(async () => (await settings(app)).files.editor).toBe('');
    await mockDialog(app, 'openFile', editor);
    await field(dialog, 'Editor').getByRole('button', { name: 'Browse…' }).click();
    await expect.poll(async () => (await settings(app)).files.editor).toBe(editor);
  });

  test('numbers out of range go to the nearest allowed one', async ({ app }) => {
    const dialog = await openSettings(app, 'File manager');
    const parallel = field(dialog, 'Parallel transfers per connection').getByRole('spinbutton');
    for (const [typed, kept] of [['99', 6], ['0', 1]] as const) {
      await parallel.fill(typed);
      await parallel.blur();
      await expect(parallel).toHaveValue(String(kept));
      await expect.poll(async () => (await settings(app)).files.parallelTransfers).toBe(kept);
    }
  });
});

test.describe('settings: they work at once', () => {
  test('the sidebar, tab titles and the double-click on a session', async ({ app }) => {
    await useDomRenderer(app);
    await sessionItem(app, 'web-01').dblclick();
    await expect(sessionTabs(app)).toContainText('web-01');

    let dialog = await openSettings(app, 'Appearance');
    await pick('Tab titles', 'Host address', '', '').apply(dialog);
    await expect(sessionTabs(app)).toContainText('web-01.example.com');
    await flip('Show the session sidebar', '', false).apply(dialog);
    await expect(app.locator('aside.sidebar')).toHaveCount(0);
    await flip('Show the session sidebar', '', true).apply(dialog);
    await expect(app.locator('aside.sidebar')).toHaveCount(1);
    await close(dialog);

    dialog = await openSettings(app, 'Behavior');
    await pick('Double-click on a saved session', 'Splits the pane', '', '').apply(dialog);
    await close(dialog);
    await sessionItem(app, 'db-primary').dblclick();
    await expect(app.locator('.pane-head__title')).toHaveCount(2);
    await expect(sessionTabs(app)).toHaveCount(1);
  });

  test('right click opens the menu instead of pasting', async ({ app }) => {
    await useDomRenderer(app);
    const dialog = await openSettings(app, 'Behavior');
    await pick('Right click', 'Context menu', '', '').apply(dialog);
    await close(dialog);
    await sessionItem(app, 'web-01').dblclick();
    await expect(app.locator('.xterm-rows')).toContainText('deploy@web-01');
    await app.locator('.xterm-screen').click({ button: 'right' });
    await expect(app.getByRole('menuitem', { name: 'Select All' })).toBeVisible();
  });
});

test.describe('settings: pages with actions', () => {
  test('key bindings: Backspace clears, the same keys twice are marked, "Reset all"', async ({ app, os }) => {
    const defaults = (await settings(app)).keybindings;
    const dialog = await openSettings(app, 'Keybindings');
    const row = (label: string) => dialog.locator('.kb-row').filter({ has: app.getByText(label, { exact: true }) });
    const chord = (label: string) => row(label).locator('.kb-chord');
    await chord('Quick connect…').click();
    await app.keyboard.press('Backspace');
    await expect(chord('Quick connect…')).toHaveText('Unassigned');
    await expect.poll(async () => (await settings(app)).keybindings['app.quickConnect']).toBe('');

    await chord('Key generator…').click();
    await app.keyboard.press(os === 'darwin' ? 'Meta+KeyN' : 'Control+Shift+KeyN');   // "New session…" has them
    await expect(row('Key generator…')).toHaveClass(/kb-row--conflict/);
    await expect(row('New session…')).toHaveClass(/kb-row--conflict/);

    await dialog.getByRole('button', { name: 'Reset all' }).click();
    await expect.poll(async () => (await settings(app)).keybindings).toEqual(defaults);
    await expect(dialog.locator('.kb-row--conflict')).toHaveCount(0);
  });

  test('key bindings: the snippets\u2019 shortcuts are listed, set and cleared there too', async ({ app, os }) => {
    const dialog = await openSettings(app, 'Keybindings');
    const row = dialog.locator('.kb-row').filter({ has: app.getByText('Disk usage', { exact: true }) });
    const shortcut = () =>
      app.evaluate(async () => {
        const module = '/src/bridge/api.ts';
        const { api } = (await import(module)) as typeof import('../src/bridge/api');
        return (await api.snippets.list()).snippets.find((s) => s.name === 'Disk usage')?.shortcut;
      });
    await row.locator('.kb-chord').click();
    await app.keyboard.press(os === 'darwin' ? 'Meta+KeyN' : 'Control+Shift+KeyN');   // "New session…" has them
    await expect(app.getByText('is used by “New session…”')).toBeVisible();
    await expect(row.locator('.kb-chord')).toHaveText('Unassigned');
    await row.locator('.kb-chord').click();
    await app.keyboard.press('Control+Alt+KeyJ');
    await expect.poll(shortcut).toBe('Ctrl+Alt+J');

    // A command that gets the same keys afterwards wins; both are marked.
    const keygen = dialog.locator('.kb-row').filter({ has: app.getByText('Key generator…', { exact: true }) });
    await keygen.locator('.kb-chord').click();
    await app.keyboard.press('Control+Alt+KeyJ');
    await expect(row).toHaveClass(/kb-row--conflict/);
    await expect(keygen).toHaveClass(/kb-row--conflict/);
    await row.getByTitle('Clear').click();
    await expect.poll(shortcut).toBe('');
    await expect(dialog.locator('.kb-row--conflict')).toHaveCount(0);
  });

  test('the app log opens from Data & backup and from the command palette', async ({ app, os }) => {
    const opened: string[] = [];
    app.on('console', (m) => {
      if (m.text().startsWith('[mock]')) opened.push(m.text());
    });
    await updateSettings(app, { logging: { directory: 'D:\\session-logs' } });   // the session logs: not the app's
    const log = 'C:\\Users\\mock\\AppData\\Roaming\\SSHTermaq\\logs\\sshtermaq.log';
    const dialog = await openSettings(app, 'Data & backup');
    await dialog.getByRole('button', { name: 'Open log' }).click();
    await expect.poll(() => opened).toContain(`[mock] open ${log}`);
    await dialog.getByRole('button', { name: os === 'darwin' ? 'Show in Finder' : 'Show in Explorer' }).click();
    await expect.poll(() => opened).toContain(`[mock] show in folder ${log}`);
    await close(dialog);

    opened.length = 0;
    const palette = await openPalette(app, os);
    await app.keyboard.type('app log');
    await expect(palette.getByRole('option', { name: /Open app log/ })).toBeVisible();
    await app.keyboard.press('Enter');
    await expect.poll(() => opened).toEqual([`[mock] open ${log}`]);
  });

  for (const [what, section, open] of [
    ['recording a key binding', 'Keybindings', (d: Locator) => d.locator('.kb-chord').first().click()],
    ['the list of fonts', 'Terminal', (d: Locator) => d.locator('.font-picker input').click()],
    ['the dialog of a new login', 'Credentials', (d: Locator) => d.getByRole('button', { name: /New login/ }).click()]
  ] as const) {
    test(`Esc closes only ${what}, not Settings`, async ({ app }) => {
      const dialog = await openSettings(app, section);
      await open(dialog);
      const opened = app.locator('.kb-chord--recording, [role="listbox"], [role="dialog"]:has([aria-label="Login name"])').last();
      await expect(opened).toBeVisible();
      await app.keyboard.press('Escape');
      await expect(opened).toBeHidden();
      await expect(dialog).toBeVisible();
      await app.keyboard.press('Escape');
      await expect(dialog).toBeHidden();
    });
  }

  test('colour schemes: copy a built-in one, edit, export, import, delete the one in use', async ({ app }) => {
    const dialog = await openSettings(app, 'Color schemes');
    const custom = async () => (await settings(app)).customSchemes;
    await dialog.getByRole('radio', { name: 'Nord', exact: true }).click();
    const name = field(dialog, 'Name').getByRole('textbox');
    await expect(name).toHaveValue('Nord (custom)');
    await name.fill('My Nord');
    await dialog.getByLabel('background', { exact: true }).fill('#101820');
    await expect.poll(async () => (await custom()).map((s) => [s.name, s.background])).toEqual([['My Nord', '#101820']]);

    await mockDialog(app, 'saveTextFile', '/exports/My Nord.json');
    await dialog.getByRole('button', { name: 'Export' }).click();
    await expect.poll(async () => (await savedFiles(app)).length).toBe(1);
    expect(JSON.parse((await savedFiles(app))[0].content)).toMatchObject({ name: 'My Nord', background: '#101820' });

    // A Windows Terminal scheme; text that isn't one says so and adds nothing.
    const json = dialog.getByPlaceholder(/"name": "My scheme"/);
    await json.fill('{ "name": "broken" }');
    await dialog.getByRole('button', { name: 'Import' }).click();
    await expect(app.getByText('Not a Windows Terminal color scheme')).toBeVisible();
    expect(await custom()).toHaveLength(1);
    await json.fill('{ "name": "Paper", "background": "#fafafa", "foreground": "#202020", "purple": "#aa00aa" }');
    await dialog.getByRole('button', { name: 'Import' }).click();
    await expect(name).toHaveValue('Paper');
    await expect.poll(custom).toHaveLength(2);
    expect((await custom())[1]).toMatchObject({ name: 'Paper', variant: 'light', magenta: '#aa00aa' });

    // The scheme in use: deleting it brings back the theme's own.
    await updateSettings(app, { terminal: { colorScheme: (await custom())[1].id } });
    await dialog.getByRole('button', { name: 'Delete' }).click();
    await expect.poll(async () => (await custom()).map((s) => s.name)).toEqual(['My Nord']);
    await expect.poll(async () => (await settings(app)).terminal.colorScheme).toBe('auto');
  });

  test('known hosts: search, select, remove', async ({ app }) => {
    // PuTTY's host keys from the mock importer.
    await app.getByRole('complementary').getByRole('button', { name: 'Import', exact: true }).click();
    const wizard = app.getByRole('dialog', { name: /^Import from PuTTY/ });
    await wizard.getByRole('button', { name: 'Import 8 sessions' }).click();
    await app.getByRole('dialog', { name: 'Import complete' }).getByRole('button', { name: 'Done' }).click();

    const dialog = await openSettings(app, 'Known hosts');
    const rows = dialog.locator('.hosts-body .hosts-row');
    const remove = dialog.getByRole('button', { name: /^Remove/ });
    await expect(rows.first()).toContainText('PuTTY');
    const count = await rows.count();
    expect(count).toBeGreaterThan(1);
    const first = (await rows.first().locator('.hosts-host').getAttribute('title'))!;
    await expect(remove).toBeDisabled();

    await dialog.getByPlaceholder(`Search ${count} hosts`).fill('no-such-host');
    await expect(dialog.getByText('No hosts match the search.')).toBeVisible();
    await dialog.getByPlaceholder(`Search ${count} hosts`).fill('');
    await rows.first().click();
    await expect(remove).toHaveText('Remove 1');
    await remove.click();
    await expect(rows).toHaveCount(count - 1);
    await expect(dialog.locator(`.hosts-host[title="${first}"]`)).toHaveCount(0);
    await expect(remove).toBeDisabled();
  });

  test('the default session: new sessions start from it, saved ones stay as they are', async ({ app }) => {
    const saved = (await stored(app)).sessions;
    const dialog = await openSettings(app, 'Default session');
    await dialog.getByRole('button', { name: 'Edit default session settings…' }).click();
    const editor = app.getByRole('dialog', { name: 'Default Settings' });
    const changes: [string, Change][] = [
      ['Session', type('Username', 'ops', 'username')],
      ['Connection', type('Keepalive interval', '75', 'connection.keepaliveSeconds', 75)],
      ['Terminal', type('Scrollback lines', '4000', 'terminal.scrollbackLines', 4000)]
    ];
    for (const [page, c] of changes) {
      await editorPage(editor, page);
      await c.apply(editor);
    }
    const before = (await settings(app)).defaultSession;
    await editor.getByRole('button', { name: 'Save defaults' }).click();
    await expect(editor).toBeHidden();
    const { updatedAt: _t, ...diff } = changed(before, (await settings(app)).defaultSession);
    expect(diff).toEqual(storedBy(changes.map(([, c]) => c)));
    expect((await stored(app)).sessions).toEqual(saved);

    await app.getByRole('complementary').getByRole('button', { name: 'New', exact: true }).click();
    const fresh = app.getByRole('dialog', { name: 'New session' });
    for (const [page, c] of changes) {
      await editorPage(fresh, page);
      await c.shows(fresh);
    }
  });

  test('data and backup: the log folder, export and import of all sessions', async ({ app }) => {
    await setAndCompare(app, 'Data & backup', [type('Session log folder', '/logs/ssh', 'logging.directory')]);
    const dialog = app.getByRole('dialog', { name: 'Settings' });
    await expect(dialog.getByRole('button', { name: 'Open folder' })).toBeEnabled();
    await dialog.getByRole('button', { name: 'Export JSON…' }).click();
    await expect(app.getByText('Sessions exported')).toBeVisible();
    await dialog.getByRole('button', { name: 'Import…' }).click();
    await expect(app.getByRole('dialog', { name: /Import|backup/ })).toBeVisible();
  });
});
