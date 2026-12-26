/**
 * The sidebar's Snippets list against the mock backend: its seed holds Disk usage (df -h), Load and uptime (uptime),
 * Restart nginx (two lines, asks first, tagged for the Production/Web folder) and, in Docker, Running containers and
 * Container logs ({{?Lines:100}}, {{?Container}}). The mock shell answers df -h and uptime, and "<line>: command not
 * found" to anything else, so what a run typed shows in the terminal.
 */
import { expect, type Locator, type Page } from '@playwright/test';
import { test } from './fixtures';
import { mockDialog, openPalette, savedFiles, sessionItem, terminalText, updateSettings, useDomRenderer } from './helpers';

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const sidebarTab = (page: Page, name: 'Sessions' | 'Snippets') =>
  page.getByRole('tablist', { name: 'Sidebar list' }).getByRole('tab', { name, exact: true });

const snippetsTree = (page: Page) => page.getByRole('tree', { name: 'Snippets' });

/** A snippet's row; it reads "<name> <first line>" when the two differ. */
const snippetItem = (page: Page, name: string): Locator =>
  snippetsTree(page).getByRole('treeitem', { name: new RegExp(`^${escapeRegExp(name)}( |$)`) });

async function showSnippets(page: Page): Promise<Locator> {
  await sidebarTab(page, 'Snippets').click();
  await expect(sidebarTab(page, 'Snippets')).toHaveAttribute('aria-selected', 'true');
  const tree = snippetsTree(page);
  await expect(tree).toBeVisible();
  return tree;
}

/** Connects web-01 (Production/Web) in a tab and waits for its prompt. */
async function connectWeb01(page: Page): Promise<void> {
  await sessionItem(page, 'web-01').dblclick();
  await expect(terminalText(page)).toContainText('deploy@web-01');
}

/** Right-clicks the empty part of the Snippets list (below its rows). */
async function emptyAreaMenu(page: Page): Promise<void> {
  const tree = snippetsTree(page);
  const box = (await tree.boundingBox())!;
  await tree.click({ button: 'right', position: { x: 40, y: box.height - 12 } });
}

/** The first shortcut the app offers, as it is pressed and as it is shown. */
const SUGGESTED = (os: string) => (os === 'darwin' ? { keys: 'Alt+Meta+Digit1', label: '⌥⌘1', stored: 'Alt+Meta+1' } : { keys: 'Alt+Shift+Digit1', label: 'Alt+Shift+1', stored: 'Alt+Shift+1' });

async function editSnippet(page: Page, name: string): Promise<Locator> {
  await snippetItem(page, name).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Edit…' }).click();
  const editor = page.getByRole('dialog', { name: 'Edit snippet' });
  await expect(editor).toBeVisible();
  return editor;
}

const storedSnippet = (page: Page, name: string) =>
  page.evaluate(async (n) => {
    const module = '/src/bridge/api.ts';
    const { api } = (await import(module)) as typeof import('../src/bridge/api');
    return (await api.snippets.list()).snippets.find((s) => s.name === n);
  }, name);

const ALL_PANES = (os: string) => (os === 'darwin' ? 'Meta' : 'Control');

test.describe('snippets', () => {
  test.beforeEach(async ({ app }) => {
    await useDomRenderer(app);
  });

  test('the Sessions | Snippets switch is remembered after a restart', async ({ app }) => {
    await showSnippets(app);
    await expect(snippetItem(app, 'Disk usage')).toBeVisible();
    await expect(app.getByRole('tree', { name: 'Sessions' })).toHaveCount(0);
    await expect(app.getByRole('complementary', { name: 'Snippets' })).toBeVisible();
    await expect(sidebarTab(app, 'Snippets')).toHaveAttribute('title', /^Snippets \(.+\)$/);   // the shortcut
    await app.reload();
    await expect(snippetsTree(app)).toBeVisible({ timeout: 15_000 });
    await expect(sidebarTab(app, 'Snippets')).toHaveAttribute('aria-selected', 'true');
    await sidebarTab(app, 'Sessions').click();
    await expect(sessionItem(app, 'web-01')).toBeVisible();
  });

  test('the shortcut switches Sessions and Snippets, and opens a hidden sidebar on Snippets', async ({ app, os }) => {
    const keys = os === 'darwin' ? 'Alt+Meta+KeyS' : 'Alt+Shift+KeyS';
    await expect(sessionItem(app, 'web-01')).toBeVisible();
    await app.keyboard.press(keys);
    await expect(snippetsTree(app)).toBeVisible();
    await app.keyboard.press(keys);
    await expect(sessionItem(app, 'web-01')).toBeVisible();

    await app.getByRole('button', { name: 'Hide the session sidebar' }).click();
    await expect(app.getByRole('complementary')).toHaveCount(0);
    await app.keyboard.press(keys);
    await expect(snippetsTree(app)).toBeVisible();
  });

  test('without a terminal tab the snippets are greyed out and clicking one says why', async ({ app }) => {
    await showSnippets(app);
    const row = snippetItem(app, 'Disk usage');
    await expect(row).toHaveAttribute('title', /Open a terminal tab to run snippets/);
    await row.click();
    await expect(app.getByText('Can\'t run "Disk usage"')).toBeVisible();
  });

  test('clicking a snippet runs it in the active terminal and the shell answers', async ({ app }) => {
    await connectWeb01(app);
    await showSnippets(app);
    const row = snippetItem(app, 'Disk usage');
    await expect(row).toHaveAttribute('title', /Click: run/);
    await row.click();
    await expect(terminalText(app)).toContainText('Filesystem');
    // The terminal has the focus again: typing goes to the shell.
    await app.keyboard.type('uptime');
    await app.keyboard.press('Enter');
    await expect(terminalText(app)).toContainText('load average');
  });

  test('Shift+click inserts the text without pressing Enter', async ({ app }) => {
    await connectWeb01(app);
    await showSnippets(app);
    await snippetItem(app, 'Disk usage').click({ modifiers: ['Shift'] });
    await expect(terminalText(app)).toContainText('$ df -h');
    await expect(terminalText(app)).not.toContainText('Filesystem');
    await app.keyboard.press('Enter');
    await expect(terminalText(app)).toContainText('Filesystem');
  });

  test('Ctrl+click (Cmd+click on macOS) runs it in every pane of the tab', async ({ app, os }) => {
    await connectWeb01(app);
    const palette = await openPalette(app, os);
    await app.keyboard.type('split right');
    await expect(palette.getByRole('option', { name: /Split pane right/ })).toBeVisible();
    await app.keyboard.press('Enter');
    const terms = app.locator('.xterm-rows');
    await expect(terms).toHaveCount(2);
    await expect(terms.nth(1)).toContainText('deploy@web-01');

    await showSnippets(app);
    await snippetItem(app, 'Load and uptime').click();
    await expect(terms.filter({ hasText: 'load average' })).toHaveCount(1);   // a plain click: the active pane only

    const disk = snippetItem(app, 'Disk usage');
    if (os === 'win32' && process.platform === 'darwin') {
      // The Windows layout in a browser on a Mac, where Ctrl+click is a right-click and no click arrives: send the click itself.
      await disk.dispatchEvent('click', { ctrlKey: true });
    } else {
      await disk.click({ modifiers: [ALL_PANES(os)] });
    }
    await expect(terms.nth(0)).toContainText('Filesystem');
    await expect(terms.nth(1)).toContainText('Filesystem');
  });

  test('a snippet with {{?Name}} asks for its values first', async ({ app }) => {
    await connectWeb01(app);
    await showSnippets(app);
    await snippetsTree(app).getByRole('treeitem', { name: /^Docker/ }).waitFor();
    await snippetItem(app, 'Container logs').click();
    const dialog = app.getByRole('dialog', { name: 'Container logs' });
    await expect(dialog.getByLabel('Lines')).toHaveValue('100');
    await dialog.getByLabel('Container').fill('web');
    await dialog.getByRole('button', { name: 'Run', exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect(terminalText(app)).toContainText('docker logs --tail 100 -f web: command not found');

    // The values given last time are offered again.
    await snippetItem(app, 'Container logs').click();
    await expect(dialog.getByLabel('Container')).toHaveValue('web');
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(dialog).toBeHidden();
  });

  test('"Ask before running" shows the text, and Cancel types nothing', async ({ app }) => {
    await connectWeb01(app);
    await showSnippets(app);
    const ask = app.getByRole('dialog', { name: 'Run "Restart nginx"?' });

    await snippetItem(app, 'Restart nginx').click();
    await expect(ask).toContainText('systemctl status nginx --no-pager');
    await ask.getByRole('button', { name: 'Cancel' }).click();
    await expect(ask).toBeHidden();
    await expect(terminalText(app)).not.toContainText('systemctl');

    await snippetItem(app, 'Restart nginx').click();
    await ask.getByRole('button', { name: 'Run', exact: true }).click();
    await expect(terminalText(app)).toContainText('sudo systemctl restart nginx: command not found');
    await expect(terminalText(app)).toContainText('systemctl status nginx --no-pager: command not found');
  });

  test('a new snippet: named after its first line, tagged for a folder of sessions, filled from the session', async ({ app }) => {
    await connectWeb01(app);
    await showSnippets(app);
    await app.getByRole('button', { name: 'New snippet', exact: true }).click();
    const editor = app.getByRole('dialog', { name: 'New snippet' });
    await editor.getByLabel('Command').fill('echo {{user}}@{{host}}:{{port}}\necho {{session}} {{unknown}}');
    await editor.getByLabel('Add a session tag').selectOption({ label: 'Folder: Production' });
    await expect(editor.getByText('Production', { exact: true })).toBeVisible();
    await editor.getByRole('button', { name: 'Save' }).click();
    await expect(editor).toBeHidden();

    const row = snippetItem(app, 'echo {{user}}@{{host}}:{{port}}');
    await expect(row).toHaveAccessibleName(/Tagged for this session$/);   // web-01 is in Production/Web
    await row.click();
    await expect(terminalText(app)).toContainText('echo deploy@web-01.example.com:22: command not found');
    await expect(terminalText(app)).toContainText('echo web-01 {{unknown}}: command not found');
  });

  test('the tag filter shows only the snippets tagged for the active tab\u2019s session', async ({ app }) => {
    await connectWeb01(app);
    await showSnippets(app);
    const filter = app.getByRole('button', { name: 'Only snippets tagged for web-01' });
    await filter.click();
    await expect(filter).toHaveAttribute('aria-pressed', 'true');
    await expect(snippetItem(app, 'Restart nginx')).toBeVisible();
    await expect(snippetItem(app, 'Disk usage')).toHaveCount(0);
    await filter.click();
    await expect(snippetItem(app, 'Disk usage')).toBeVisible();
  });

  test('the command palette lists snippets and runs them', async ({ app, os }) => {
    await connectWeb01(app);
    const palette = await openPalette(app, os);
    await app.keyboard.type('disk usage');
    await expect(palette.getByRole('option', { name: /Snippet: Disk usage/ })).toBeVisible();
    await app.keyboard.press('Enter');
    await expect(palette).toBeHidden();
    await expect(terminalText(app)).toContainText('Filesystem');
  });

  test('"Save as Snippet…" in the terminal menu starts a snippet from the selection', async ({ app }) => {
    await connectWeb01(app);
    // Right-click pastes (the default); Shift+right-click opens the menu.
    const term = app.locator('.xterm-screen').first();
    await term.click({ button: 'right', modifiers: ['Shift'] });
    await expect(app.getByRole('menuitem', { name: 'Save as Snippet…' })).toBeDisabled();   // nothing selected
    await app.getByRole('menuitem', { name: 'Select All' }).click();
    await term.click({ button: 'right', modifiers: ['Shift'] });
    await app.getByRole('menuitem', { name: 'Save as Snippet…' }).click();
    const editor = app.getByRole('dialog', { name: 'New snippet' });
    await expect(editor.getByLabel('Command')).toHaveValue(/Welcome to Ubuntu/);
    await expect(sidebarTab(app, 'Snippets')).toHaveAttribute('aria-selected', 'true');
    await editor.getByRole('button', { name: 'Cancel' }).click();
  });

  test('export and import: what is already there is skipped, a deleted snippet comes back', async ({ app }) => {
    await showSnippets(app);
    await mockDialog(app, 'saveTextFile', 'C:\\Users\\demo\\snippets.json');
    await emptyAreaMenu(app);
    await app.getByRole('menuitem', { name: 'Export all snippets…' }).click();
    await expect(app.getByText('Exported 5 snippets')).toBeVisible();
    const [file] = await savedFiles(app);
    expect(file.path).toBe('C:\\Users\\demo\\snippets.json');
    expect(JSON.parse(file.content)).toMatchObject({ format: 'sshtermaq-snippets', version: 1 });

    await snippetItem(app, 'Disk usage').click({ button: 'right' });
    await app.getByRole('menuitem', { name: 'Delete' }).click();
    await app.getByRole('dialog', { name: 'Delete snippet?' }).getByRole('button', { name: 'Delete' }).click();
    await expect(snippetItem(app, 'Disk usage')).toHaveCount(0);

    await mockDialog(app, 'openFile', 'C:\\Users\\demo\\snippets.json');
    await emptyAreaMenu(app);
    await app.getByRole('menuitem', { name: 'Import snippets…' }).click();
    await expect(app.getByText('Imported 1 snippet', { exact: true })).toBeVisible();
    await expect(snippetItem(app, 'Disk usage')).toBeVisible();
  });

  test('a shortcut runs the snippet in the active terminal, and shows in the list and the palette', async ({ app, os }) => {
    const { keys, label, stored } = SUGGESTED(os);
    await connectWeb01(app);
    await showSnippets(app);
    const editor = await editSnippet(app, 'Disk usage');
    await editor.getByRole('button', { name: `Use ${label}` }).click();
    await expect(editor.getByRole('button', { name: `Shortcut: ${label}` })).toBeVisible();
    await editor.getByRole('button', { name: 'Save' }).click();
    await expect(editor).toBeHidden();
    expect((await storedSnippet(app, 'Disk usage'))?.shortcut).toBe(stored);
    await expect(snippetItem(app, 'Disk usage')).toContainText(label);

    // Not while typing in a text field.
    await app.getByRole('textbox', { name: 'Search snippets' }).click();
    await app.keyboard.press(keys);
    await expect(terminalText(app)).not.toContainText('df -h');

    await app.locator('.xterm-screen').first().click();
    await app.keyboard.press(keys);
    await expect(terminalText(app)).toContainText('Filesystem');

    const palette = await openPalette(app, os);
    await app.keyboard.type('disk usage');
    await expect(palette.getByRole('option', { name: /Snippet: Disk usage/ })).toContainText(label);
    await app.keyboard.press('Escape');

    // The next snippet is offered the next one; a copy starts without.
    await snippetItem(app, 'Disk usage').click({ button: 'right' });
    await app.getByRole('menuitem', { name: 'Duplicate' }).click();
    const copy = await editSnippet(app, 'Disk usage copy');
    await expect(copy.getByRole('button', { name: 'Shortcut: none' })).toBeVisible();
    await expect(copy.getByRole('button', { name: `Use ${label.replace('1', '2')}` })).toBeVisible();
  });

  test('pressing keys for a shortcut: taken ones are refused with the reason, Esc and Backspace', async ({ app, os }) => {
    const mac = os === 'darwin';
    const { keys, label } = SUGGESTED(os);
    await showSnippets(app);
    let editor = await editSnippet(app, 'Disk usage');
    const field = editor.getByRole('button', { name: /^Shortcut: / });
    const press = async (chord: string) => {
      await field.click();
      await expect(field).toHaveText('Press keys…');
      await app.keyboard.press(chord);
    };
    await press(mac ? 'Meta+KeyN' : 'Control+Shift+KeyN');
    await expect(editor.getByRole('alert')).toContainText('is used by “New session…”');
    await press('Control+KeyC');
    await expect(editor.getByRole('alert')).toContainText('is a key of the terminal');
    await press('KeyA');
    await expect(editor.getByRole('alert')).toContainText('is for typing');
    await expect(field).toHaveText('None');

    // Esc ends only the recording.
    await press('Escape');
    await expect(field).toHaveText('None');
    await expect(editor).toBeVisible();

    await press('F6');
    await expect(field).toHaveText('F6');
    await expect(editor.getByText('such as mc and htop')).toBeVisible();   // allowed, with what it costs
    await press('Backspace');
    await expect(field).toHaveText('None');
    await press(keys);
    await expect(field).toHaveText(label);
    await editor.getByRole('button', { name: 'Save' }).click();
    await expect(editor).toBeHidden();

    editor = await editSnippet(app, 'Load and uptime');
    await press(keys);
    await expect(editor.getByRole('alert')).toContainText(`${label} is used by the snippet “Disk usage”`);
  });

  test('shortcuts travel with exported snippets: kept when free, left out when taken', async ({ app, os }) => {
    const { stored } = SUGGESTED(os);
    const file = (name: string, shortcut: string) => ({ name, text: `echo ${name}`, shortcut, syntax: 'cmd' });
    // As written on the other system: its Alt+Shift+2 / ⌥⌘2 is this one's.
    const foreign = os === 'darwin' ? 'Alt+Shift+2' : 'Alt+Meta+2';
    await showSnippets(app);
    const editor = await editSnippet(app, 'Disk usage');
    await editor.getByRole('button', { name: /^Use / }).click();
    await editor.getByRole('button', { name: 'Save' }).click();
    await expect(editor).toBeHidden();

    await mockDialog(app, 'saveTextFile', 'C:\\Users\\demo\\snippets.json');
    await emptyAreaMenu(app);
    await app.getByRole('menuitem', { name: 'Export all snippets…' }).click();
    await expect(app.getByText('Exported 5 snippets')).toBeVisible();
    const exported = JSON.parse((await savedFiles(app))[0].content) as { snippets: { name: string; shortcut: string }[] };
    expect(exported.snippets.find((s) => s.name === 'Disk usage')?.shortcut).toBe(stored);

    await app.evaluate(
      (content) => (globalThis as unknown as { __mockSaved: { path: string; content: string }[] }).__mockSaved.push({ path: 'C:\\other.json', content }),
      JSON.stringify({ format: 'sshtermaq-snippets', version: 1, snippets: [file('Clash', stored), file('Other', foreign)], folders: [] })
    );
    await mockDialog(app, 'openFile', 'C:\\other.json');
    await emptyAreaMenu(app);
    await app.getByRole('menuitem', { name: 'Import snippets…' }).click();
    await expect(app.getByText('1 without its shortcut: not free here')).toBeVisible();
    expect(await storedSnippet(app, 'Clash')).toMatchObject({ shortcut: '', syntax: 'cmd' });
    expect((await storedSnippet(app, 'Other'))?.shortcut).toBe(stored.replace('1', '2'));
  });

  test('syntax colours: told from the text, chosen, none, and off for the whole app', async ({ app }) => {
    await connectWeb01(app);
    await showSnippets(app);
    let editor = await editSnippet(app, 'Restart nginx');
    const syntax = editor.getByLabel('Syntax');
    const command = editor.getByLabel('Command');
    const colored = editor.locator('.code-area__layer');
    await expect(syntax.locator('option:checked')).toHaveText('Auto (Bash / sh)');
    await expect(colored.locator('.syn--command')).toHaveText(['sudo', 'systemctl', 'systemctl']);
    // The coloured text is the field's text.
    expect(await colored.textContent()).toBe(await command.inputValue());

    await command.fill('Get-ChildItem -Recurse # all');
    await expect(syntax.locator('option:checked')).toHaveText('Auto (PowerShell)');
    await expect(colored.locator('.syn--command')).toHaveText('Get-ChildItem');
    await command.fill('del /q %TEMP%\\x');
    await expect(syntax.locator('option:checked')).toHaveText('Auto (Command Prompt)');
    await expect(colored.locator('.syn--variable')).toHaveText('%TEMP%');

    await syntax.selectOption('none');
    await expect(colored.locator('.syn')).toHaveCount(0);
    await command.fill('echo one two');
    await syntax.selectOption('sh');
    await editor.getByRole('button', { name: 'Save' }).click();
    await expect(editor).toBeHidden();
    expect((await storedSnippet(app, 'Restart nginx'))?.syntax).toBe('sh');

    const ask = app.getByRole('dialog', { name: 'Run "Restart nginx"?' });
    await snippetItem(app, 'Restart nginx').click();
    await expect(ask.locator('.syn--command')).toHaveText('echo');
    await ask.getByRole('button', { name: 'Cancel' }).click();

    await updateSettings(app, { appearance: { highlightSnippets: false } });
    await snippetItem(app, 'Restart nginx').click();
    await expect(ask).toContainText('echo one two');
    await expect(ask.locator('.syn')).toHaveCount(0);
    await ask.getByRole('button', { name: 'Cancel' }).click();
    editor = await editSnippet(app, 'Restart nginx');
    await expect(editor.getByText('Colors are off in Settings › Appearance.')).toBeVisible();
    await expect(editor.locator('.syn')).toHaveCount(0);
  });

  test('the arrow shows the whole text under the row, in colour, and never runs it; closed again after a restart', async ({ app }) => {
    await connectWeb01(app);
    await showSnippets(app);
    const row = snippetItem(app, 'Restart nginx');
    const text = app.getByRole('group', { name: 'Text of Restart nginx' });
    const ask = app.getByRole('dialog', { name: 'Run "Restart nginx"?' });
    await expect(row).toHaveAttribute('aria-expanded', 'false');
    await expect(text).toHaveCount(0);

    await row.getByTitle('Show text').click();
    await expect(row).toHaveAttribute('aria-expanded', 'true');
    await expect(text.locator('pre')).toHaveText('sudo systemctl restart nginx\nsystemctl status nginx --no-pager');
    await expect(text.locator('.syn--command')).toHaveText(['sudo', 'systemctl', 'systemctl']);
    await expect(text).toContainText('Asks first: it drops open connections.');   // the note

    // Reading, selecting, and keys in the text: nothing runs.
    await text.locator('pre').dblclick({ position: { x: 20, y: 14 } });
    expect(await app.evaluate(() => window.getSelection()?.toString().trim())).toBe('sudo');
    await app.keyboard.press('Enter');
    await expect(ask).toBeHidden();
    await row.getByTitle('Hide text').click();
    await expect(text).toHaveCount(0);
    await expect(ask).toBeHidden();

    // Keyboard: Right opens, Left closes, the next Left goes to the folder. The menu does the same.
    const logs = snippetItem(app, 'Container logs');
    const logsText = app.getByRole('group', { name: 'Text of Container logs' });
    await snippetsTree(app).focus();
    await logs.click({ button: 'right' });
    await app.getByRole('menuitem', { name: 'Show text' }).click();
    await expect(logsText).toBeVisible();
    await snippetsTree(app).focus();
    await app.keyboard.press('ArrowLeft');
    await expect(logsText).toHaveCount(0);
    await expect(logs).toHaveAttribute('aria-selected', 'true');
    await app.keyboard.press('ArrowRight');
    await expect(logsText).toBeVisible();
    await app.keyboard.press('ArrowLeft');
    await app.keyboard.press('ArrowLeft');
    await expect(snippetsTree(app).getByRole('treeitem', { name: /^Docker/ })).toHaveAttribute('aria-selected', 'true');

    // The row still runs it; "Collapse all" closes it; colours follow the setting; a restart starts with all closed.
    await row.getByTitle('Show text').click();
    await row.click();
    await ask.getByRole('button', { name: 'Cancel' }).click();
    await expect(text).toBeVisible();
    await updateSettings(app, { appearance: { highlightSnippets: false } });
    await expect(text.locator('.syn')).toHaveCount(0);
    await app.getByRole('button', { name: 'Collapse all', exact: true }).click();
    await expect(text).toHaveCount(0);
    await row.getByTitle('Show text').click();
    await expect(text).toBeVisible();
    await app.reload();
    await expect(row).toBeVisible({ timeout: 15_000 });
    await expect(text).toHaveCount(0);
  });

  test('a long text scrolls inside; its menu copies it, or what is selected', async ({ app }) => {
    const long = Array.from({ length: 40 }, (_, i) => `echo line ${i + 1}`).join('\n');
    await app.evaluate(async (t) => {
      const module = '/src/bridge/api.ts';
      const { api } = (await import(module)) as typeof import('../src/bridge/api');
      const s = (await api.snippets.list()).snippets.find((x) => x.name === 'Disk usage')!;
      await api.snippets.save({ ...s, text: t });
    }, long);
    await showSnippets(app);
    await snippetItem(app, 'Disk usage').getByTitle('Show text').click();   // no terminal: reading works all the same
    const text = app.getByRole('group', { name: 'Text of Disk usage' });
    const code = text.locator('pre');
    const size = await code.evaluate((e) => ({ shown: e.clientHeight, all: e.scrollHeight }));
    expect(size.shown).toBeLessThan(size.all / 2);
    await expect(snippetItem(app, 'Load and uptime')).toBeInViewport();

    // What is copied is noted instead: the browser may not read the clipboard, and the real one stays as it is.
    await app.evaluate(() => {
      navigator.clipboard.writeText = async (t: string) => void ((window as unknown as { __copied: string }).__copied = t);
    });
    const copied = () => app.evaluate(() => (window as unknown as { __copied?: string }).__copied ?? '');
    await code.click({ button: 'right' });
    await app.getByRole('menuitem', { name: 'Copy text' }).click();
    await expect.poll(async () => copied()).toBe(long);
    await code.dblclick({ position: { x: 14, y: 14 } });
    await code.click({ button: 'right', position: { x: 14, y: 14 } });
    await app.getByRole('menuitem', { name: 'Copy', exact: true }).click();
    await expect.poll(async () => (await copied()).trim()).toBe('echo');
  });

  test('macOS: Cmd+C is left to the system for text selected in an opened snippet, not in the terminal', async ({ app, os }) => {
    test.skip(os !== 'darwin', 'the terminal copies with Ctrl+Shift+C on Windows');
    await connectWeb01(app);
    await showSnippets(app);
    await snippetItem(app, 'Disk usage').getByTitle('Show text').click();
    await app.evaluate(() => {
      const w = window as unknown as { __taken: boolean[] };
      w.__taken = [];
      // Capture on window, after the app's own listener: it sees whether the app took the key.
      window.addEventListener('keydown', (e) => e.key.toLowerCase() === 'c' && w.__taken.push(e.defaultPrevented), true);
    });
    const taken = () => app.evaluate(() => (window as unknown as { __taken: boolean[] }).__taken);
    await app.getByRole('group', { name: 'Text of Disk usage' }).locator('pre').dblclick({ position: { x: 14, y: 14 } });
    expect(await app.evaluate(() => window.getSelection()?.toString())).toBeTruthy();
    await app.keyboard.press('Meta+C');
    await expect.poll(taken).toEqual([false]);
    await app.locator('.xterm-helper-textarea').first().focus();
    await app.keyboard.press('Meta+C');
    await expect.poll(taken).toEqual([false, true]);
  });

  test('variables: a value from the command becomes a field, is renamed, changed there, and filled in when it runs', async ({ app }) => {
    await connectWeb01(app);
    await showSnippets(app);
    await app.getByRole('button', { name: 'New snippet', exact: true }).click();
    let editor = app.getByRole('dialog', { name: 'New snippet' });
    let vars = editor.getByRole('group', { name: 'Variables' });
    await editor.getByLabel('Name', { exact: true }).fill('Game');
    const command = editor.getByLabel('Command');
    await command.fill('run big /srv/{{host}}');

    // Select "big", Add variable: it is the value; the name is ready to be typed over, and Enter goes on to the value.
    await command.evaluate((e: HTMLTextAreaElement) => e.setSelectionRange(4, 7));
    await vars.getByRole('button', { name: 'Add variable' }).click();
    await expect(command).toHaveValue('run {{name}} /srv/{{host}}');
    await expect(vars.getByLabel('Variable name')).toBeFocused();
    await app.keyboard.type('GAME');
    await app.keyboard.press('Enter');
    await expect(vars.getByLabel('Value of GAME')).toBeFocused();
    await expect(vars.getByLabel('Value of GAME')).toHaveValue('big');
    await expect(command).toHaveValue('run {{GAME}} /srv/{{host}}');

    // A name typed in the command gets its row by itself; host is the session's.
    await command.fill('run {{GAME}} /srv/{{host}}/{{GAME}} {{item}} {{speed}}');
    await expect(vars.getByLabel('Variable name')).toHaveCount(3);
    await expect(vars.getByText('No value: {{item}} is typed as written')).toBeVisible();
    await vars.getByLabel('Value of speed').fill('4');

    // Names that can't be: said while typing; left like that, the old one stays. Tab to the value keeps the focus there.
    const name = vars.getByLabel('Variable name').nth(2);
    await name.fill('host');
    await expect(vars.getByText('{{host}} is filled in from the session')).toBeVisible();
    await name.fill('GAME');
    await expect(vars.getByText('There is already a variable with this name')).toBeVisible();
    await command.focus();
    await expect(name).toHaveValue('speed');
    await name.fill('pace');
    await app.keyboard.press('Tab');
    await expect(vars.getByLabel('Value of pace')).toBeFocused();
    await expect(command).toHaveValue('run {{GAME}} /srv/{{host}}/{{GAME}} {{item}} {{pace}}');
    await editor.getByRole('button', { name: 'Save' }).click();
    await expect(editor).toBeHidden();
    expect((await storedSnippet(app, 'Game'))?.variables).toEqual([{ name: 'GAME', value: 'big', ask: false }, { name: 'pace', value: '4', ask: false }]);

    await snippetItem(app, 'Game').click();
    await expect(terminalText(app)).toContainText('run big /srv/web-01.example.com/big {{item}} 4: command not found');

    // Only the value changes; one the command no longer has can be removed.
    editor = await editSnippet(app, 'Game');
    vars = editor.getByRole('group', { name: 'Variables' });
    await vars.getByLabel('Value of GAME').fill('small');
    await editor.getByLabel('Command').fill('run {{GAME}}');
    await expect(vars.getByText('Not used in the command')).toBeVisible();
    await vars.getByRole('button', { name: 'Remove pace' }).click();
    await expect(vars.getByLabel('Variable name')).toHaveCount(1);
    await editor.getByRole('button', { name: 'Save' }).click();
    await expect(editor).toBeHidden();
    await snippetItem(app, 'Game').click();
    await expect(terminalText(app)).toContainText('run small: command not found');
    await snippetItem(app, 'Game').getByTitle('Show text').click();
    await expect(app.getByRole('group', { name: 'Text of Game' })).toContainText('GAME = small');
  });

  test('a variable that asks offers its value each time; a password in one is warned about', async ({ app }) => {
    await connectWeb01(app);
    await showSnippets(app);
    let editor = await editSnippet(app, 'Disk usage');
    let vars = editor.getByRole('group', { name: 'Variables' });
    const warning = editor.getByText('This looks like a password');
    await editor.getByLabel('Command').fill('start {{GAME}} {{Password}}');
    await vars.getByLabel('Value of GAME').fill('big');
    await vars.getByLabel('Ask each time').first().check();
    await vars.getByLabel('Value of Password').fill('hunter2');
    await expect(warning).toBeVisible();
    await vars.getByLabel('Value of Password').fill('');
    await vars.getByLabel('Ask each time').nth(1).check();
    await expect(warning).toHaveCount(0);
    await editor.getByRole('button', { name: 'Save' }).click();
    await expect(editor).toBeHidden();

    const ask = app.getByRole('dialog', { name: 'Disk usage' });
    await snippetItem(app, 'Disk usage').click();
    await expect(ask.getByLabel('GAME')).toHaveValue('big');
    await expect(ask.getByLabel('Password')).toHaveAttribute('type', 'password');
    await ask.getByLabel('GAME').fill('other');
    await ask.getByLabel('Password').fill('pw');
    await ask.getByRole('button', { name: 'Run', exact: true }).click();
    await expect(terminalText(app)).toContainText('start other pw: command not found');
    await snippetItem(app, 'Disk usage').click();
    await expect(ask.getByLabel('GAME')).toHaveValue('big');   // its own value, not the last one
    await expect(ask.getByLabel('Password')).toHaveValue('');
    await ask.getByRole('button', { name: 'Cancel' }).click();

    // "Add variable" without a cursor in the command: at its end.
    editor = await editSnippet(app, 'Load and uptime');
    vars = editor.getByRole('group', { name: 'Variables' });
    await vars.getByRole('button', { name: 'Add variable' }).click();
    await expect(editor.getByLabel('Command')).toHaveValue('uptime{{name}}');
  });

  test('folders: create, move a snippet in, delete the folder and keep its snippets', async ({ app }) => {
    await showSnippets(app);
    await app.getByRole('button', { name: 'New folder', exact: true }).click();
    const ask = app.getByRole('dialog', { name: 'New folder' });
    await ask.getByLabel('Folder name').fill('Ops');
    await ask.getByRole('button', { name: 'Create' }).click();
    const folder = snippetsTree(app).getByRole('treeitem', { name: /^Ops/ });
    await expect(folder).toBeVisible();

    await snippetItem(app, 'Disk usage').click({ button: 'right' });
    await app.getByRole('menuitem', { name: 'Move to folder' }).hover();
    await app.getByRole('menuitem', { name: 'Ops', exact: true }).click();
    await expect(snippetItem(app, 'Disk usage')).toHaveAttribute('aria-level', '2');

    await folder.click({ button: 'right' });
    await app.getByRole('menuitem', { name: 'Delete…' }).click();
    const del = app.getByRole('dialog', { name: 'Delete folder?' });
    await del.getByRole('button', { name: 'Delete folder' }).click();
    await expect(folder).toHaveCount(0);
    await expect(snippetItem(app, 'Disk usage')).toHaveAttribute('aria-level', '1');
  });
});
