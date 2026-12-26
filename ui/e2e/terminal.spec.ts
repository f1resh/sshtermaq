import { expect, test } from './fixtures';
import { confirmClose, openPalette, sessionItem, sessionTabs, terminalText, updateSettings, useDomRenderer } from './helpers';
import type { Page } from '@playwright/test';

test.describe('connecting and terminals', () => {
  test.beforeEach(async ({ app }) => {
    await useDomRenderer(app);
  });

  test('double-clicking a session opens a tab with the shell', async ({ app }) => {
    await sessionItem(app, 'web-01').dblclick();
    await expect(app.getByRole('tab', { name: /web-01/, selected: true })).toBeVisible();
    await expect(terminalText(app)).toContainText('Welcome to Ubuntu');
    await expect(terminalText(app)).toContainText('deploy@web-01');
  });

  test('typed commands reach the shell and its output is shown', async ({ app }) => {
    await sessionItem(app, 'web-01').dblclick();
    await expect(terminalText(app)).toContainText('deploy@web-01');
    await app.locator('.xterm-helper-textarea').first().focus();
    await app.keyboard.type('help');
    await app.keyboard.press('Enter');
    await expect(terminalText(app)).toContainText('Commands: help');
  });

  test('closing the tab returns to the welcome screen', async ({ app }) => {
    await sessionItem(app, 'web-01').dblclick();
    const tab = app.getByRole('tab', { name: /web-01/ });
    await expect(tab).toBeVisible();
    await tab.getByRole('button', { name: 'Close tab' }).click();
    await confirmClose(app);   // a connected session asks first
    await expect(tab).toHaveCount(0);
    await expect(app.getByRole('heading', { name: 'Recent sessions' })).toBeVisible();
  });

  test('quick connect opens a session from user@host', async ({ app }) => {
    const input = app.getByRole('main').getByRole('textbox').first();
    await input.fill('admin@quick.example.com');
    await app.getByRole('main').getByRole('button', { name: 'Connect' }).click();
    await expect(app.getByRole('tab', { name: /quick\.example\.com/ })).toBeVisible();
    await expect(terminalText(app)).toContainText('admin@');
  });

  test('split right from the command palette makes two panes', async ({ app, os }) => {
    await sessionItem(app, 'web-01').dblclick();
    await expect(terminalText(app)).toContainText('deploy@web-01');
    const palette = await openPalette(app, os);
    await app.keyboard.type('split right');
    await expect(palette.getByRole('option', { name: /Split pane right/ })).toBeVisible();
    await app.keyboard.press('Enter');
    await expect(palette).toBeHidden();
    const panes = app.getByRole('tabpanel').getByRole('button', { name: 'Close pane' });
    await expect(panes).toHaveCount(2);
    await panes.first().click();
    await confirmClose(app);
    await expect.poll(() => panes.count()).toBeLessThan(2);
  });
});

/** The columns of the terminal of each tab, in the order they were opened. */
const columns = (page: Page) =>
  page.evaluate(async () => {
    const workspace = '/src/store/workspace.ts';
    const terminal = '/src/terminal/termSession.ts';
    const { useWorkspace } = (await import(workspace)) as typeof import('../src/store/workspace');
    const { getSession } = (await import(terminal)) as typeof import('../src/terminal/termSession');
    return useWorkspace.getState().tabs.map((t) => getSession(t.activePaneId)?.term.cols ?? 0);
  });

test('changing the renderer fits the columns again, without a window resize; a hidden tab follows when it is shown', async ({ app }) => {
  // A size at which a character is not a whole number of pixels wide: WebGL rounds it, the DOM renderer does not.
  await updateSettings(app, { terminal: { fontFamily: 'monospace', fontSize: 13, letterSpacing: 0 } });
  const use = (renderer: 'webgl' | 'dom') => updateSettings(app, { terminal: { renderer } });
  // Makes the window 400 px narrower, then as wide as before. The limit is between the two widths with either renderer:
  // rounding can cost well over 15 columns (Courier on macOS is 7.8 px wide, 7 with WebGL: 142 columns against 159).
  const resizeWindow = async () => {
    await app.setViewportSize({ width: 1000, height: 900 });
    await expect.poll(async () => (await columns(app))[0]).toBeLessThan(gpu - 40);
    await app.setViewportSize({ width: 1400, height: 900 });
    await expect.poll(async () => (await columns(app))[0]).toBeGreaterThan(gpu - 40);
  };

  await sessionItem(app, 'web-01').dblclick();
  await expect(app.locator('.xterm-screen canvas').first()).toBeAttached();
  await expect.poll(async () => (await columns(app))[0]).toBeGreaterThan(100);
  const gpu = (await columns(app))[0];

  // What fits with the DOM renderer, measured by resizing the window.
  await use('dom');
  await expect(app.locator('.xterm-screen canvas')).toHaveCount(0);
  await resizeWindow();
  const dom = (await columns(app))[0];
  expect(dom, 'the renderers measure this font differently').not.toBe(gpu);

  await use('webgl');
  await expect.poll(() => columns(app)).toEqual([gpu]);
  await use('dom');
  await expect.poll(() => columns(app)).toEqual([dom]);

  await sessionItem(app, 'web-02').dblclick();
  await expect.poll(() => columns(app)).toEqual([dom, dom]);
  await use('webgl');
  await expect.poll(() => columns(app)).toEqual([dom, gpu]);
  await sessionTabs(app).first().click();
  await expect.poll(() => columns(app)).toEqual([gpu, gpu]);
});
