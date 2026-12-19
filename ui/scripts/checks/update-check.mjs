/**
 * Real-app check of the version check, the same on Windows and macOS (steps for ../app.mjs):
 *
 *   node scripts/app.mjs --steps scripts/checks/update-check.mjs           (Windows: build\vs\Debug\SSHTermaq.exe)
 *   node scripts/app.mjs --steps scripts/checks/update-check.mjs           (macOS: the Debug build in build/mac-*)
 *
 * Cases U-02, U-04, U-05, U-07 and U-08 of the 1.2.0 manual tests (docs/notes/release/v1.2.0/v1.2.0-manual-tests.xlsx), with real
 * restarts on one data folder:
 * - U-02: a dot on the sidebar's Settings button; it opens Settings at About, which has its dot and the notice;
 * - U-04: "Remind me tomorrow" hides the chip and the dot, also after a restart (About still names the version);
 * - U-05: "Skip this version" hides them, also after a restart; About says it was skipped;
 * - U-07: turning "Check for new versions" off hides the chip and both dots at once; on again brings them back;
 * - U-08: started with --no-update-check: no chip; About says checks are off for this run.
 * It never asks GitHub: before each start the data folder's state.json gets a check made just now that found 9.9.9,
 * so no check is due (a check would write "Version check" to the app log, which is read before each restart).
 * Prints "PASS" / "FAIL" lines and throws on the first failure (so app.mjs exits non-zero). Screenshots go next to --out.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const options = { updateCheck: true };

const VERSION = '9.9.9';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** A check made just now that found 9.9.9; the other keys of state.json (window placement, …) stay. */
function seed(dataDir) {
  const file = join(dataDir, 'state.json');
  let state = {};
  try {
    state = JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    /* no state yet */
  }
  state.updateCheck = { lastCheck: Date.now(), latest: { version: VERSION, url: `https://github.com/f1resh/sshtermaq/releases/tag/${VERSION}` } };
  writeFileSync(file, JSON.stringify(state));
}

export function prepare({ dataDir }) {
  seed(dataDir);
}

export default async function updateCheck(firstPage, { dataDir, bridge, out, restart }) {
  let page = firstPage;
  const current = (await bridge('app:info')).version;
  console.log(`app version ${current}, offered ${VERSION}`);

  const shot = (name) => page.screenshot({ path: out.replace(/\.png$/, `-${name}.png`) });
  const pass = (what) => console.log(`PASS  ${what}`);
  const fail = async (what) => {
    await shot('failed');
    console.log(`FAIL  ${what}`);
    throw new Error(what);
  };
  async function waitFor(what, test, ms = 10000) {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) {
      if (await test()) return pass(what);
      await sleep(200);
    }
    await fail(what);
  }
  /** Stays true for the whole time (a check that might still show something only after the 5 s first-check delay). */
  async function stays(what, test, ms = 6500) {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) {
      if (!(await test())) await fail(what);
      await sleep(250);
    }
    pass(what);
  }

  // What the page shows, read in the DOM (both drivers).
  const ui = () =>
    page.evaluate(() => {
      const chip = document.querySelector('.titlebar__update');
      const settings = [...document.querySelectorAll('.sidebar__footer-btn')].find((b) => b.textContent.includes('Settings'));
      const dialog = document.querySelector('[role="dialog"]');
      const aboutNav = dialog && [...dialog.querySelectorAll('.dlg-nav__item')].find((b) => b.textContent.trim().startsWith('About'));
      const updates = dialog?.querySelector('section[aria-label="Updates"]');
      return {
        chip: chip?.getAttribute('aria-label') ?? null,
        settingsDot: !!settings?.querySelector('.update-dot'),
        dialog: !!dialog,
        aboutOpen: aboutNav?.getAttribute('aria-current') === 'page',
        aboutDot: !!aboutNav?.querySelector('.update-dot'),
        updates: updates?.textContent ?? null,
        skipButton: !!updates && [...updates.querySelectorAll('button')].some((b) => b.textContent.trim() === 'Skip this version'),
        switchOn: updates?.querySelector('input[role="switch"]')?.checked ?? null
      };
    });
  const click = (js) => page.evaluate(js);
  const clickChip = () => click(() => document.querySelector('.titlebar__update')?.click());
  const clickMenuItem = (label) =>
    page.evaluate((l) => {
      const item = [...document.querySelectorAll('[role="menuitem"]')].find((e) => e.textContent.trim().startsWith(l));
      item?.click();
      return !!item;
    }, label);
  const clickSettings = () =>
    click(() => [...document.querySelectorAll('.sidebar__footer-btn')].find((b) => b.textContent.includes('Settings'))?.click());
  const clickAboutNav = () =>
    click(() => [...document.querySelectorAll('[role="dialog"] .dlg-nav__item')].find((b) => b.textContent.trim().startsWith('About'))?.click());
  async function openAbout() {
    await clickSettings();
    await waitFor('Settings opens', async () => (await ui()).dialog);
    if (!(await ui()).aboutOpen) await clickAboutNav();
    await waitFor('Settings › About shows the Updates section', async () => {
      const u = await ui();
      return u.aboutOpen && u.updates !== null;
    });
  }
  async function closeDialog() {
    await page.keyboard.press('Escape');
    await waitFor('Settings closes', async () => !(await ui()).dialog);
  }
  const chipText = `SSHTermaq ${VERSION} is available (you have ${current})`;
  const notice = `SSHTermaq ${VERSION} is available (you have ${current}).`;
  const chipShown = async () => (await ui()).chip === chipText;
  const nothingShown = async () => {
    const u = await ui();
    return u.chip === null && !u.settingsDot;
  };

  /** No request to GitHub in the run that is ending (the log is rotated at each start). */
  function noCheckLogged(run) {
    const log = join(dataDir, 'logs', 'sshtermaq.log');
    const text = existsSync(log) ? readFileSync(log, 'utf8') : '';
    if (/Version check/.test(text)) throw new Error(`the app asked GitHub in run "${run}" (the app log has a "Version check" line)`);
  }
  async function again(run, { reseed = false, args } = {}) {
    noCheckLogged(run);
    ({ page } = await restart({ before: reseed ? () => seed(dataDir) : undefined, args }));
  }

  // The seeded check is offered.
  await waitFor(`the chip offers ${VERSION}`, chipShown);
  await shot('chip');

  // U-02: the dots.
  if (!(await ui()).settingsDot) await fail('U-02: a dot on the Settings button');
  pass('U-02: a dot on the Settings button');
  await clickSettings();
  await waitFor('U-02: Settings opens at About, which has its dot and the notice', async () => {
    const u = await ui();
    return u.aboutOpen && u.aboutDot && !!u.updates?.includes(notice);
  });
  await shot('about');
  await closeDialog();

  // U-04: Remind me tomorrow, also after a restart.
  await clickChip();
  await sleep(300);
  if (!(await clickMenuItem('Remind me tomorrow'))) await fail('U-04: the chip menu has "Remind me tomorrow"');
  await waitFor('U-04: "Remind me tomorrow" hides the chip and the dot', nothingShown, 3000);
  // The chip goes before the choice is on disk, and a restart here kills the app: wait until it is saved.
  await waitFor('U-04: the choice is saved', async () => !!(await bridge('app:getState', 'updateCheck'))?.remindAfter);
  await again('remind me tomorrow');
  await stays('U-04: after a restart the chip and the dot stay hidden', nothingShown);
  await openAbout();
  if (!(await ui()).updates.includes(notice)) await fail('U-04: About still names the version (the saved state was read)');
  pass('U-04: About still names the version (the saved state was read)');
  await closeDialog();

  // U-05: Skip this version, also after a restart.
  await again('after remind', { reseed: true });
  await waitFor('U-05: a new seed offers it again', chipShown);
  await clickChip();
  await sleep(300);
  if (!(await clickMenuItem('Skip this version'))) await fail('U-05: the chip menu has "Skip this version"');
  await waitFor('U-05: "Skip this version" hides the chip and the dot', nothingShown, 3000);
  await openAbout();
  {
    const u = await ui();
    if (!u.updates.includes('You chose to skip this version.') || u.skipButton) await fail('U-05: About says "You chose to skip this version." and has no Skip button');
    pass('U-05: About says "You chose to skip this version." and has no Skip button');
  }
  await closeDialog();
  await again('skip this version');
  await stays('U-05: after a restart the chip and the dot stay hidden', nothingShown);

  // U-07: the setting off hides everything at once; on brings it back.
  await again('after skip', { reseed: true });
  await waitFor('U-07: a new seed offers it again', chipShown);
  await clickSettings();
  await waitFor('U-07: Settings opens at About, check on', async () => {
    const u = await ui();
    return u.aboutOpen && u.switchOn === true;
  });
  await click(() => document.querySelector('[role="dialog"] section[aria-label="Updates"] input[role="switch"]')?.click());
  await waitFor(
    'U-07: turned off: the chip and both dots go at once',
    async () => {
      const u = await ui();
      return u.switchOn === false && u.chip === null && !u.settingsDot && !u.aboutDot;
    },
    1000
  );
  await shot('check-off');
  await click(() => document.querySelector('[role="dialog"] section[aria-label="Updates"] input[role="switch"]')?.click());
  await waitFor(
    'U-07: on again: the chip and both dots come back',
    async () => {
      const u = await ui();
      return u.switchOn === true && u.chip === chipText && u.settingsDot && u.aboutDot;
    },
    1000
  );
  await closeDialog();

  // U-08: --no-update-check.
  await again('setting off and on', { reseed: true, args: ['--no-update-check'] });
  await stays('U-08: with --no-update-check no chip and no dot', nothingShown);
  await openAbout();
  if (!(await ui()).updates.includes('Version checks are off for this run (--no-update-check).')) await fail('U-08: About says checks are off for this run');
  pass('U-08: About says checks are off for this run');
  await shot('no-update-check');
  await closeDialog();
  noCheckLogged('--no-update-check');
  pass('no request to GitHub in any run');
}
