/**
 * Real-app check of snippet shortcuts and the app log's path, the same on Windows and macOS (steps for ../app.mjs):
 *
 *   node scripts/app.mjs --steps scripts/checks/snippet-shortcut.mjs
 *
 * Saves a snippet with the first suggested shortcut (Alt+Shift+1, macOS ⌥⌘1), runs it in a local terminal with the
 * keys, restarts the app and runs it again, exports and imports it, and checks that app:info names the log that the
 * app writes. Prints "PASS" / "FAIL" lines and throws on the first failure. Nothing opens outside the app.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export default async function snippetShortcutCheck(firstPage, { bridge: firstBridge, platform, out, dataDir, restart }) {
  const mac = platform === 'darwin';
  const keys = mac ? 'Alt+Meta+1' : 'Alt+Shift+1';
  let page = firstPage;
  let bridge = firstBridge;
  const screen = () => page.evaluate(() => [...document.querySelectorAll('.xterm-rows')].map((r) => r.innerText).join('\n----\n'));
  const pass = (what) => console.log(`PASS  ${what}`);
  async function waitFor(what, test, ms = 20000) {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      if (await test()) return pass(what);
      await sleep(200);
    }
    await page.screenshot({ path: out.replace(/\.png$/, '-failed.png') });
    console.log(`FAIL  ${what}\n--- screen ---\n${await screen()}`);
    throw new Error(what);
  }
  const check = (what, ok) => waitFor(what, async () => ok, 1);

  /** Opens a local terminal, waits for its prompt, presses the snippet's keys and waits for what it prints. */
  async function runWithKeys(when) {
    await page.keyboard.press(mac ? 'Meta+Shift+T' : 'Control+Shift+Backquote');
    await waitFor(`${when}: a local terminal is ready`, async () => /[>$%#]\s*$/.test((await screen()).trimEnd()));
    await page.keyboard.press(keys);
    // The command's echo has "snip" and "pet" apart; only its output has them together.
    await waitFor(`${when}: ${keys} runs the snippet`, async () => (await screen()).includes('snippet-ran'));
  }

  await bridge('settings:update', { terminal: { renderer: 'dom' }, behavior: { restoreTabs: false } });
  const command = mac ? 'echo snip""pet-ran' : '"snip" + "pet-ran"';
  if (!mac) {
    const shell = (await bridge('shells:list')).find((s) => /powershell|pwsh/i.test(s.command));
    await bridge('settings:update', { terminal: { defaultShell: shell.id } });
  }
  const saved = await bridge('snippets:save', { name: 'Check', text: command, shortcut: keys, syntax: 'auto' });
  await check('the shortcut is stored', saved.shortcut === keys);
  await page.evaluate(() => new Promise((r) => setTimeout(r, 500)));
  await runWithKeys('first start');

  ({ page, bridge } = await restart({}));
  await page.waitForSelector('.app__main');
  await runWithKeys('after a restart');

  const file = join(dataDir, 'exported.json');
  await bridge('snippets:exportFile', [], file);
  const exported = JSON.parse(readFileSync(file, 'utf8'));
  await check('the export has the shortcut', exported.snippets[0].shortcut === keys);
  exported.snippets[0].name = 'Imported';
  writeFileSync(file, JSON.stringify(exported));
  const r = await bridge('snippets:importFile', file);
  await check('an import hands the shortcut to the UI', r.added === 1 && r.shortcuts.length === 1 && r.shortcuts[0].shortcut === keys);
  const { snippets } = await bridge('snippets:list');
  await check('and stores the snippet without it', snippets.find((s) => s.id === r.shortcuts[0].id)?.shortcut === '');

  const { logFile } = await bridge('app:info');
  await check(`app:info names the app log (${logFile})`, existsSync(logFile) && readFileSync(logFile, 'utf8').includes('SSHTermaq'));
  await page.screenshot({ path: out });
}
