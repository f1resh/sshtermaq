/**
 * Real-app check of snippet shortcuts, variables and the app log's path, the same on Windows and macOS (steps for ../app.mjs):
 *
 *   node scripts/app.mjs --steps scripts/checks/snippet-shortcut.mjs
 *
 * Saves a snippet with a variable and the first suggested shortcut (Alt+Shift+1, macOS ⌥⌘1), runs it in a local terminal with the
 * keys, opens its text with the arrow and copies a part of it, changes its variables in the editor (with real keys and
 * clicks: on macOS this is the only check of these in WebKit), restarts the app and runs it again, exports and imports it, and checks that app:info names the log that the
 * app writes. Prints "PASS" / "FAIL" lines and throws on the first failure. Nothing opens outside the app.
 * The clipboard is used; its text is put back as it was.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { realUi } from './lib/realApp.mjs';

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
  async function runWithKeys(when, printed) {
    await page.keyboard.press(mac ? 'Meta+Shift+T' : 'Control+Shift+Backquote');
    await waitFor(`${when}: a local terminal is ready`, async () => /[>$%#]\s*$/.test((await screen()).trimEnd()));
    await page.keyboard.press(keys);
    // The command's echo has "snip" and "pet" apart; only its output has them together.
    await waitFor(`${when}: ${keys} runs the snippet`, async () => (await screen()).includes(printed));
  }

  /** The arrow opens the whole text; a click in it and copying a part of it run nothing. */
  async function openedText() {
    await page.click('[role="tablist"][aria-label="Sidebar list"] [role="tab"]:nth-of-type(2)');
    await page.click('.tree-row--snippet .snippets__arrow');
    await page.waitForSelector('.snippets__code');
    const shown = await page.evaluate(() => ({
      text: document.querySelector('.snippets__code').textContent,
      variables: document.querySelector('.snippets__vars')?.textContent ?? '',
      colors: document.querySelectorAll('.snippets__code .syn').length
    }));
    await check(`the arrow shows the text in colour (${shown.text})`, shown.text === command && shown.colors > 0);
    await check(`and the variable (${shown.variables})`, shown.variables === 'REST = pet-ran');
    const before = await screen();
    await page.click('.snippets__code');
    await page.evaluate(() => {
      const text = document.querySelector('.snippets__code');
      const walker = document.createTreeWalker(text, NodeFilter.SHOW_TEXT);
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        const at = n.data.indexOf('snip');
        if (at >= 0) return window.getSelection().setBaseAndExtent(n, at, n, at + 4);
      }
    });
    await page.keyboard.press(mac ? 'Meta+C' : 'Control+C');
    await waitFor(`${mac ? '⌘C' : 'Ctrl+C'} copies what is selected in it`, async () => (await bridge('app:readClipboard')) === 'snip', 5000);
    await sleep(500);
    await check('and nothing ran', (await screen()) === before);
  }

  /** "Add variable" with a selection, its name and a new value typed with real keys; saved. */
  async function variablesEditor() {
    const focused = () => page.evaluate(() => ({ label: document.activeElement?.getAttribute('aria-label') ?? '', value: document.activeElement?.value ?? '' }));
    const commandText = () => page.evaluate(() => document.querySelector('.code-area textarea').value);
    await page.evaluate(() => document.querySelector('[role="tree"][aria-label="Snippets"]').focus());
    await page.keyboard.press('F2');
    await page.waitForSelector('.snippet-vars__row');
    await page.click('.code-area textarea');
    await page.evaluate(() => {
      const t = document.querySelector('.code-area textarea');
      const at = t.value.indexOf('snip');
      t.setSelectionRange(at, at + 4);
    });
    await page.click('.snippet-vars__head button');
    await waitFor('"Add variable": the new name has the focus', async () => (await focused()).label === 'Variable name', 5000);
    await page.keyboard.type('HEAD');
    await page.keyboard.press('Enter');
    await waitFor('Enter goes on to its value, the text selected before', async () => {
      const f = await focused();
      return f.label === 'Value of HEAD' && f.value === 'snip';
    }, 5000);
    await check('the command has its name instead', (await commandText()) === command.replace('snip', '{{HEAD}}'));
    await page.click('[data-variable="REST"] .snippet-vars__value');
    await page.keyboard.press(mac ? 'Meta+A' : 'Control+A');
    await page.keyboard.type('pet-two');
    // macOS: the keys arrive after the call returns; Save must not overtake them.
    await waitFor('the new value is typed over the old one', async () => (await focused()).value === 'pet-two', 5000);
    await page.screenshot({ path: out.replace(/\.png$/, '-editor.png') });
    await page.click('.modal__footer .btn--primary');
    await waitFor('the changed variables are saved', async () => {
      const { snippets } = await bridge('snippets:list');
      const values = Object.fromEntries((snippets[0].variables ?? []).map((v) => [v.name, v.value]));
      return values.HEAD === 'snip' && values.REST === 'pet-two';
    }, 5000);
  }

  await bridge('settings:update', { terminal: { renderer: 'dom' }, behavior: { restoreTabs: false } });
  const command = mac ? 'echo snip""{{REST}}' : '"snip" + "{{REST}}"';
  const variables = [{ name: 'REST', value: 'pet-ran', ask: false }];
  if (!mac) {
    const shell = (await bridge('shells:list')).find((s) => /powershell|pwsh/i.test(s.command));
    await bridge('settings:update', { terminal: { defaultShell: shell.id } });
  }
  const saved = await bridge('snippets:save', { name: 'Check', text: command, shortcut: keys, syntax: 'auto', variables });
  await check('the variable is stored', JSON.stringify(saved.variables?.map((v) => [v.name, v.value, v.ask])) === '[["REST","pet-ran",false]]');
  await check('the shortcut is stored', saved.shortcut === keys);
  await page.evaluate(() => new Promise((r) => setTimeout(r, 500)));
  await runWithKeys('first start', 'snippet-ran');
  const clipboard = await bridge('app:readClipboard').catch(() => '');
  try {
    await openedText();
    await variablesEditor();
  } finally {
    await realUi(() => page).send('app:writeClipboard', clipboard);
  }

  ({ page, bridge } = await restart({}));
  await page.waitForSelector('.app__main');
  await runWithKeys('after a restart, with the changed value', 'snippet-two');

  const file = join(dataDir, 'exported.json');
  await bridge('snippets:exportFile', [], file);
  const exported = JSON.parse(readFileSync(file, 'utf8'));
  await check('the export has the shortcut', exported.snippets[0].shortcut === keys);
  exported.snippets[0].name = 'Imported';
  writeFileSync(file, JSON.stringify(exported));
  const r = await bridge('snippets:importFile', file);
  await check('an import hands the shortcut to the UI', r.added === 1 && r.shortcuts.length === 1 && r.shortcuts[0].shortcut === keys);
  const { snippets } = await bridge('snippets:list');
  const imported = snippets.find((s) => s.id === r.shortcuts[0].id);
  await check('and stores the snippet without it', imported?.shortcut === '');
  await check('with its variable', imported?.variables?.find((v) => v.name === 'REST')?.value === 'pet-two');

  const { logFile } = await bridge('app:info');
  await check(`app:info names the app log (${logFile})`, existsSync(logFile) && readFileSync(logFile, 'utf8').includes('SSHTermaq'));
  await page.screenshot({ path: out });
}
