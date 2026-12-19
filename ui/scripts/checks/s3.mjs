/**
 * Real-app check of S3 sessions against the fake S3 service of the Debug build (st_tests3server), the same on Windows
 * and macOS (steps for ../app.mjs):
 *
 *   node scripts/app.mjs --steps scripts/checks/s3.mjs --out ../artifacts/check.png
 *
 * The 1.2.0 manual cases it covers (docs/notes/release/v1.2.0/v1.2.0-manual-tests.xlsx):
 * - through the real backend (bridge): a 100 MB upload in parts and its download, compared byte for byte; a folder
 *   uploaded, renamed and deleted; a presigned link fetched without the app; a sign-in with a login from Credentials;
 *   a public bucket read anonymously; a cancelled multipart upload that leaves no upload and no object behind; no
 *   request ever had a bad signature (S-02..S-04, S-09, S-12, S-14, S-16);
 * - through the real UI: an https endpoint with a self-signed certificate (asked once, then remembered; a new
 *   certificate is asked about as a changed one; the entry can be removed), "Copy s3:// path" of a file, a folder
 *   and the current folder, and an s3:// link on the command line that asks first and opens the folder
 *   (S-05, S-13, S-18).
 * What stays by hand: real services (AWS, B2, R2, ...), AWS profiles with MFA / SSO, and proxies. The fake service is
 * written from the S3 documentation; a real one can differ.
 *
 * Prints PASS / FAIL lines, goes on after a failure and exits non-zero at the end when one failed. About a minute.
 * The clipboard is put back as it was.
 */
import { createHash } from 'node:crypto';
import { closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync, writeSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { backend, checker, filesUi, freePort, installRecorder, realUi, sleep, startS3Server } from './lib/realApp.mjs';

const KEY = 'AKIDTEST';
const SECRET = 'test-secret';
const README = 'Hello from the test S3 server.\n';

export default async function s3Check(firstPage, ctx) {
  let page = firstPage;
  let bridge = ctx.bridge;
  const t = checker(() => page, ctx.out);
  const ui = realUi(() => page);
  const work = mkdtempSync(join(tmpdir(), 'sshtermaq-s3-'));
  const servers = new Set();
  const track = (s) => (servers.add(s), s);
  const env = {};
  let clipboard = null;

  try {
    await bridge('settings:update', { behavior: { confirmCloseConnected: false, reconnect: 'off' }, files: { confirmDelete: false } });
    clipboard = await bridge('app:readClipboard').catch(() => null);
    const s3 = track(await startS3Server({ demo: true, buckets: ['demo', 'second'] }));
    const anon = track(await startS3Server({ demo: true, anonymous: true, buckets: ['public'] }));
    console.log(`servers: ${s3.endpoint}, anonymous ${anon.endpoint}`);

    let n = 0;
    async function s3Session(name, endpoint, { bucket = '', auth = {}, ownSecret = true } = {}) {
      const u = new URL(endpoint);
      const s = {
        id: `check-s3-${++n}`,
        name,
        folder: '',
        protocol: 's3',
        host: u.hostname,
        port: Number(u.port),
        username: '',
        openAs: 'files',
        s3: {
          preset: 'minio',
          endpoint,
          region: 'us-east-1',
          addressing: 'auto',
          bucket,
          startPath: '',
          auth: { method: 'keys', accessKeyId: KEY, loginId: '', profile: '', ...auth },
          systemProxy: false,
          partSizeMiB: 8,
          parallelParts: 4
        }
      };
      await bridge('sessions:save', s);
      if (ownSecret) await bridge('credentials:setPassword', s.id, SECRET);
      return s;
    }

    /* ---------------------------------------------------------------- the backend, through the bridge */
    await installRecorder(page);
    const be = backend(ui, () => bridge);
    const { connect, follow, transfer } = be;
    const sha = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');
    const patternFile = (file, mib, seed) => {
      const chunk = Buffer.alloc(1 << 20);
      const fd = openSync(file, 'w');
      for (let m = 0; m < mib; m++) {
        for (let i = 0; i < chunk.length; i++) chunk[i] = (i * 31 + m * 7 + seed) & 0xff;
        writeSync(fd, chunk);
      }
      closeSync(fd);
    };
    const keys = async (server, prefix) => (await server.keys()).filter((k) => k.startsWith(prefix));
    /** The objects that are files (a folder also gets an empty "name/" marker object). */
    const files = async (server, prefix) => (await keys(server, prefix)).filter((k) => !k.endsWith('/'));
    let ownBadSignatures = 0;  // the check's own tampered link

    const main = await s3Session('chk s3', s3.endpoint);
    let c;
    await t.step('connect (a session with its own saved secret)', async () => {
      c = await connect(main);
      await t.check(c.protocol === 's3', `S-12: connected over http:// without a question (${c.protocol})`);
      const root = await bridge('sftp:list', c.sftpId, '/');
      await t.check(['demo', 'second'].every((b) => root.some((e) => e.name === b)), `the root lists the buckets (${root.map((e) => e.name).join(', ')})`);
    });

    await t.step('S-02 a large upload in parts and its download', async () => {
      const up = join(work, 'up');
      mkdirSync(up);
      const local = join(up, 'large.bin');
      patternFile(local, 100, 1);
      let last = await transfer(() => bridge('sftp:upload', c.sftpId, '/demo', [local], { conflict: 'overwrite' }));
      await t.check(last.state === 'done', `S-02: the 100 MB upload finished (${last.state} ${last.error ?? ''})`);
      await t.check((await keys(s3, 'demo/large.bin')).length === 1, 'S-02: the object is on the server');
      const down = join(work, 'down');
      mkdirSync(down);
      last = await transfer(() => bridge('sftp:download', c.sftpId, ['/demo/large.bin', '/demo/readme.txt'], down, { conflict: 'overwrite' }));
      await t.check(last.state === 'done', `S-02: the download finished (${last.state} ${last.error ?? ''})`);
      await t.check(existsSync(join(down, 'large.bin')) && sha(join(down, 'large.bin')) === sha(local), 'S-02: the downloaded file is the uploaded one (SHA-256)');
      await t.check(existsSync(join(down, 'readme.txt')) && readFileSync(join(down, 'readme.txt'), 'utf8') === README, "S-02: a server's own object downloads unchanged");
      const st = await s3.stats();
      await t.check(st.openUploads === 0, `S-02: no multipart upload is left open (${st.openUploads})`);
    });

    await t.step('S-03 a folder: upload, rename, delete', async () => {
      const tree = join(work, 'tree');
      mkdirSync(join(tree, 'sub'), { recursive: true });
      writeFileSync(join(tree, 'one.txt'), 'one');
      writeFileSync(join(tree, 'sub', 'two.txt'), 'two');
      writeFileSync(join(tree, 'sub', 'three.txt'), 'three');
      const last = await transfer(() => bridge('sftp:upload', c.sftpId, '/demo', [tree], { conflict: 'overwrite' }));
      await t.check(last.state === 'done' && (await files(s3, 'demo/tree/')).length === 3, `S-03: the folder uploaded (3 files: ${(await files(s3, 'demo/tree/')).join(', ')})`);
      await bridge('sftp:rename', c.sftpId, '/demo/tree', '/demo/renamed');
      const after = await files(s3, 'demo/renamed/');
      await t.check(after.length === 3 && (await keys(s3, 'demo/tree/')).length === 0, `S-03: rename moved all of it, nothing left under the old name (${after.join(', ')})`);
      const listed = await bridge('sftp:list', c.sftpId, '/demo/renamed/sub');
      await t.check(listed.map((e) => e.name).sort().join(',') === 'three.txt,two.txt', 'S-03: the renamed folder lists its files');
      await bridge('sftp:remove', c.sftpId, '/demo/renamed', true);
      await t.check((await keys(s3, 'demo/renamed')).length === 0, 'S-03: delete removed every object of the folder');
    });

    await t.step('S-04 a presigned link', async () => {
      const url = await bridge('sftp:presign', c.sftpId, '/demo/readme.txt', 3600);
      await t.check(/X-Amz-Signature=/.test(url) && /X-Amz-Expires=3600/.test(url), 'S-04: the link is signed and expires in an hour');
      const r = await fetch(url);
      await t.check(r.status === 200 && (await r.text()) === README, `S-04: anyone with the link gets the file (${r.status})`);
      const before = (await s3.stats()).badSignatures;
      const tampered = await fetch(url.replace('readme.txt', 'docs/guide.md'));
      ownBadSignatures = (await s3.stats()).badSignatures - before;
      await t.check(tampered.status === 403, `S-04: the link opens only that file (another key: ${tampered.status})`);
    });

    await t.step('S-16 a cancelled multipart upload', async () => {
      const local = join(work, 'cancel.bin');
      patternFile(local, 256, 2);
      const since = await ui.eventsCount();
      const [id] = await bridge('sftp:upload', c.sftpId, '/demo', [local], { conflict: 'overwrite' });
      await follow(id, since, (p) => p.transferred > 0 || p.state !== 'running');
      await ui.send('sftp:cancelTransfer', id);
      const last = await follow(id, since);
      await t.check(last.state === 'cancelled', `S-16: the upload was cancelled midway (${last.state}, ${last.transferred} of ${last.total})`);
      await t.waitFor(
        'S-16: its multipart upload was aborted (none open on the server)',
        async () => (await s3.stats()).openUploads === 0,
        20000,
        async () => `still open: ${(await s3.stats()).openUploads}`
      );
      await t.check((await keys(s3, 'demo/cancel.bin')).length === 0, 'S-16: no object was created');
      await ui.send('conn:close', c.connId);
    });

    await t.step('S-09 a login from Credentials', async () => {
      const login = await bridge('vault:addLogin', { name: 'check s3 login', username: KEY, password: 'stored', keyId: '', useAgent: false }, SECRET);
      const s = await s3Session('chk s3 login', s3.endpoint, { auth: { accessKeyId: 'AKIDWRONG', loginId: login.id }, ownSecret: false });
      const cl = await connect(s);
      const root = await bridge('sftp:list', cl.sftpId, '/');
      await t.check(root.some((e) => e.name === 'demo'), "S-09: the login's access key signs in, without a question (it wins over the session's own key)");
      await ui.send('conn:close', cl.connId);
    });

    await t.step('S-14 a public bucket, anonymously', async () => {
      const s = await s3Session('chk s3 anonymous', anon.endpoint, { bucket: 'public', auth: { method: 'anonymous', accessKeyId: '' }, ownSecret: false });
      const ca = await connect(s);
      const root = await bridge('sftp:list', ca.sftpId, '/');
      await t.check(root.some((e) => e.name === 'readme.txt'), `S-14: the bucket lists anonymously (${root.map((e) => e.name).join(', ')})`);
      const down = join(work, 'anon');
      mkdirSync(down);
      const last = await transfer(() => bridge('sftp:download', ca.sftpId, ['/readme.txt'], down, { conflict: 'overwrite' }));
      await t.check(last.state === 'done' && readFileSync(join(down, 'readme.txt'), 'utf8') === README, 'S-14: and downloads');
      await ui.send('conn:close', ca.connId);
    });

    await t.step('signatures', async () => {
      const st = await s3.stats();
      await t.check(st.badSignatures === ownBadSignatures, `no request of the app had a bad signature (${st.badSignatures - ownBadSignatures}; the check's tampered link: ${ownBadSignatures})`);
    });

    /* ---------------------------------------------------------------- the real UI */
    const files_ = filesUi(() => page, ui);
    const { remoteRows } = files_;
    const settleFiles = (opts) => files_.settle(opts);
    async function openFiles(name, opts) {
      await ui.closeTabs();
      await ui.openSession(name);
      return settleFiles(opts);
    }
    const describe = (r) => `${r.state} ${r.dialog?.title ?? ''} ${r.error ?? ''} ${(r.rows ?? []).join(', ')}`;
    /** Right-clicks a remote row (or the empty list) and chooses a menu item; resolves to the clipboard text. */
    async function copyFromMenu(path, label) {
      await ui.send('app:writeClipboard', '');
      const ok = await page.evaluate(
        ([path, label]) => {
          const target = path
            ? document.querySelector(`.fm-pane--remote [role="row"][data-path="${CSS.escape(path)}"]`)
            : document.querySelector('.fm-pane--remote .fm-list');
          if (!target) return 'no target';
          const r = target.getBoundingClientRect();
          target.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.left + 20, clientY: r.bottom - 4, button: 2 }));
          return label;
        },
        [path, label]
      );
      if (ok !== label) return `(${ok})`;
      await sleep(300);
      const clicked = await page.evaluate((label) => {
        const item = [...document.querySelectorAll('[role="menuitem"]')].find((e) => e.textContent.trim() === label);
        item?.click();
        return !!item;
      }, label);
      if (!clicked) return `(no menu item "${label}")`;
      await sleep(300);
      return bridge('app:readClipboard');
    }

    await t.step('S-05 Copy s3:// path', async () => {
      let r = await openFiles('chk s3');
      await t.check(r.state === 'listed' && r.rows.includes('/demo'), 'S-05: the S3 tab lists the buckets', describe(r));
      await page.evaluate(() => document.querySelector('.fm-pane--remote [role="row"][data-path="/demo"]')?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })));
      const inBucket = await t.waitFor('S-05: the bucket opens', async () => (await remoteRows()).includes('/demo/readme.txt'), 10000);
      if (!inBucket) return;
      await t.check((await copyFromMenu('/demo/readme.txt', 'Copy s3:// path')) === 's3://demo/readme.txt', 'S-05: a file: s3://demo/readme.txt');
      await t.check((await copyFromMenu('/demo/docs', 'Copy s3:// path')) === 's3://demo/docs/', 'S-05: a folder ends in /: s3://demo/docs/');
      await t.check((await copyFromMenu(null, 'Copy current s3:// path')) === 's3://demo/', 'S-05: the current folder: s3://demo/');
    });

    await t.step('S-13 https with a self-signed certificate', async () => {
      const port = await freePort();
      let tls = track(await startS3Server({ tls: true, port, demo: true }));
      await s3Session('chk s3 tls', tls.endpoint);
      await sleep(600);
      let r = await openFiles('chk s3 tls');
      await t.check(r.state === 'listed' && r.accepted === 1, 'S-13: the certificate is asked about once, accepted and saved; the tab lists', describe(r));
      r = await openFiles('chk s3 tls');
      await t.check(r.state === 'listed' && r.accepted === 0, 'S-13: the next time it is not asked', describe(r));
      const entry = (await bridge('knownHosts:list')).find((h) => h.port === port);
      await t.check(!!entry, 'S-13: Settings › Known hosts has the entry');
      await ui.closeTabs();
      await tls.stop();
      servers.delete(tls);
      for (let i = 0; i < 20; i++) {
        try {
          tls = track(await startS3Server({ tls: true, port, demo: true }));  // a new certificate
          break;
        } catch (e) {
          if (i === 19) throw e;
          await sleep(500);
        }
      }
      r = await openFiles('chk s3 tls', { acceptUnknown: false });
      await t.check(r.state === 'dialog' && r.dialog.title === 'Certificate changed: potential security breach', 'S-13: a new certificate is asked about, as a changed one', describe(r));
      await ui.clickDialogButton('Certificate changed: potential security breach', 'Cancel');
      r = await settleFiles({ ms: 10000 });
      await t.check(r.state === 'error', 'S-13: Cancel does not connect', describe(r));
      await ui.closeTabs();
      if (entry) {
        await bridge('knownHosts:remove', [entry.id]);
        await t.check(!(await bridge('knownHosts:list')).some((h) => h.port === port), 'S-13: the entry can be removed');
      }
      await tls.stop();
      servers.delete(tls);
    });

    await t.step('S-18 an s3:// link on the command line', async () => {
      await ui.closeTabs();
      Object.assign(env, {
        AWS_ACCESS_KEY_ID: KEY,
        AWS_SECRET_ACCESS_KEY: SECRET,
        AWS_ENDPOINT_URL_S3: s3.endpoint,
        AWS_REGION: 'us-east-1'
      });
      for (const [k, v] of Object.entries(env)) process.env[k] = v;
      ({ page, bridge } = await ctx.restart({ args: ['s3://demo/docs'] }));
      const dialog = await t.waitFor('S-18: the link asks first', () => ui.dialog('Open a link?'), 15000);
      await t.check(!!dialog?.text.includes('s3://demo/docs'), 'S-18: the question names s3://demo/docs', dialog?.text);
      await ui.clickDialogButton('Open a link?', 'Connect');
      const r = await settleFiles();
      await t.check(r.state === 'listed' && r.rows.some((p) => p.endsWith('/guide.md')), 'S-18: the tab opens in the folder (guide.md)', describe(r));
    });
  } finally {
    for (const k of Object.keys(env)) delete process.env[k];
    if (clipboard !== null) await ui.send('app:writeClipboard', clipboard).catch(() => undefined);
    for (const s of servers) await s.stop().catch(() => undefined);
    rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
  }
  t.done();
}
