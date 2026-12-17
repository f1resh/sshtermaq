/**
 * Real-app check of SSH sign-in, Credentials and the review fixes, against the test SSH server of the Debug build
 * (st_testserver), the same on Windows and macOS (steps for ../app.mjs):
 *
 *   node scripts/app.mjs --steps scripts/checks/ssh-credentials.mjs --out ../artifacts/check.png
 *
 * The 1.2.0 manual cases it covers (docs/notes/release/v1.2.0/v1.2.0-manual-tests.xlsx):
 * - Credentials: a stored key, a passphrase-protected key (wrong passphrase, not ticked, Remember, Forget), a session's
 *   own key file, a linked key file that goes missing and comes back, logins with a stored password / "ask every
 *   time" / a key only / a protected key, a jump host with a login, a key and a login deleted while sessions use them
 *   (C-01..C-04, C-07..C-10, C-12, C-14..C-17, C-19, C-20);
 * - the master password: locked at connect (a wrong one asks again), locked after a restart, a file manager tab while
 *   locked, change, remove, Reset (C-21..C-24, C-26..C-28);
 * - export with and without the stored passwords, import into a master-password-protected Credentials, a second
 *   import and a name taken by another key, a wrong file password (C-30..C-35);
 * - an old server that only speaks ssh-rsa: off fails with the hint and the Algorithm settings button; on connects with
 *   a password and with an RSA key; on, against a current server, still connects (R-01..R-03);
 * - a changed host key: the saved password is held back and asked (V-03); a SOCKS tunnel (V-04); links ask first, and a
 *   host with shell characters is refused (V-05, V-06);
 * - transfers through the real backend: a folder download with its count and times, a cancelled and a failed one, the
 *   app log lines, and a download that resumes after the server went away (T-01..T-03, V-08);
 * - Windows: a crashed renderer reloads the window, which gets its tab back (V-01).
 *
 * The data goes in through the bridge (keys, logins, sessions, the master password); the sign-ins go through the real
 * UI: the session is opened from the sidebar, and the host key question, the password, passphrase and unlock cards
 * are answered in the page. What the server saw (which sign-in method, which tunnel) comes from the server itself.
 * Prints PASS / FAIL lines, goes on after a failure and exits non-zero at the end when one failed. Screenshots of
 * failures go next to --out. About 2-3 minutes; nothing outside temporary folders is touched.
 */
import { closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync, writeSync } from 'node:fs';
import net from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { appLog, backend, checker, freePort, installRecorder, realUi, sleep, startSshServer } from './lib/realApp.mjs';

const WRONG_SHA1 = 'This server only supports the old SHA-1 RSA signatures (ssh-rsa).';
/** A password sign-in: libssh answers the server's keyboard-interactive "Password:" question with it, or sends it. */
const PASSWORD_OK = /auth:(password|kbdint):ok/;
const PASSWORD_TRIED = /auth:(password|kbdint):/;

export default async function sshCredentialsCheck(firstPage, ctx) {
  let page = firstPage;
  let bridge = ctx.bridge;
  const t = checker(() => page, ctx.out);
  const ui = realUi(() => page);
  const work = mkdtempSync(join(tmpdir(), 'sshtermaq-check-'));
  const servers = new Set();
  const track = (s) => (servers.add(s), s);
  const restart = async (opts) => {
    ({ page, bridge } = await ctx.restart(opts));
    await bridge('settings:get');
  };

  try {
    /* ---------------------------------------------------------------- setup */
    await bridge('settings:update', {
      terminal: { renderer: 'dom' },
      behavior: { confirmCloseConnected: false, reconnect: 'off', restoreTabs: false }
    });
    const gen = (type, comment, passphrase = '', bits) => bridge('keys:generate', { type, comment, passphrase, ...(bits ? { bits } : {}) });
    const kA = await gen('ed25519', 'check-a');
    const kB = await gen('ed25519', 'check-b', 'phrase-b-1234');
    const kC = await gen('ed25519', 'check-c');
    const kR = await gen('rsa', 'check-r', '', 2048);
    const keyC = join(work, 'key-c');
    writeFileSync(keyC, kC.privateKeyOpenSsh, { mode: 0o600 });
    const keyBFile = join(work, 'key-b');  // the passphrase-protected key, as a session's own key file
    writeFileSync(keyBFile, kB.privateKeyOpenSsh, { mode: 0o600 });
    const authorized = join(work, 'authorized_keys');
    writeFileSync(authorized, [kA, kB, kC, kR].map((k) => k.publicKeyOpenSsh.trim()).join('\n') + '\n');

    // The SFTP root: a folder of three files, and a big file for the cancelled and the resumed download.
    const root = join(work, 'root');
    mkdirSync(join(root, 'folder'), { recursive: true });
    for (const [name, size] of [['a.txt', 1000], ['b.bin', 300_000], ['c.log', 70_000]])
      writeFileSync(join(root, 'folder', name), Buffer.alloc(size, name.charCodeAt(0)));
    const bigSize = 384 << 20;
    {
      const chunk = Buffer.alloc(1 << 20);
      for (let i = 0; i < chunk.length; i++) chunk[i] = (i * 7 + 13) & 0xff;
      const fd = openSync(join(root, 'big.bin'), 'w');
      for (let i = 0; i < bigSize >> 20; i++) writeSync(fd, chunk);
      closeSync(fd);
    }

    const hostKeyMain = join(work, 'host-key-main');
    let main = track(await startSshServer({ authorizedKeys: authorized, sftpRoot: root, hostKeyFile: hostKeyMain }));
    const target = track(await startSshServer({ authorizedKeys: authorized }));
    const old = track(await startSshServer({ authorizedKeys: authorized, onlySha1Rsa: true }));
    console.log(`servers: main ${main.port}, jump target ${target.port}, ssh-rsa only ${old.port}`);

    const vA = await bridge('vault:addKeyText', 'check key A', kA.privateKeyOpenSsh);
    const vB = await bridge('vault:addKeyText', 'check key B', kB.privateKeyOpenSsh);
    const vC = await bridge('vault:addKeyFile', 'check key C', keyC);
    const vR = await bridge('vault:addKeyText', 'check key R', kR.privateKeyOpenSsh);
    const vDel = await bridge('vault:addKeyText', 'check key deleted', kA.privateKeyOpenSsh);
    const login = (name, password, extra = {}) =>
      bridge('vault:addLogin', { name, username: 'test', password, keyId: '', useAgent: false, ...extra }, password === 'stored' ? 'secret' : null);
    const lPw = await login('check pw', 'stored');
    const lAsk = await login('check ask', 'ask');
    const lKey = await login('check key login', 'none', { keyId: vA.id });
    const lKeyB = await login('check key login B', 'none', { keyId: vB.id });
    const lDel = await login('check deleted login', 'stored');

    let n = 0;
    const ids = {};
    async function session(name, port, { auth = {}, ssh = {}, proxy, username = 'test', ownPassword = false, openAs = 'terminal' } = {}) {
      const s = {
        id: `check-${++n}`,
        name,
        folder: '',
        protocol: 'ssh',
        host: '127.0.0.1',
        port,
        username,
        openAs,
        ssh: { ...ssh, auth: { tryAgent: false, keyboardInteractive: false, password: true, keyId: '', loginId: '', ...auth } },
        ...(proxy ? { proxy } : {})
      };
      await bridge('sessions:save', s);
      if (ownPassword) await bridge('credentials:setPassword', s.id, 'secret');
      ids[name] = s.id;
      return s.id;
    }
    const keyOnly = (keyId) => ({ auth: { keyId, password: false } });
    await session('chk stored key', main.port, keyOnly(vA.id));
    await session('chk phrase key', main.port, keyOnly(vB.id));
    await session('chk linked key', main.port, keyOnly(vC.id));
    await session('chk login pw', main.port, { username: 'nobody', auth: { loginId: lPw.id } });
    await session('chk login ask', main.port, { auth: { loginId: lAsk.id } });
    await session('chk login key', main.port, { auth: { loginId: lKey.id, password: false } });
    await session('chk login key B', main.port, { auth: { loginId: lKeyB.id, password: false } });
    await session('chk own key file', main.port, { auth: { privateKeyPath: keyBFile, password: false } });
    await session('chk files locked', main.port, { auth: { loginId: lPw.id }, openAs: 'files' });
    const jumpId = await session('chk jump', main.port, { auth: { loginId: lPw.id } });
    // The target is 127.0.0.1: a jump host carries local addresses too (localhost behind it is its own).
    await session('chk via jump', target.port, { ...keyOnly(vA.id), proxy: { type: 'ssh', jumpSessionId: jumpId } });
    await session('chk del key', main.port, keyOnly(vDel.id));
    await session('chk del login', main.port, { auth: { loginId: lDel.id } });
    await session('chk old off', old.port, { ownPassword: true });
    await session('chk old on', old.port, { ssh: { allowSha1Rsa: true }, ownPassword: true });
    await session('chk old key', old.port, { ssh: { allowSha1Rsa: true }, ...keyOnly(vR.id) });
    await session('chk modern sha1', main.port, { ssh: { allowSha1Rsa: true }, ...keyOnly(vA.id) });
    await sleep(800);  // the sidebar reloads the sessions

    /** Opens a saved session from the sidebar and waits until it settles (an unknown host key is saved). */
    async function open(name, opts) {
      await ui.closeTabs();
      await ui.openSession(name);
      return ui.settle(opts);
    }
    const describe = (r) => `state ${r.state}${r.prompt ? ` (${r.prompt.title})` : ''}${r.banner ? `: ${r.banner}` : ''}${r.dialog ? `: ${r.dialog.title}` : ''}\n${(r.text ?? '').slice(-600)}`;
    async function shell(r, what) {
      return t.check(r.state === 'shell', what, describe(r));
    }
    async function eventsOf(server, mark) {
      return (await server.eventsSince(mark)).join(' ');
    }

    /* ---------------------------------------------------------------- Credentials: keys */
    await t.step('C-01 a stored key', async () => {
      const mark = await main.mark();
      const r = await open('chk stored key');
      await shell(r, 'C-01: signed in with the stored key, no prompt');
      await t.check(r.hostKeys === 1, `C-01: the unknown host key was asked once and saved (${r.hostKeys})`);
      const ev = await eventsOf(main, mark);
      await t.check(ev.includes('auth:publickey:ok') && !PASSWORD_TRIED.test(ev), 'C-01: the server saw a key sign-in, no password', ev);
    });

    await t.step('C-03 / C-15 / C-17 a passphrase-protected key', async () => {
      let r = await open('chk phrase key');
      await t.check(r.state === 'prompt' && r.prompt.remember === 'Remember for this key', 'C-03: the passphrase is asked, with "Remember for this key"', describe(r));
      await ui.answerPrompt(['not-the-phrase']);
      await sleep(500);
      r = await ui.settle();
      await t.check(r.state === 'prompt', 'C-03: a wrong passphrase asks again', describe(r));
      await ui.answerPrompt(['phrase-b-1234']);
      await shell(await ui.settle(), 'C-03: the right passphrase signs in');
      let key = (await bridge('vault:list')).find((k) => k.id === vB.id);
      await t.check(key && !key.passphraseRemembered, 'C-16: "Remember" not ticked: nothing is remembered');
      r = await open('chk phrase key');
      await t.check(r.state === 'prompt', 'C-16: the next connection asks again', describe(r));
      await ui.answerPrompt(['phrase-b-1234'], true);
      await shell(await ui.settle(), 'C-15: ticked, the passphrase signs in');
      key = (await bridge('vault:list')).find((k) => k.id === vB.id);
      await t.check(key?.passphraseRemembered === true, 'C-15: Credentials say the passphrase is remembered');
      await shell(await open('chk phrase key'), 'C-15: the next connection uses it without asking');
      await bridge('vault:forgetPassphrase', vB.id);
      r = await open('chk phrase key');
      await t.check(r.state === 'prompt', 'C-17: after "Forget passphrase" it is asked again', describe(r));
      await ui.cancelPrompt();
    });

    await t.step("C-19 / C-20 a session's own key file; a login with a protected key", async () => {
      let r = await open('chk own key file');
      await t.check(r.state === 'prompt' && r.prompt.remember === null, "C-19: a session's own key file asks its passphrase without offering to remember it", describe(r));
      await ui.answerPrompt(['phrase-b-1234']);
      await shell(await ui.settle(), 'C-19: and signs in');
      const mark = await main.mark();
      r = await open('chk login key B');
      await t.check(r.state === 'prompt' && r.prompt.remember === 'Remember for this key', 'C-20: a login\'s protected key asks, with "Remember for this key"', describe(r));
      await ui.answerPrompt(['phrase-b-1234']);
      await shell(await ui.settle(), "C-20: and signs in with the login's key");
      await t.check((await eventsOf(main, mark)).includes('auth:publickey:ok'), 'C-20: a key sign-in');
    });

    await t.step('C-02 a linked key file goes missing and comes back', async () => {
      await shell(await open('chk linked key'), 'C-02: the linked key file signs in');
      renameSync(keyC, keyC + '.away');
      const key = (await bridge('vault:list')).find((k) => k.id === vC.id);
      await t.check(key?.missing === true, 'C-02: Credentials mark the moved file as missing');
      const r = await open('chk linked key');
      await t.check(r.state === 'ended' && r.text.includes('Unable to use key "check key C" from Credentials'), 'C-02: the connection says the key cannot be used', describe(r));
      renameSync(keyC + '.away', keyC);
      await shell(await open('chk linked key'), 'C-02: back in place, it signs in again');
    });

    /* ---------------------------------------------------------------- Credentials: logins */
    await t.step('C-08 a login with a stored password', async () => {
      const mark = await main.mark();
      await shell(await open('chk login pw'), 'C-08: signed in without a prompt (the login replaces the session\'s user "nobody")');
      const ev = await eventsOf(main, mark);
      await t.check(PASSWORD_OK.test(ev), 'C-08: the server saw the stored password', ev);
    });

    await t.step('C-09 an "ask every time" login', async () => {
      const r = await open('chk login ask');
      await t.check(r.state === 'prompt' && r.prompt.remember === null, 'C-09: the password is asked, with no offer to save it', describe(r));
      await ui.answerPrompt(['secret']);
      await shell(await ui.settle(), 'C-09: the typed password signs in');
    });

    await t.step('C-10 a login with a key only', async () => {
      const mark = await main.mark();
      await shell(await open('chk login key'), 'C-10: signed in with the login\'s key');
      const ev = await eventsOf(main, mark);
      await t.check(ev.includes('auth:publickey:ok') && !PASSWORD_TRIED.test(ev), 'C-10: a key sign-in, no password tried', ev);
    });

    await t.step('C-07 / C-14 a jump host with a login, the target with a key', async () => {
      const markMain = await main.mark();
      const markTarget = await target.mark();
      const r = await open('chk via jump');
      await shell(r, 'C-07: the target behind the jump host signs in');
      await t.check(r.hostKeys === 1, `C-07: the target's own host key was asked once (${r.hostKeys})`);
      const evMain = await eventsOf(main, markMain);
      const evTarget = await eventsOf(target, markTarget);
      await t.check(PASSWORD_OK.test(evMain) && evMain.includes(`direct-tcpip:127.0.0.1:${target.port}`), 'C-14: the jump host signed in with the login and opened the tunnel', evMain);
      await t.check(evTarget.includes('auth:publickey:ok'), 'C-07: the target signed in with the key from Credentials', evTarget);
    });

    await t.step('C-04 / C-12 a key and a login deleted while sessions use them', async () => {
      await bridge('vault:delete', vDel.id);
      await bridge('vault:deleteLogin', lDel.id);
      let r = await open('chk del key');
      await t.check(r.state === 'ended' && r.text.includes('The key chosen from Credentials no longer exists'), 'C-04: the session says its key is gone (no other key tried)', describe(r));
      r = await open('chk del login');
      await t.check(
        r.state === 'prompt' && r.text.includes('The login chosen from Credentials no longer exists'),
        "C-12: the session says its login is gone and falls back to its own settings (asks the password)",
        describe(r)
      );
      await ui.cancelPrompt();
    });

    /* ---------------------------------------------------------------- the master password */
    await t.step('C-21 / C-22 / C-24 master password, locked at connect', async () => {
      await bridge('vault:setMaster', 'master-pass-1');
      await t.check((await bridge('vault:status')) === 'unlocked', 'C-21: set, Credentials stay unlocked');
      await bridge('vault:lock');
      await t.check((await bridge('vault:status')) === 'locked', 'C-24: Lock now locks them');
      const mark = await main.mark();
      let r = await open('chk login pw');
      await t.check(r.state === 'prompt' && r.prompt.title === 'Unlock Credentials' && r.prompt.submit === 'Unlock', 'C-22: connecting asks "Unlock Credentials"', describe(r));
      await ui.answerPrompt(['wrong-master-1']);
      await sleep(600);
      r = await ui.settle({ ms: 8000 });
      await t.check(r.state === 'prompt' && r.prompt.info.includes('Wrong master password'), 'C-22: a wrong one asks again, saying so', describe(r));
      await ui.answerPrompt(['master-pass-1']);
      await shell(await ui.settle(), 'C-22: the right one unlocks and signs in');
      await t.check(PASSWORD_OK.test(await eventsOf(main, mark)), 'C-22: with the stored password');
      await t.check((await bridge('vault:status')) === 'unlocked', 'C-22: Credentials are unlocked now');
    });

    await t.step('C-23 locked again after a restart', async () => {
      await ui.closeTabs();
      await restart();
      await t.check((await bridge('vault:status')) === 'locked', 'C-23: after a restart Credentials are locked');
      let r = await open('chk stored key');
      await t.check(r.state === 'prompt' && r.prompt.title === 'Unlock Credentials', 'C-23: a stored key asks to unlock', describe(r));
      await ui.answerPrompt(['master-pass-1']);
      await shell(await ui.settle(), 'C-23: unlocked, the stored key signs in');
    });

    await t.step('C-28 a file manager tab while locked', async () => {
      await bridge('vault:lock');
      await ui.closeTabs();
      await ui.openSession('chk files locked');
      const remoteRows = () => page.evaluate(() => [...document.querySelectorAll('.fm-pane--remote [role="row"][data-path]')].map((x) => x.getAttribute('data-path')));
      const asked = await t.waitFor('C-28: the file manager tab asks "Unlock Credentials"', async () => (await ui.prompt())?.title === 'Unlock Credentials', 15000);
      if (!asked) return;
      await ui.answerPrompt(['master-pass-1']);
      const rows = await t.waitFor(
        "C-28: unlocked, it lists the server's files",
        async () => {
          const r = await remoteRows();
          return r.some((x) => x.endsWith('folder')) ? r : null;
        },
        15000
      );
      if (rows) console.log(`      (${rows.join(', ')})`);
    });

    await t.step('C-26 change and remove the master password', async () => {
      await bridge('vault:changeMaster', 'master-pass-1', 'master-pass-2');
      await bridge('vault:lock');
      let r = await open('chk login pw');
      await t.check(r.state === 'prompt' && r.prompt.title === 'Unlock Credentials', 'C-26: changed and locked: asked to unlock', describe(r));
      await ui.answerPrompt(['master-pass-2']);
      await shell(await ui.settle(), 'C-26: the new master password unlocks');
      let refused = false;
      try {
        await bridge('vault:removeMaster', 'master-pass-1');
      } catch {
        refused = true;
      }
      await t.check(refused, 'C-26: removing it with the old password is refused');
      await bridge('vault:removeMaster', 'master-pass-2');
      await t.check((await bridge('vault:status')) === 'none', 'C-26: removed: no master password');
      await shell(await open('chk login pw'), 'C-26: without it, the login signs in without asking');
    });

    const exportPath = join(work, 'credentials.sshtermaq-credentials');
    await t.step('C-30 export Credentials', async () => {
      const r = await bridge('vault:exportFile', 'export-pass-1', true, exportPath);
      await t.check(r && r.keys === 4 && r.logins === 4 && r.secrets >= 4, `C-30: exported 4 keys, 4 logins and their secrets (${JSON.stringify(r)})`);
      const text = existsSync(exportPath) ? readFileSync(exportPath, 'latin1') : '';
      const keyLine = kA.privateKeyOpenSsh.split('\n')[1] ?? 'none';
      await t.check(text.length > 0 && !text.includes(keyLine) && !text.includes('"secret"'), 'C-30: the file holds no readable key or password');
      const without = await bridge('vault:exportFile', 'export-pass-1', false, join(work, 'without-passwords.sshtermaq-credentials'));
      await t.check(
        without && without.keys === 4 && without.logins === 4 && without.secrets === 3,
        `C-33: without stored passwords: only the 3 stored keys' texts are secrets (${JSON.stringify(without)})`
      );
    });

    await t.step('C-27 forgotten: Reset Credentials', async () => {
      await bridge('vault:setMaster', 'master-pass-3');
      await bridge('vault:lock');
      await bridge('vault:reset');
      await t.check((await bridge('vault:status')) === 'none', 'C-27: after Reset there is no master password');
      const keys = await bridge('vault:list');
      await t.check(keys.length === 1 && keys[0].id === vC.id, `C-27: the stored keys are gone, the linked file stays (${keys.map((k) => k.name).join(', ')})`);
      const logins = await bridge('vault:listLogins');
      await t.check(logins.find((l) => l.id === lPw.id)?.password === 'ask', 'C-27: the login stays, its stored password became "ask"');
      const r = await open('chk login pw');
      await t.check(r.state === 'prompt' && r.prompt.title !== 'Unlock Credentials', 'C-27: the login now asks for its password', describe(r));
      await ui.cancelPrompt();
    });

    await t.step('C-31 / C-32 / C-35 import into a protected Credentials', async () => {
      for (const k of await bridge('vault:list')) await bridge('vault:delete', k.id);
      for (const l of await bridge('vault:listLogins')) await bridge('vault:deleteLogin', l.id);
      await bridge('vault:setMaster', 'master-pass-4');
      let refused = '';
      try {
        await bridge('vault:importFile', 'wrong-file-pass', exportPath);
      } catch (e) {
        refused = e.message;
      }
      await t.check(refused !== '', `C-35: a wrong file password is refused (${refused})`);
      const r = await bridge('vault:importFile', 'export-pass-1', exportPath);
      await t.check(r && r.keysAdded === 4 && r.loginsAdded === 4 && r.secrets >= 4, `C-31: imported 4 keys, 4 logins and their secrets (${JSON.stringify(r)})`);
      await bridge('vault:lock');
      const mark = await main.mark();
      let s = await open('chk login pw');
      await t.check(s.state === 'prompt' && s.prompt.title === 'Unlock Credentials', 'C-32: the imported secrets are sealed with the master password', describe(s));
      await ui.answerPrompt(['master-pass-4']);
      await shell(await ui.settle(), 'C-31: the session finds its imported login (ids kept) and signs in');
      await t.check(PASSWORD_OK.test(await eventsOf(main, mark)), 'C-31: with the imported stored password');
      await shell(await open('chk stored key'), 'C-31: the imported stored key signs in too');
      await bridge('vault:removeMaster', 'master-pass-4');
    });

    await t.step('C-34 import twice; a name taken by another key', async () => {
      let r = await bridge('vault:importFile', 'export-pass-1', exportPath);
      await t.check(
        r && r.keysAdded === 0 && r.keysSkipped === 4 && r.loginsAdded === 0 && r.loginsSkipped === 4,
        `C-34: a second import adds nothing (${JSON.stringify(r)})`
      );
      await bridge('vault:delete', vA.id);
      await bridge('vault:addKeyText', 'check key A', kC.privateKeyOpenSsh);  // another key, the same name
      r = await bridge('vault:importFile', 'export-pass-1', exportPath);
      await t.check(r && r.keysAdded === 1 && r.renamed.length === 1, `C-34: the key comes back under another name (${r?.renamed?.join('; ')})`);
      await shell(await open('chk stored key'), 'C-34: its sessions find it again (the id is kept)');
    });

    /* ---------------------------------------------------------------- old servers (ssh-rsa) */
    await t.step('R-01 / R-02 / R-03 servers that only speak ssh-rsa', async () => {
      let r = await open('chk old off');
      await t.check(r.state === 'ended' && r.banner.includes(WRONG_SHA1), 'R-01: switch off: the banner says what to turn on', describe(r));
      await t.check((await ui.bannerButtons()).includes('Algorithm settings'), 'R-01: with the Algorithm settings button');
      let mark = await old.mark();
      r = await open('chk old on');
      await shell(r, 'R-02: switch on: signs in with a password');
      await t.check(PASSWORD_OK.test(await eventsOf(old, mark)), 'R-02: the server saw the password');
      mark = await old.mark();
      await shell(await open('chk old key'), 'R-02: switch on: signs in with an RSA key from Credentials (SHA-1 signature)');
      await t.check((await eventsOf(old, mark)).includes('auth:publickey:ok'), 'R-02: the server took the RSA key');
      await shell(await open('chk modern sha1'), 'R-03: switch on, against a current server: connects as before');
    });

    /* ---------------------------------------------------------------- a changed host key */
    await t.step('V-03 a changed host key holds back the saved password', async () => {
      const port = await freePort();
      let hk = track(await startSshServer({ port }));
      const tunnelPort = await freePort();
      await session('chk hostkey', port, {
        ownPassword: true,
        ssh: { tunnels: [{ id: 'held', type: 'local', enabled: true, bindAddress: '127.0.0.1', sourcePort: tunnelPort, destHost: '127.0.0.1', destPort: 9 }] }
      });
      await sleep(600);
      let mark = await hk.mark();
      await shell(await open('chk hostkey'), 'V-03: first connection: key saved, signed in with the saved password');
      await t.check(PASSWORD_OK.test(await eventsOf(hk, mark)), 'V-03: the saved password was sent');
      await ui.closeTabs();
      await hk.stop();
      servers.delete(hk);
      for (let i = 0; i < 20; i++) {
        try {
          hk = track(await startSshServer({ port }));  // same port, a new host key
          break;
        } catch (e) {
          if (i === 19) throw e;
          await sleep(500);
        }
      }
      mark = await hk.mark();
      let r = await open('chk hostkey', { acceptUnknown: false });
      await t.check(
        r.state === 'dialog' && r.dialog.title === 'Host key changed: potential security breach' && r.dialog.text.includes('does not send a saved password'),
        'V-03: the question says the key changed and what is held back',
        describe(r)
      );
      await ui.clickDialogButton('Host key changed: potential security breach', 'Connect once');
      r = await ui.settle();
      await t.check(
        r.state === 'prompt' && r.prompt.info.includes('the saved password was not sent'),
        'V-03: "Connect once" asks the password instead of sending the saved one, saying why',
        describe(r)
      );
      await t.check(!PASSWORD_TRIED.test(await eventsOf(hk, mark)), 'V-03: no password reached the server before it was typed');
      await ui.answerPrompt(['secret']);
      r = await ui.settle();
      await shell(r, 'V-03: the typed password signs in');
      await t.check(r.text.includes("The server's host key changed. Tunnels stay off"), 'V-03: the terminal says the tunnels stay off', r.text);
      await ui.closeTabs();
      await hk.stop();
      servers.delete(hk);
    });

    /* ---------------------------------------------------------------- a SOCKS tunnel */
    await t.step('V-04 a dynamic (SOCKS) tunnel', async () => {
      const echo = net.createServer((c) => c.pipe(c));
      await new Promise((r) => echo.listen(0, '127.0.0.1', r));
      const echoPort = echo.address().port;
      const socksPort = await freePort();
      await session('chk socks', main.port, {
        auth: { loginId: lPw.id },
        ssh: { tunnels: [{ id: 'socks', type: 'dynamic', enabled: true, bindAddress: '127.0.0.1', sourcePort: socksPort, destHost: '', destPort: 0 }] }
      });
      await sleep(600);
      const mark = await main.mark();
      await shell(await open('chk socks'), 'V-04: the session with a SOCKS tunnel connects');
      await sleep(500);
      let answer = '';
      try {
        answer = await socks5Roundtrip(socksPort, echoPort, 'ping through socks');
      } catch (e) {
        answer = `error: ${e.message}`;
      }
      await t.check(answer === 'ping through socks', `V-04: data goes through the SOCKS5 tunnel and back (${answer})`);
      await t.check((await eventsOf(main, mark)).includes(`direct-tcpip:127.0.0.1:${echoPort}`), 'V-04: the server opened the forwarded channel');
      echo.close();
    });

    /* ---------------------------------------------------------------- transfers through the real backend */
    await t.step('T-01..T-03 / V-08 transfers', async () => {
      await ui.closeTabs();
      await installRecorder(page);
      const sessions = await bridge('sessions:list');
      const s = sessions.find((x) => x.id === ids['chk login pw']);
      const be = backend(ui, () => bridge);
      const connect = () => be.connect(s);
      const follow = (id, since, until, ms) => be.follow(id, since, until, ms);
      let c = await connect();
      t.pass(`a connection of the backend alone (${c.protocol})`);

      // T-01 / T-03: a folder of 3 files.
      const down1 = join(work, 'down1');
      mkdirSync(down1);
      let since = await ui.eventsCount();
      let [id] = await bridge('sftp:download', c.sftpId, ['/folder'], down1, { conflict: 'overwrite' });
      let last = await follow(id, since);
      await t.check(last.state === 'done' && last.filesTotal === 3 && last.filesDone === 3, `T-01: the folder download reports 3 of 3 files (${last.state}, ${last.filesDone}/${last.filesTotal})`);
      await t.check(last.startedAt > 0 && last.finishedAt >= last.startedAt, 'T-01: with its start and end times');
      const same = ['a.txt', 'b.bin', 'c.log'].every((f) => existsSync(join(down1, 'folder', f)) && readFileSync(join(down1, 'folder', f)).equals(readFileSync(join(root, 'folder', f))));
      await t.check(same, 'T-01: the three files arrived unchanged');
      await t.waitFor('T-03: the app log has the line "sftp: download folder done: 3 files, … bytes in … s"', () => /sftp: download folder done: 3 files, 371000 bytes in [\d.]+ s/.test(appLog(ctx.dataDir)), 5000);

      // T-02: cancelled midway; failed.
      const down2 = join(work, 'down2');
      mkdirSync(down2);
      since = await ui.eventsCount();
      [id] = await bridge('sftp:download', c.sftpId, ['/big.bin'], down2, { conflict: 'overwrite' });
      await follow(id, since, (p) => p.transferred > 0 || p.state !== 'running');
      await ui.send('sftp:cancelTransfer', id);
      (last = await follow(id, since));
      await t.check(last.state === 'cancelled', `T-02: a cancelled download ends as cancelled (${last.state})`);
      await t.check(!readdirSync(down2).some((f) => f.startsWith('big.bin')), `T-02: nothing is left behind (${readdirSync(down2).join(', ')})`);
      await t.waitFor('T-03: the log says "cancelled"', () => /sftp: download big\.bin cancelled: /.test(appLog(ctx.dataDir)), 5000);
      let failedState = '';
      try {
        since = await ui.eventsCount();
        [id] = await bridge('sftp:download', c.sftpId, ['/no-such-file.txt'], down2, { conflict: 'overwrite' });
        (last = await follow(id, since));
        failedState = `${last.state}: ${last.error ?? ''}`;
      } catch (e) {
        failedState = `error: ${e.message}`;
      }
      await t.check(failedState.startsWith('error'), `T-02: a file that is not there fails (${failedState})`);

      // V-08: the server goes away during a download; the next download continues the partial file.
      const down3 = join(work, 'down3');
      mkdirSync(down3);
      since = await ui.eventsCount();
      [id] = await bridge('sftp:download', c.sftpId, ['/big.bin'], down3, { conflict: 'overwrite' });
      await follow(id, since, (p) => p.transferred > 0 || p.state !== 'running');
      await main.kill();
      servers.delete(main);
      (last = await follow(id, since));
      const partial = join(down3, 'big.bin.st-partial');
      await t.check(last.state === 'error' && existsSync(partial) && existsSync(partial + '.info'), `V-08: the download failed and left its partial file and record (${last.state}, ${readdirSync(down3).join(', ')})`);
      // Marks the first bytes: a resumed download keeps them, a new one would overwrite them.
      if (existsSync(partial)) {
        const fd = openSync(partial, 'r+');
        writeSync(fd, Buffer.alloc(1000, 'X'), 0, 1000, 0);
        closeSync(fd);
      }
      main = track(await startSshServer({ port: main.port, authorizedKeys: authorized, sftpRoot: root, hostKeyFile: hostKeyMain }));
      c = await connect();
      since = await ui.eventsCount();
      [id] = await bridge('sftp:download', c.sftpId, ['/big.bin'], down3, { conflict: 'overwrite' });
      (last = await follow(id, since, undefined, 120000));
      const got = existsSync(join(down3, 'big.bin')) ? readFileSync(join(down3, 'big.bin')) : Buffer.alloc(0);
      const want = readFileSync(join(root, 'big.bin'));
      await t.check(
        last.state === 'done' && got.length === want.length && got.subarray(0, 1000).every((b) => b === 0x58) && got.subarray(1000).equals(want.subarray(1000)),
        `V-08: the next download continued the partial file (${last.state}, ${got.length} bytes)`
      );
      await t.check(!existsSync(partial) && !existsSync(partial + '.info'), 'V-08: no partial file or record is left');
      await ui.send('conn:close', c.connId);
    });

    /* ---------------------------------------------------------------- links */
    await t.step('V-05 / V-06 links', async () => {
      await ui.closeTabs();
      const link = `ssh://test@127.0.0.1:${main.port}`;
      await restart({ args: [link] });
      const dialog = await t.waitFor('V-06: a link asks first ("Open a link?")', () => ui.dialog('Open a link?'), 15000);
      await t.check(dialog?.text.includes(`Open an SSH connection to test@127.0.0.1:${main.port}?`), 'V-06: the question names the connection', dialog?.text);
      await ui.clickDialogButton('Open a link?', 'Cancel');
      await sleep(1500);
      await t.check((await ui.tabs()).length === 0, 'V-06: Cancel opens nothing');

      await restart({ args: ['ssh://x&calc&'] });
      await sleep(4000);
      await t.check((await ui.tabs()).length === 0 && !(await ui.dialog('Open a link?')), 'V-05: a link with shell characters opens nothing and asks nothing');
      await t.check(/Command line error: .*not a valid host name or IP address/.test(appLog(ctx.dataDir)), 'V-05: the app log says the host name is not valid');
    });

    /* ---------------------------------------------------------------- a crashed renderer (Windows) */
    if (process.platform === 'win32') {
      await t.step('V-01 a crashed renderer reloads the window', async () => {
        // The tab signs in with its login's stored password: no prompt after the reload either.
        await shell(await open('chk login pw'), 'V-01: a connected tab before the crash');
        await sleep(1500);  // the workspace handover goes to the host 600 ms after a change
        const mark = await main.mark();
        // Playwright keeps a crashed page dead (also after the app reloads it), so what happened is read from the
        // app log and from the server: the old connection closed, the restored tab connected again.
        const cdp = await page.context().newCDPSession(page);
        await cdp.send('Page.crash').catch(() => undefined);
        await t.waitFor('V-01: the app log has "WebView2 process failed"', () => appLog(ctx.dataDir).includes('WebView2 process failed'), 15000);
        await t.waitFor(
          'V-01: the window reloaded and closed the old page\'s connection',
          () => /The page was reloaded: closed 1 connection\(s\)/.test(appLog(ctx.dataDir)),
          15000
        );
        await t.waitFor(
          'V-01: on the server, the old connection ended and the restored tab signed in again',
          async () => {
            const ev = await main.eventsSince(mark);
            const gone = ev.indexOf('disconnect');
            return gone >= 0 && ev.slice(gone).includes('connect') && ev.slice(gone).some((e) => PASSWORD_OK.test(e)) && ev.slice(gone).includes('shell');
          },
          20000,
          async () => (await main.eventsSince(mark)).join(' ')
        );
      });
    }
    await restart();  // a fresh window for app.mjs's last screenshot
  } finally {
    for (const s of servers) await s.stop().catch(() => undefined);
    rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
  }
  t.done();
}

/** SOCKS5 CONNECT to 127.0.0.1:port through the proxy, sends text and resolves to what comes back. */
function socks5Roundtrip(proxyPort, port, text) {
  return new Promise((resolve, reject) => {
    const s = net.connect(proxyPort, '127.0.0.1');
    let stage = 0;
    let buf = Buffer.alloc(0);
    const timer = setTimeout(() => (s.destroy(), reject(new Error('timed out'))), 8000);
    s.on('error', (e) => (clearTimeout(timer), reject(e)));
    s.on('connect', () => s.write(Buffer.from([5, 1, 0])));
    s.on('data', (d) => {
      buf = Buffer.concat([buf, d]);
      if (stage === 0 && buf.length >= 2) {
        if (buf[0] !== 5 || buf[1] !== 0) return reject(new Error('greeting refused'));
        buf = buf.subarray(2);
        stage = 1;
        s.write(Buffer.from([5, 1, 0, 1, 127, 0, 0, 1, port >> 8, port & 0xff]));
      }
      if (stage === 1 && buf.length >= 10) {
        if (buf[1] !== 0) return reject(new Error(`connect refused (${buf[1]})`));
        buf = buf.subarray(10);
        stage = 2;
        s.write(text);
      }
      if (stage === 2 && buf.length >= text.length) {
        clearTimeout(timer);
        s.destroy();
        resolve(buf.toString());
      }
    });
  });
}
