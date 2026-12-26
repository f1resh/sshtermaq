/**
 * Real-app check of what the browser tests can only play: "Lock without input" with the host's own clock, the computer
 * being locked or going to sleep, and `-i credentials:<name>` on a real command line, against the test SSH server of
 * the Debug build (steps for ../app.mjs):
 *
 *   node scripts/app.mjs --steps scripts/checks/credentials-lock.mjs --out ../artifacts/check.png
 *
 * - A short time (0.2 minutes): input keeps Credentials unlocked past it, then they lock by themselves, the page in
 *   Settings says so, and an open connection stays.
 * - Windows: the window gets the messages Windows sends when the computer is locked or goes to sleep (the computer
 *   itself is not locked): Credentials lock; with "Never" they do not. On macOS lock the screen by hand.
 * - `-i "credentials:Work laptop"`, whatever the case, asks to unlock and signs in with that key; it wins over the
 *   login of a -load session, whose user name stays; an unknown name says so and connects without a key.
 * - `-l user` with a -load session that uses a login: that user signs in, with the login's key.
 *
 * About a minute. Nothing outside temporary folders is touched.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { appLog, checker, realUi, sleep, startSshServer } from './lib/realApp.mjs';

const MASTER = 'master-pass-1';

/** Posts a window message to the app's window: the process whose command line has this run's data folder. */
function postToWindow(dataDir, message, wParam) {
  const script = `
    $p = Get-CimInstance Win32_Process -Filter "Name='SSHTermaq.exe'" | Where-Object { $_.CommandLine -like '*${basename(dataDir)}*' } | Select-Object -First 1
    $h = (Get-Process -Id $p.ProcessId).MainWindowHandle
    if ($h -eq 0) { throw 'no window' }
    $t = Add-Type -PassThru -Name Native -Namespace Check -MemberDefinition '[DllImport("user32.dll")] public static extern bool PostMessageW(IntPtr h, uint m, IntPtr w, IntPtr l);'
    if (-not $t::PostMessageW($h, ${message}, [IntPtr]${wParam}, [IntPtr]0)) { throw 'PostMessage failed' }`;
  execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { stdio: ['ignore', 'ignore', 'inherit'] });
}

export default async function credentialsLockCheck(firstPage, ctx) {
  let page = firstPage;
  let bridge = ctx.bridge;
  const t = checker(() => page, ctx.out);
  const ui = realUi(() => page);
  const work = mkdtempSync(join(tmpdir(), 'sshtermaq-check-'));
  let server;
  const status = () => bridge('vault:status');
  const lockAfter = (minutes) => bridge('settings:update', { behavior: { lockCredentialsMinutes: minutes } });
  const restart = async (args) => {
    ({ page, bridge } = await ctx.restart({ args }));
    await bridge('settings:get');
  };
  const describe = (r) => `state ${r.state}${r.prompt ? ` (${r.prompt.title})` : ''}${r.banner ? `: ${r.banner}` : ''}\n${(r.text ?? '').slice(-500)}`;

  try {
    await bridge('settings:update', { terminal: { renderer: 'dom' }, behavior: { confirmCloseConnected: false, reconnect: 'off', restoreTabs: false } });
    const key = await bridge('keys:generate', { type: 'ed25519', comment: 'check', passphrase: '' });
    const authorized = join(work, 'authorized_keys');
    writeFileSync(authorized, key.publicKeyOpenSsh.trim() + '\n');
    server = await startSshServer({ authorizedKeys: authorized });
    const stored = await bridge('vault:addKeyText', 'work laptop', key.privateKeyOpenSsh);
    const login = await bridge('vault:addLogin', { name: 'check login', username: 'test', password: 'stored', keyId: '', useAgent: false }, 'not the password');
    const session = (name, auth, username = 'test') =>
      bridge('sessions:save', {
        id: name.replace(/ /g, '-'), name, folder: '', protocol: 'ssh', host: '127.0.0.1', port: server.port, username, openAs: 'terminal',
        ssh: { auth: { tryAgent: false, keyboardInteractive: false, password: false, keyId: '', loginId: '', ...auth } }
      });
    await session('chk key', { keyId: stored.id });
    await session('chk login', { loginId: login.id }, 'nobody');
    const wrongUser = await bridge('vault:addLogin', { name: 'check key login', username: 'nobody', password: 'none', keyId: stored.id, useAgent: false }, null);
    await session('chk key login', { loginId: wrongUser.id });
    await bridge('vault:setMaster', MASTER);
    await sleep(800);  // the sidebar reloads the sessions

    await t.step('without input for the chosen time', async () => {
      await ui.openSession('chk key');
      const r = await ui.settle();
      await t.check(r.state === 'shell', 'a session is connected with the stored key', describe(r));
      await lockAfter(0.2);  // 12 s
      const start = Date.now();
      while (Date.now() - start < 16000) {
        await page.keyboard.press('Shift');
        await sleep(1000);
      }
      await t.check((await status()) === 'unlocked', 'input keeps them unlocked past the time');
      const quiet = Date.now();
      await t.waitFor('without input they lock by themselves', async () => (await status()) === 'locked', 20000);
      const seconds = (Date.now() - quiet) / 1000;
      await t.check(seconds > 4 && seconds < 16, `after about the chosen time (${seconds.toFixed(1)} s after the last key, which may not have been reported)`);
      await t.check(appLog(ctx.dataDir).includes('credentials: no input for the time chosen in Settings'), 'the app log says why');
      await t.check((await ui.banner()) === null, 'the open connection stays');
    });

    if (ctx.platform === 'win32') {
      await t.step('the computer is locked or goes to sleep', async () => {
        await t.check(!appLog(ctx.dataDir).includes('Cannot hear when the computer is locked'), 'the window listens for the lock of the computer');
        const WM_WTSSESSION_CHANGE = 0x2b1, WTS_SESSION_LOCK = 7, WTS_SESSION_UNLOCK = 8, WM_POWERBROADCAST = 0x218, PBT_APMSUSPEND = 4;
        await lockAfter(60);
        await bridge('vault:unlock', MASTER);
        postToWindow(ctx.dataDir, WM_WTSSESSION_CHANGE, WTS_SESSION_UNLOCK);
        await sleep(300);
        await t.check((await status()) === 'unlocked', 'unlocking the computer changes nothing');
        postToWindow(ctx.dataDir, WM_WTSSESSION_CHANGE, WTS_SESSION_LOCK);
        await t.waitFor('locking the computer locks Credentials', async () => (await status()) === 'locked', 5000);
        await bridge('vault:unlock', MASTER);
        postToWindow(ctx.dataDir, WM_POWERBROADCAST, PBT_APMSUSPEND);
        await t.waitFor('going to sleep locks them too', async () => (await status()) === 'locked', 5000);
        await bridge('vault:unlock', MASTER);
        await lockAfter(0);
        postToWindow(ctx.dataDir, WM_WTSSESSION_CHANGE, WTS_SESSION_LOCK);
        await sleep(700);
        await t.check((await status()) === 'unlocked', 'with "Never" they stay unlocked');
      });
    }

    const target = `test@127.0.0.1:${server.port}`;
    await t.step('-i credentials:<name>', async () => {
      const mark = await server.mark();
      await restart(['-noagent', '-i', 'credentials:Work Laptop', target]);
      let r = await ui.settle();
      await t.check(r.state === 'prompt' && r.prompt.title === 'Unlock Credentials', 'the key of that name needs the master password', describe(r));
      await ui.answerPrompt([MASTER]);
      r = await ui.settle();
      await t.check(r.state === 'shell', 'and signs in', describe(r));
      const events = (await server.eventsSince(mark)).join(' ');
      await t.check(events.includes('auth:publickey:ok') && !/auth:(password|kbdint)/.test(events), 'the server saw a key sign-in, no password', events);
    });

    await t.step('-i with a -load session that uses a login', async () => {
      const mark = await server.mark();
      await restart(['-load', 'chk login', '-i', 'credentials:work laptop']);
      let r = await ui.settle();
      if (r.state === 'prompt' && r.prompt.title === 'Unlock Credentials') {
        await ui.answerPrompt([MASTER]);
        r = await ui.settle();
      }
      await t.check(r.state === 'shell', "signs in with the key as the login's user", describe(r));
      const events = (await server.eventsSince(mark)).join(' ');
      await t.check(events.includes('auth:publickey:ok') && !/auth:(password|kbdint)/.test(events), "the login's stored password is not tried", events);
    });

    await t.step('-l with a -load session that uses a login', async () => {
      const mark = await server.mark();
      await restart(['-load', 'chk key login', '-l', 'test']);
      let r = await ui.settle();
      if (r.state === 'prompt' && r.prompt.title === 'Unlock Credentials') {
        await ui.answerPrompt([MASTER]);
        r = await ui.settle();
      }
      const events = (await server.eventsSince(mark)).join(' ');
      await t.check(r.state === 'shell' && events.includes('auth:publickey:ok'), "that user signs in with the login's key (the login's own user is unknown to the server)", `${describe(r)}\n${events}`);
    });

    await t.step('-i with a name that is not there', async () => {
      await restart(['-noagent', '-i', 'credentials:home', target]);
      await t.waitFor('the window says there is no such key', async () => (await ui.toasts()).includes('There is no key named "home" in Credentials'), 10000);
      const r = await ui.settle();
      await t.check(r.state === 'prompt' && r.prompt.title !== 'Unlock Credentials', 'and the connection goes on: it asks for the password', describe(r));
      await t.check(appLog(ctx.dataDir).includes('There is no key named "home" in Credentials'), 'the app log has it too');
      await ui.cancelPrompt();
    });
  } finally {
    await server?.stop();
    rmSync(work, { recursive: true, force: true });
  }
  t.done();
}
