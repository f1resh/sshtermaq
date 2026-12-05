/**
 * Real-app check of S3 sessions against real AWS, anonymously: public buckets of the AWS Open Data program, so no
 * account and no keys are needed (steps for ../app.mjs), the same on Windows and macOS. Needs the internet; it is
 * not part of the other checks, because AWS or the datasets can change. Run it before a release:
 *
 *   node scripts/app.mjs --steps scripts/checks/s3-aws.mjs --out ../artifacts/check.png
 *
 * It complements ./s3.mjs, which runs against the fake S3 service (written by us from the S3 documentation): here the
 * same code meets AWS itself.
 * - noaa-ghcn-pds (us-east-1): the bucket's top listed as AWS lists it; size and time as HEAD gives them; two
 *   downloads, one of them in parallel 8 MB ranges, compared by SHA-256 with what Node fetches itself; the bucket
 *   opened from the sidebar lists in a file manager tab;
 * - noaa-hrrr-bdp-pds (us-east-1): hrrr.20230101/conus/, a folder of about 4,400 files over 5 pages of AWS's listing,
 *   listed in full;
 * - sentinel-cogs (us-west-2), opened with us-east-1 set: the app follows the bucket to its own region;
 * - a bucket that does not exist: a readable error.
 * Reads only; nothing is written to AWS. Expected listings are fetched by the check itself at run time, so a changed
 * dataset fails only if the app and AWS disagree. The AWS_* variables of the environment the check runs in should
 * not point S3 elsewhere (AWS_ENDPOINT_URL[_S3]).
 *
 * Prints PASS / FAIL lines, goes on after a failure and exits non-zero at the end when one failed. Downloads about
 * 25 MB.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { backend, checker, filesUi, installRecorder, realUi, sleep } from './lib/realApp.mjs';

const NOAA = { bucket: 'noaa-ghcn-pds', region: 'us-east-1' };
const HRRR = { bucket: 'noaa-hrrr-bdp-pds', region: 'us-east-1', folder: 'hrrr.20230101/conus/' };
const SENTINEL = { bucket: 'sentinel-cogs', region: 'us-west-2', top: 'sentinel-s2-l2a-cogs' };

const objectUrl = (b, key) => `https://${b.bucket}.s3.${b.region}.amazonaws.com/${key.split('/').map(encodeURIComponent).join('/')}`;

/** AWS's own listing of one folder (every page): the names of its files and subfolders. */
async function awsList(b, prefix) {
  const files = [];
  const folders = [];
  let token = '';
  for (let page = 0; page < 50; page++) {
    const u = `https://${b.bucket}.s3.${b.region}.amazonaws.com/?list-type=2&delimiter=%2F&prefix=${encodeURIComponent(prefix)}${token ? `&continuation-token=${encodeURIComponent(token)}` : ''}`;
    const r = await fetch(u);
    const xml = await r.text();
    if (r.status !== 200) throw new Error(`AWS answered ${r.status} for ${u}`);
    const unescape = (x) => x.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'");
    for (const m of xml.matchAll(/<Contents>[\s\S]*?<Key>([^<]*)<\/Key>[\s\S]*?<\/Contents>/g)) {
      const name = unescape(m[1]).slice(prefix.length);
      if (name) files.push(name);  // "folder/" itself, when it is an object, is not a file of the folder
    }
    for (const m of xml.matchAll(/<CommonPrefixes>\s*<Prefix>([^<]*)<\/Prefix>/g)) folders.push(unescape(m[1]).slice(prefix.length).replace(/\/$/, ''));
    token = /<IsTruncated>true<\/IsTruncated>/.test(xml) ? (/<NextContinuationToken>([^<]*)</.exec(xml)?.[1] ?? '') : '';
    if (!token) return { files, folders, pages: page + 1 };
  }
  throw new Error('too many pages');
}

export default async function s3AwsCheck(firstPage, ctx) {
  const page = firstPage;
  const bridge = ctx.bridge;
  const t = checker(() => page, ctx.out);
  const ui = realUi(() => page);
  const files = filesUi(() => page, ui);
  const work = mkdtempSync(join(tmpdir(), 'sshtermaq-aws-'));
  const sha = (buf) => createHash('sha256').update(buf).digest('hex');

  try {
    for (const k of ['AWS_ENDPOINT_URL', 'AWS_ENDPOINT_URL_S3'])
      if (process.env[k]) console.log(`note: ${k} is set (${process.env[k]}); the sessions here name no endpoint, so it would send them there`);
    const reachable = await fetch(objectUrl(NOAA, 'readme.txt'), { method: 'HEAD' }).then((r) => r.status === 200, () => false);
    if (!(await t.check(reachable, `AWS is reachable (${NOAA.bucket} answers anonymously)`))) return;

    await bridge('settings:update', { behavior: { confirmCloseConnected: false, reconnect: 'off' } });
    let n = 0;
    async function awsSession(name, bucket, region) {
      const s = {
        id: `check-aws-${++n}`,
        name,
        folder: '',
        protocol: 's3',
        host: '',
        port: 0,
        username: '',
        openAs: 'files',
        s3: { preset: 'aws', endpoint: '', region, addressing: 'auto', bucket, startPath: '', auth: { method: 'anonymous', accessKeyId: '', loginId: '', profile: '' }, systemProxy: true }
      };
      await bridge('sessions:save', s);
      return s;
    }
    await installRecorder(page);
    const be = backend(ui, () => bridge);
    const names = (entries) => entries.map((e) => e.name).sort();
    const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);

    const noaa = await awsSession('aws noaa (public)', NOAA.bucket, NOAA.region);
    await t.step(`${NOAA.bucket}: the top, a file's details, downloads`, async () => {
      const c = await be.connect(noaa);
      await t.check(c.protocol === 's3', 'an anonymous session connects without a question');
      const listed = await bridge('sftp:list', c.sftpId, '/');
      const want = await awsList(NOAA, '');
      const got = names(listed);
      const expected = [...want.files, ...want.folders].sort();
      await t.check(same(got, expected), `the top lists what AWS lists (${got.length}: ${got.join(', ')})`, `AWS: ${expected.join(', ')}`);
      const folders = listed.filter((e) => e.type === 'dir').map((e) => e.name).sort();
      await t.check(same(folders, [...want.folders].sort()), `the folders are folders (${folders.join(', ')})`);

      const head = await fetch(objectUrl(NOAA, 'readme.txt'), { method: 'HEAD' });
      const st = await bridge('sftp:stat', c.sftpId, '/readme.txt');
      const size = Number(head.headers.get('content-length'));
      const modified = Date.parse(head.headers.get('last-modified'));
      await t.check(st && st.size === size && Math.abs(st.mtime - modified) < 2000, `readme.txt: size and time as AWS gives them (${st?.size} bytes)`, JSON.stringify({ st, size, modified }));
      const inList = listed.find((e) => e.name === 'readme.txt');
      await t.check(inList && inList.size === size && Math.abs(inList.mtime - modified) < 2000, "readme.txt in the folder's listing: the same size and time");

      const down = join(work, 'noaa');
      mkdirSync(down);
      const pick = ['readme.txt', 'ghcnd-stations.txt'];
      const last = await be.transfer(() => bridge('sftp:download', c.sftpId, pick.map((x) => `/${x}`), down, { conflict: 'overwrite' }), 180000);
      await t.check(last.state === 'done', `two downloads finished (${last.state} ${last.error ?? ''})`);
      for (const name of pick) {
        const theirs = Buffer.from(await (await fetch(objectUrl(NOAA, name))).arrayBuffer());
        const ours = existsSync(join(down, name)) ? readFileSync(join(down, name)) : Buffer.alloc(0);
        await t.check(ours.length === theirs.length && sha(ours) === sha(theirs), `${name} (${theirs.length} bytes${theirs.length > 8 << 20 ? ', in 8 MB ranges' : ''}) is what AWS serves (SHA-256)`);
      }
      await be.close(c);
    });

    await t.step(`${HRRR.bucket}: a folder over several pages`, async () => {
      const s = await awsSession('aws hrrr (public)', HRRR.bucket, HRRR.region);
      const c = await be.connect(s);
      const t0 = Date.now();
      const listed = await bridge('sftp:list', c.sftpId, `/${HRRR.folder.replace(/\/$/, '')}`);
      const ms = Date.now() - t0;
      const want = await awsList(HRRR, HRRR.folder);
      const got = names(listed);
      const expected = [...want.files, ...want.folders].sort();
      await t.check(
        want.pages > 1 && same(got, expected),
        `${HRRR.folder}: all ${expected.length} entries over AWS's ${want.pages} pages (the app listed ${got.length} in ${ms} ms)`,
        `missing: ${expected.filter((x) => !got.includes(x)).slice(0, 5).join(', ')}; extra: ${got.filter((x) => !expected.includes(x)).slice(0, 5).join(', ')}`
      );
      // A folder to show is AWS's listing alone (no request per file for the original times; it took 76 s before).
      await t.check(ms < 20000, `and quickly: ${ms} ms for ${want.pages} pages (under 20 s)`);
      await be.close(c);
    });

    await t.step(`${SENTINEL.bucket}: a bucket in another region`, async () => {
      const s = await awsSession('aws sentinel (other region)', SENTINEL.bucket, 'us-east-1');
      const c = await be.connect(s);
      const listed = await bridge('sftp:list', c.sftpId, '/');
      await t.check(listed.some((e) => e.name === SENTINEL.top), `opened with us-east-1, the app follows the bucket to ${SENTINEL.region} and lists it (${names(listed).join(', ')})`);
      await be.close(c);
    });

    await t.step('a bucket that does not exist', async () => {
      const missing = `sshtermaq-check-no-such-bucket-${Math.random().toString(36).slice(2, 10)}`;
      const s = await awsSession('aws missing bucket', missing, 'us-east-1');
      let error = '';
      try {
        const c = await be.connect(s);
        await bridge('sftp:list', c.sftpId, '/');
        await be.close(c);
      } catch (e) {
        error = e.message;
      }
      await t.check(/does not exist/.test(error), `a readable error (${error})`);
    });

    await t.step('a file manager tab from the sidebar', async () => {
      await sleep(600);
      await ui.closeTabs();
      await ui.openSession('aws noaa (public)');
      const r = await files.settle({ ms: 30000 });
      await t.check(r.state === 'listed' && r.rows.includes('/readme.txt') && r.rows.includes('/csv'), 'the bucket lists in a file manager tab', `${r.state} ${r.error ?? ''} ${(r.rows ?? []).join(', ')}`);
      await ui.closeTabs();
    });
  } finally {
    rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
  }
  t.done();
}
