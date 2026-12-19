/**
 * Real-app check of administrator terminals (Windows, a Debug build; steps for ../app.mjs):
 *
 *   SSHTERMAQ_ADMIN_WITHOUT_PROMPT=1 node scripts/app.mjs --steps scripts/checks/admin-terminal.mjs --out ../artifacts/admin.png
 *
 * No script can answer Windows' administrator prompt, so that variable (Debug builds only) starts the helper process
 * without it: everything is as in a real administrator terminal except the rights. It checks that the terminal runs in
 * a second SSHTermaq.exe, takes input and a new size, is marked, and that its helper ends with it - by exit, by closing
 * the tab and when the app is killed. By hand: the prompt itself (docs/notes/release/v1.3.0/v1.3.0-manual-checks.md).
 */
import { execFileSync } from 'node:child_process';
import { checker, sleep } from './lib/realApp.mjs';

export default async function adminTerminalCheck(firstPage, ctx) {
  let page = firstPage;
  const t = checker(() => page, ctx.out);
  if (ctx.platform !== 'win32' || !process.env.SSHTERMAQ_ADMIN_WITHOUT_PROMPT) {
    console.log('SKIP  Windows only, with SSHTERMAQ_ADMIN_WITHOUT_PROMPT=1');
    return;
  }
  const ps = (command) => execFileSync('powershell', ['-NoProfile', '-Command', command], { encoding: 'utf8' }).trim();
  /** The helpers of this build of the app, by process id. */
  const helpers = () =>
    ps(`Get-CimInstance Win32_Process -Filter "Name='SSHTermaq.exe'" | Where-Object { $_.ExecutablePath -eq '${ctx.exe}' -and $_.CommandLine -match '--admin-terminal' } | ForEach-Object ProcessId`)
      .split(/\s+/)
      .filter(Boolean);
  const text = () => page.locator('.xterm-rows:visible').first().innerText();
  const open = async () => {
    await page.getByRole('button', { name: 'New tab options' }).click();
    await page.getByRole('menuitem', { name: 'As administrator' }).hover();
    await page.getByRole('menu').last().getByRole('menuitem', { name: 'Command Prompt' }).click();
    await page.waitForFunction(() => [...document.querySelectorAll('.xterm-rows')].some((r) => r.offsetParent && />\s*$/.test(r.innerText.trim())), null, { timeout: 20_000 });
  };
  const run = async (command) => {
    await page.keyboard.type(command);
    await page.keyboard.press('Enter');
  };
  await ctx.bridge('settings:update', { terminal: { renderer: 'dom' }, behavior: { confirmCloseConnected: false } });

  await open();
  await t.check(helpers().length === 1, 'the terminal runs in one helper process', helpers().join());
  await run('echo admin-%TERM_PROGRAM%');
  await t.waitFor('it takes input and has the environment of a local terminal', async () => /admin-SSHTermaq/.test(await text()), 5000, text);
  await t.check((await page.getByRole('contentinfo').getByRole('img', { name: 'Administrator' }).count()) === 1, 'the status bar marks it');
  await t.check((await page.getByRole('banner').getByRole('img', { name: 'Administrator' }).count()) === 1, 'the tab is marked');
  await page.keyboard.press('Alt+Shift+Equal');
  await page.waitForTimeout(2000);
  await t.check(helpers().length === 2, 'a split has a helper of its own', helpers().join());
  await run('mode con');
  await page.waitForTimeout(1000);
  const cols = Number(/Columns:\s+(\d+)/.exec(await page.locator('.pane-slot--active .xterm-rows').innerText())?.[1]);
  await t.check(cols > 20 && cols < 100, 'the console has the size of its pane', String(cols));
  await t.shot('split');
  await run('exit');
  await t.waitFor('exit ends the helper and closes the pane', async () => helpers().length === 1 && (await page.locator('.pane-slot').count()) === 1, 8000);
  await page.getByRole('banner').getByRole('button', { name: 'Close tab' }).click();
  await t.waitFor('closing the tab ends the helper', () => helpers().length === 0, 8000);

  await open();
  await t.check(helpers().length === 1, 'and again');
  ({ page } = await ctx.restart({
    before: async () => {
      let left = helpers();
      for (let i = 0; i < 20 && left.length; i++) {
        await sleep(300);
        left = helpers();
      }
      await t.check(left.length === 0, 'the app killed: the helper ends by itself', left.join());
    }
  }));
  t.done();
}
