/**
 * Shared helpers of the real-app checks that run against the local test servers (../ssh-credentials.mjs, ../s3.mjs):
 *
 * - the test servers of the Debug build (st_testserver, st_tests3server) as child processes;
 * - a recorder of the bridge's events inside the page (status, prompts, transfer progress), so a check can drive the
 *   backend through the bridge and see what it answers;
 * - DOM-level actions on the real UI that work with both drivers: Playwright over CDP on Windows and ../macApp.mjs on
 *   macOS. Everything goes through page.evaluate (plain DOM: element.click(), input events), so the same code runs on
 *   both, and the page sees the same events a user's input gives React.
 * - PASS / FAIL lines, a screenshot when something fails, and a count of the failures.
 */
import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** A tool of the Debug build (Windows: build/vs/Debug/<name>.exe; macOS: build/mac-<arch>/Debug/<name>). */
export function toolPath(name) {
  const root = join(here, '../../../..');
  const p =
    process.platform === 'win32'
      ? join(root, 'build/vs/Debug', `${name}.exe`)
      : join(root, `build/mac-${process.arch === 'x64' ? 'x64' : 'arm64'}/Debug`, name);
  if (!existsSync(p)) throw new Error(`${p} is missing: build every Debug target first (Windows: build-debug.ps1 -All)`);
  return p;
}

/** A free TCP port on 127.0.0.1 (for tunnels and fixed server ports). */
export function freePort() {
  return new Promise((resolve, reject) => {
    const s = createServer();
    s.once('error', reject);
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });
}

/**
 * A test server: waits for its "LISTENING <a> <b>" line; command(line) writes a line to its input and resolves to
 * the lines it answers up to its "." line.
 */
function serverProcess(exe, args, label) {
  const proc = spawn(exe, args, { stdio: ['pipe', 'pipe', 'pipe'] });
  let out = '';
  let err = '';
  let exited = false;
  proc.stdout.on('data', (d) => (out += d));
  proc.stderr.on('data', (d) => (err += d));
  const gone = new Promise((r) => proc.once('exit', () => ((exited = true), r())));
  let queue = Promise.resolve();
  return {
    proc,
    async listening() {
      for (let i = 0; i < 300; i++) {
        const m = /^LISTENING (\S+) (\S+)/m.exec(out);
        if (m) return [m[1], m[2]];
        if (exited) throw new Error(`${label} exited: ${err.trim()}`);
        await sleep(50);
      }
      throw new Error(`${label} did not start`);
    },
    command(line) {
      const run = async () => {
        const start = out.length;
        proc.stdin.write(line + '\n');
        for (let i = 0; i < 200; i++) {
          const part = out.slice(start);
          const end = part.search(/^\.\r?$/m);
          if (end >= 0) return part.slice(0, end).split(/\r?\n/).filter(Boolean);
          await sleep(25);
        }
        throw new Error(`${label} did not answer "${line}"`);
      };
      const p = queue.then(run, run);
      queue = p.catch(() => undefined);
      return p;
    },
    /** Ends it gracefully (input closed) or, after 3 s, by force. */
    async stop() {
      if (exited) return;
      proc.stdin.end();
      await Promise.race([gone, sleep(3000)]);
      if (!exited) proc.kill();
      await Promise.race([gone, sleep(3000)]);
    },
    /** Ends it at once, as a crash or a dropped network would. */
    async kill() {
      if (exited) return;
      proc.kill('SIGKILL');
      await Promise.race([gone, sleep(3000)]);
    }
  };
}

/**
 * st_testserver: user "test", password "secret". Options: port, authorizedKeys (a file), sftpRoot, hostKeyFile,
 * hostKeyType, onlySha1Rsa. events() lists what it saw (connect, auth:password:ok, direct-tcpip:host:port, ...);
 * eventsSince(mark) only the ones after mark = (await events()).length.
 */
export async function startSshServer(o = {}) {
  const args = ['--port', String(o.port ?? 0)];
  if (o.authorizedKeys) args.push('--authorized-keys', o.authorizedKeys);
  if (o.sftpRoot) args.push('--sftp-root', o.sftpRoot);
  if (o.hostKeyFile) args.push('--host-key-file', o.hostKeyFile);
  if (o.hostKeyType) args.push('--host-key-type', o.hostKeyType);
  if (o.onlySha1Rsa) args.push('--only-sha1-rsa');
  const p = serverProcess(toolPath('st_testserver'), args, 'st_testserver');
  const [port, fingerprint] = await p.listening();
  const events = () => p.command('events');
  return {
    port: Number(port),
    fingerprint,
    events,
    async eventsSince(mark) {
      return (await events()).slice(mark);
    },
    async mark() {
      return (await events()).length;
    },
    stop: p.stop,
    kill: p.kill
  };
}

/** st_tests3server: key AKIDTEST / test-secret. Options: tls, anonymous, buckets, demo, port. */
export async function startS3Server(o = {}) {
  const args = ['--port', String(o.port ?? 0)];
  if (o.tls) args.push('--tls');
  if (o.anonymous) args.push('--anonymous');
  if (o.demo) args.push('--demo');
  for (const b of o.buckets ?? []) args.push('--bucket', b);
  const p = serverProcess(toolPath('st_tests3server'), args, 'st_tests3server');
  const [endpoint, sha256] = await p.listening();
  return {
    endpoint,
    port: Number(new URL(endpoint).port),
    sha256,
    /** "bucket/key" of every object. */
    keys: () => p.command('keys'),
    /** { badSignatures, openUploads } */
    async stats() {
      const [line = ''] = await p.command('stats');
      const m = /badSignatures (\d+) openUploads (\d+)/.exec(line);
      return { badSignatures: Number(m?.[1] ?? -1), openUploads: Number(m?.[2] ?? -1) };
    },
    stop: p.stop,
    kill: p.kill
  };
}

/** The app log of this run (logs/sshtermaq.log in the data folder; the previous run's is sshtermaq.1.log). */
export function appLog(dataDir) {
  const file = join(dataDir, 'logs', 'sshtermaq.log');
  return existsSync(file) ? readFileSync(file, 'utf8') : '';
}

/**
 * The checker: PASS / FAIL lines, a screenshot next to --out when something fails, and the count of failures.
 * Checks go on after a failure (each step prepares its own state); done() throws when any failed.
 */
export function checker(getPage, out) {
  let failed = 0;
  const shot = async (name) => {
    try {
      await getPage().screenshot({ path: out.replace(/\.png$/, `-${name}.png`) });
    } catch {
      /* no page */
    }
  };
  const t = {
    shot,
    pass: (what) => console.log(`PASS  ${what}`),
    async fail(what, detail) {
      failed++;
      console.log(`FAIL  ${what}${detail ? `\n      ${String(detail).replace(/\n/g, '\n      ')}` : ''}`);
      await shot(`failed-${failed}`);
    },
    async check(ok, what, detail) {
      if (ok) t.pass(what);
      else await t.fail(what, detail);
      return !!ok;
    },
    /** Polls test() until it is truthy (PASS) or `ms` pass (FAIL with detail()). Resolves to the last value. */
    async waitFor(what, test, ms = 15000, detail) {
      const t0 = Date.now();
      let v;
      while (Date.now() - t0 < ms) {
        v = await test();
        if (v) {
          t.pass(what);
          return v;
        }
        await sleep(200);
      }
      await t.fail(what, detail ? await detail() : undefined);
      return v;
    },
    /** One step: an exception fails it, and the check goes on with the next step. */
    async step(name, fn) {
      console.log(`---- ${name}`);
      try {
        await fn();
      } catch (e) {
        await t.fail(`${name}: ${e?.message ?? e}`);
      }
    },
    get failed() {
      return failed;
    },
    done() {
      if (failed) throw new Error(`${failed} check(s) failed`);
      console.log('done: every check passed');
    }
  };
  return t;
}

/** Records the bridge's events inside the page (both hosts); recorded(ch, since) reads them back. */
export async function installRecorder(page) {
  await page.evaluate(() => {
    if (window.__chk) return;
    const rec = (window.__chk = { events: [] });
    const keep = new Set(['conn:onStatus', 'prompts:onPrompt', 'prompts:onCancel', 'sftp:onProgress']);
    const take = (m) => {
      if (m && m.t === 'evt' && keep.has(m.ch)) rec.events.push({ ch: m.ch, args: m.args });
    };
    if (window.chrome?.webview) {
      window.chrome.webview.addEventListener('message', (ev) => {
        let m = ev.data;
        if (typeof m === 'string') {
          try {
            m = JSON.parse(m);
          } catch {
            return;
          }
        }
        take(m);
      });
    } else {
      const original = window.__stReceive;
      window.__stReceive = (batch) => {
        original(batch);
        try {
          for (const m of JSON.parse(batch)) take(m);
        } catch {
          /* not ours */
        }
      };
    }
  });
}

/**
 * The backend through the bridge, the way a file manager tab drives it: conn:open, then sftp:open; transfers are
 * followed through their progress events. Needs installRecorder(page) first. Nothing may be asked on the way: a
 * prompt for a connection no tab shows would wait forever, so connect() fails as soon as one comes.
 */
export function backend(ui, getBridge) {
  let n = 0;
  const b = {
    /** Resolves to { connId, sftpId, protocol, capabilities, home }. */
    async connect(session) {
      const connId = `check-conn-${Date.now()}-${++n}`;
      const since = await ui.eventsCount();
      await getBridge()('conn:open', { connId, session, cols: 80, rows: 24, widthPx: 0, heightPx: 0 });
      for (let i = 0; i < 200; i++) {
        const asked = (await ui.recorded('prompts:onPrompt', since)).map((e) => e.args[0]).find((p) => p.connId === connId);
        if (asked) throw new Error(`asked "${asked.title ?? asked.kind}" (nothing should be asked)`);
        const st = (await ui.recorded('conn:onStatus', since)).map((e) => e.args[0]).filter((e) => e.connId === connId);
        if (st.some((e) => e.status === 'connected')) return { connId, ...(await getBridge()('sftp:open', connId)) };
        const bad = st.find((e) => e.status === 'error' || e.status === 'disconnected');
        if (bad) throw new Error(`connection failed: ${bad.message ?? bad.status}`);
        await sleep(150);
      }
      throw new Error('no connection');
    },
    close: (c) => ui.send('conn:close', c.connId),
    /** The last progress event of a transfer once it ended (or once until(progress) is true). */
    async follow(id, since, until, ms = 120000) {
      const t0 = Date.now();
      while (Date.now() - t0 < ms) {
        const all = (await ui.recorded('sftp:onProgress', since)).map((e) => e.args[0]).filter((p) => p.transferId === id);
        const last = all[all.length - 1];
        if (last && (until ? until(last) : ['done', 'error', 'cancelled'].includes(last.state))) return last;
        await sleep(100);
      }
      throw new Error(`transfer ${id} did not finish`);
    },
    /**
     * Starts transfers (fn resolves to their ids, one per path, as sftp:upload / sftp:download do) and waits until all
     * of them ended. Resolves to the last progress event of the first that did not finish, else of the last one.
     */
    async transfer(fn, ms) {
      const since = await ui.eventsCount();
      const ended = [];
      for (const id of await fn()) ended.push(await b.follow(id, since, undefined, ms));
      return ended.find((p) => p.state !== 'done') ?? ended[ended.length - 1];
    }
  };
  return b;
}

/** The file manager tab's remote rows (their paths), and waiting for it to list, fail or ask. */
export function filesUi(getPage, ui) {
  const remoteRows = () =>
    getPage().evaluate(() => [...document.querySelectorAll('.fm-pane--remote [role="row"][data-path]')].map((r) => r.getAttribute('data-path')));
  return {
    remoteRows,
    /** 'listed' | 'error' | 'dialog' | 'prompt' | 'timeout'; an unknown certificate is accepted unless acceptUnknown is false. */
    async settle({ acceptUnknown = true, ms = 20000 } = {}) {
      const t0 = Date.now();
      let accepted = 0;
      while (Date.now() - t0 < ms) {
        const dialogs = await ui.dialogs();
        const unknown = dialogs.find((d) => d.title === 'Certificate not trusted');
        if (unknown && acceptUnknown) {
          await ui.clickDialogButton(unknown.title, 'Accept & Save');
          accepted++;
          await sleep(300);
          continue;
        }
        if (dialogs.length) return { state: 'dialog', dialog: dialogs[0], accepted };
        const prompt = await ui.prompt();
        if (prompt) return { state: 'prompt', prompt, accepted };
        const rows = await remoteRows();
        if (rows.length) return { state: 'listed', rows, accepted };
        const error = await getPage().evaluate(() => document.querySelector('.fm-placeholder--error')?.textContent ?? null);
        if (error) return { state: 'error', error, accepted };
        await sleep(200);
      }
      return { state: 'timeout', accepted };
    }
  };
}

/**
 * The real UI, through the DOM. getPage() is asked each time: a restarted app has a new page.
 */
export function realUi(getPage) {
  const ev = (fn, arg) => getPage().evaluate(fn, arg);
  const WELCOME = 'Welcome to the SSHTermaq test server.';
  const ui = {
    WELCOME,
    eventsCount: () => ev(() => window.__chk?.events.length ?? 0),
    /** A fire-and-forget bridge message ('send' channels such as sftp:cancelTransfer and conn:close). */
    send: (ch, ...args) =>
      ev(
        ([ch, args]) => {
          const msg = { t: 'send', ch, args };
          if (window.chrome?.webview) window.chrome.webview.postMessage(msg);
          else window.webkit.messageHandlers.st.postMessage(JSON.stringify(msg));
        },
        [ch, args]
      ),
    /** The recorded events of channel `ch` from index `since` on. */
    recorded: (ch, since = 0) => ev(([ch, since]) => (window.__chk?.events ?? []).slice(since).filter((e) => e.ch === ch), [ch, since]),

    /** The open dialogs: title, text and the enabled buttons' labels. */
    dialogs: () =>
      ev(() =>
        [...document.querySelectorAll('[role="dialog"]')].map((d) => ({
          title: d.querySelector('.modal__title')?.textContent?.trim() ?? '',
          text: d.textContent ?? '',
          buttons: [...d.querySelectorAll('button')].filter((b) => !b.disabled).map((b) => b.textContent.trim()).filter(Boolean)
        }))
      ),
    async dialog(title) {
      return (await ui.dialogs()).find((d) => d.title === title) ?? null;
    },
    clickDialogButton: (title, label) =>
      ev(
        ([title, label]) => {
          const d = [...document.querySelectorAll('[role="dialog"]')].find((x) => x.querySelector('.modal__title')?.textContent?.trim() === title);
          const b = d && [...d.querySelectorAll('button')].find((x) => x.textContent.trim() === label && !x.disabled);
          b?.click();
          return !!b;
        },
        [title, label]
      ),

    /** The password / passphrase / unlock card in the active pane, or null. */
    prompt: () =>
      ev(() => {
        const f = [...document.querySelectorAll('form.prompt-card')].find((x) => x.offsetParent !== null) ?? document.querySelector('form.prompt-card');
        if (!f) return null;
        return {
          title: f.querySelector('.prompt-card__title')?.textContent ?? '',
          info: [...f.querySelectorAll('.prompt-card__info')].map((x) => x.textContent).join('\n'),
          fields: f.querySelectorAll('input.input').length,
          remember: f.querySelector('.prompt-card__foot input[type="checkbox"]') ? f.querySelector('.prompt-card__foot label')?.textContent?.trim() ?? '' : null,
          submit: f.querySelector('button[type="submit"]')?.textContent?.trim() ?? ''
        };
      }),
    /** Types the answers, ticks "Remember" when asked to, and submits (React renders between the steps). */
    async answerPrompt(values, remember = false) {
      const ok = await ev((values) => {
        const f = [...document.querySelectorAll('form.prompt-card')].find((x) => x.offsetParent !== null) ?? document.querySelector('form.prompt-card');
        if (!f) return false;
        const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
        [...f.querySelectorAll('input.input')].forEach((input, i) => {
          set.call(input, values[i] ?? '');
          input.dispatchEvent(new Event('input', { bubbles: true }));
        });
        return true;
      }, values);
      if (!ok) throw new Error('no prompt to answer');
      await sleep(150);
      await ev((remember) => {
        const f = [...document.querySelectorAll('form.prompt-card')].find((x) => x.offsetParent !== null) ?? document.querySelector('form.prompt-card');
        const box = f?.querySelector('.prompt-card__foot input[type="checkbox"]');
        if (box && box.checked !== remember) box.click();
      }, remember);
      await sleep(150);
      await ev(() => {
        const f = [...document.querySelectorAll('form.prompt-card')].find((x) => x.offsetParent !== null) ?? document.querySelector('form.prompt-card');
        f?.setAttribute('data-chk-answered', '1');
        f?.querySelector('button[type="submit"]')?.click();
      });
      await ui.promptGone();
    },
    async cancelPrompt() {
      const ok = await ev(() => {
        const f = document.querySelector('form.prompt-card');
        const b = f && [...f.querySelectorAll('button')].find((x) => x.textContent.trim() === 'Cancel');
        f?.setAttribute('data-chk-answered', '1');
        b?.click();
        return !!b;
      });
      await ui.promptGone();
      return ok;
    },
    /** Waits (up to 3 s) until the answered card is gone; a card asked again may reuse it, so this never fails. */
    async promptGone() {
      for (let i = 0; i < 30; i++) {
        if (!(await ev(() => !!document.querySelector('form.prompt-card[data-chk-answered]')))) return;
        await sleep(100);
      }
    },

    terminalText: () => ev(() => [...document.querySelectorAll('.xterm-rows')].map((r) => r.innerText).join('\n----\n')),
    banner: () => ev(() => document.querySelector('.term-banner')?.textContent ?? null),
    bannerButtons: () => ev(() => [...document.querySelectorAll('.term-banner button')].map((b) => b.textContent.trim())),
    tabs: () => ev(() => [...document.querySelectorAll('.tabstrip [role="tab"]')].map((t) => t.textContent.trim())),
    toasts: () => ev(() => document.body.innerText),

    /** Closes every tab (connected ones close without asking: the check turns that question off). */
    async closeTabs() {
      for (let i = 0; i < 40; i++) {
        const n = await ev(() => {
          const b = document.querySelector('.tabstrip .tab__close');
          b?.click();
          return document.querySelectorAll('.tabstrip [role="tab"]').length;
        });
        if (!n) return;
        await sleep(150);
      }
      throw new Error('the tabs did not close');
    },

    /** Double-clicks a saved session in the sidebar (it must be at the top level). */
    async openSession(name) {
      for (let i = 0; i < 50; i++) {
        const ok = await ev((name) => {
          const row = [...document.querySelectorAll('[role="treeitem"].tree-row--session')].find(
            (r) => r.querySelector('.tree-row__name')?.textContent?.trim() === name
          );
          if (!row) return false;
          row.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }));
          row.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
          return true;
        }, name);
        if (ok) return;
        await sleep(200);
      }
      throw new Error(`no session "${name}" in the sidebar`);
    },

    /**
     * Waits until the pane settles: 'shell' (the test server's greeting), 'prompt' (a card), 'dialog' (another
     * dialog than an unknown host key / certificate), 'ended' (the banner). An unknown host key or certificate is
     * accepted and saved on the way (hostKeys counts them) unless acceptUnknown is false.
     */
    async settle({ ms = 20000, acceptUnknown = true } = {}) {
      const t0 = Date.now();
      let hostKeys = 0;
      // A card or the banner can show before the terminal has drawn the last lines: give it a moment, then read.
      const textNow = async () => {
        await sleep(300);
        return ui.terminalText();
      };
      while (Date.now() - t0 < ms) {
        const dialogs = await ui.dialogs();
        const unknown = dialogs.find((d) => d.title === 'Unknown host key' || d.title === 'Certificate not trusted');
        if (unknown && acceptUnknown) {
          await ui.clickDialogButton(unknown.title, 'Accept & Save');
          hostKeys++;
          await sleep(300);
          continue;
        }
        if (dialogs.length) return { state: 'dialog', dialog: dialogs[0], hostKeys };
        const prompt = await ui.prompt();
        if (prompt) return { state: 'prompt', prompt, hostKeys, text: await textNow() };
        const text = await ui.terminalText();
        if (text.includes(WELCOME)) return { state: 'shell', text, hostKeys };
        const banner = await ui.banner();
        if (banner) return { state: 'ended', banner, text: await textNow(), hostKeys };  // `text` is from before the end
        await sleep(200);
      }
      return { state: 'timeout', text: await ui.terminalText(), hostKeys };
    }
  };
  return ui;
}
