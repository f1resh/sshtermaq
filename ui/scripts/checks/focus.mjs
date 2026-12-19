/**
 * Real-app check: switching to the app puts the keyboard into the active terminal (Windows; steps for ../app.mjs):
 *
 *   node scripts/app.mjs --steps scripts/checks/focus.mjs --out ../artifacts/focus.png
 *
 * lib/window.ps1 opens a small window of its own, switches to it and back, and types with real key strokes (only while
 * the app is in front): leave the PC alone while it runs (about half a minute). The keyboard starts in the terminal, on
 * a tab, in the sidebar's list and on nothing, and the app is left for another window or minimized; a text field being
 * typed in keeps it.
 */
import { execFileSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checker } from './lib/realApp.mjs';

const script = join(dirname(fileURLToPath(import.meta.url)), 'lib/window.ps1');

export default async function focusCheck(page, ctx) {
  if (ctx.platform !== 'win32') {
    console.log('SKIP  Windows only');
    return;
  }
  const t = checker(() => page, ctx.out);
  const win = (...steps) => {
    const text = execFileSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script, '-Exe', ctx.exe, '-Do', steps.join(',')], { encoding: 'utf8' });
    return text.trim().split(/\r?\n/).map((l) => JSON.parse(l)).at(-1);
  };
  await ctx.bridge('settings:update', { terminal: { renderer: 'dom' }, behavior: { confirmCloseConnected: false } });
  await page.keyboard.press('Control+Shift+Backquote');
  const rows = page.locator('.xterm-rows');
  await page.waitForFunction(() => /[>$] *$/.test(document.querySelector('.xterm-rows')?.innerText.trim() ?? ''), null, { timeout: 20_000 });
  const focused = () => page.evaluate(() => `${document.activeElement?.tagName}.${document.activeElement?.className}`);

  // Playwright makes every page believe it has the focus; here that is what is checked.
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: false });
  win('place', 'away');
  const cases = [
    ['the terminal', () => page.locator('.xterm-screen').click()],
    ['a tab', () => page.locator('.titlebar [role="tab"]').first().focus()],
    ['the sidebar', () => page.locator('[role="tree"]').first().focus()],
    ['nothing', () => page.evaluate(() => document.activeElement?.blur())],
    ['a tab again', () => page.locator('.titlebar [role="tab"]').first().focus()]
  ];
  for (const [i, [name, prepare]] of cases.entries()) {
    await prepare();
    const before = await focused();
    const r = win(i % 2 ? 'minimize' : 'away', 'restore', `type:st${i}ok`);
    await page.waitForTimeout(500);
    const text = await rows.innerText();
    await t.check(r.typed && text.includes(`st${i}ok`), `back from another window, the keyboard was in ${name}: typing reaches the terminal`, `${before} -> ${await focused()}; ${JSON.stringify(r)}; terminal: ${JSON.stringify(text.slice(-200))}`);
  }

  const search = page.getByPlaceholder(/Search/).first();
  await search.focus();
  win('away', 'type:stfield');
  await page.waitForTimeout(500);
  await t.check((await search.inputValue()) === 'stfield', 'a text field keeps the keyboard', await focused());
  // Coming back with a click on the sidebar's list: the keyboard goes where the user clicked, not to the terminal.
  await page.locator('.xterm-screen').click();
  const list = await page.locator('[role="tree"]').first().boundingBox();
  const scale = await page.evaluate(() => devicePixelRatio);
  win(`away:${Math.round((list.x + list.width / 2) * scale)};${Math.round((list.y + list.height - 20) * scale)}`);
  await page.waitForTimeout(500);
  const clicked = await focused();
  await t.check(/sidebar/.test(clicked), 'a click on the sidebar that brings the app to the front keeps the keyboard there', clicked);
  t.done();
}
