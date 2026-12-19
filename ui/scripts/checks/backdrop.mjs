/**
 * Real-app check of the Mica / Acrylic window backdrops (Windows 11 22H2 and later; steps for ../app.mjs):
 *
 *   node scripts/app.mjs --steps scripts/checks/backdrop.mjs --out ../artifacts/backdrop.png
 *
 * A page screenshot doesn't contain the backdrop, so lib/window.ps1 captures the window's area of the screen: leave the
 * PC alone while it runs (about a minute; the window stays on top). For Solid, Mica and Acrylic, with a dark and a
 * light app theme, normal and maximized, it checks:
 * - the DWM backdrop type and the dark / light frame follow the settings, whatever Windows' own mode is;
 * - the title bar and the sidebar are dark with a dark theme and light with a light one, without patches;
 * - WS_SYSMENU is off exactly while a backdrop shows (otherwise Windows draws its buttons under the app's);
 * - the window menu still opens (Alt+Space, taskbar), and minimize / maximize / restore still work;
 * - full screen and back, and a start with the backdrop already saved.
 * By eye, in the screenshots next to --out (<material>-<theme>[-max].png): one set of window buttons, readable text.
 */
import { execFileSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checker, realUi } from './lib/realApp.mjs';

const script = join(dirname(fileURLToPath(import.meta.url)), 'lib/window.ps1');
const TYPES = { none: 1, mica: 2, acrylic: 3 };

export default async function backdropCheck(firstPage, ctx) {
  let page = firstPage;
  let bridge = ctx.bridge;
  const t = checker(() => page, ctx.out);
  const ui = realUi(() => page);
  if (ctx.platform !== 'win32' || !(await bridge('app:info')).backgroundMaterials) {
    console.log('SKIP  this system has no window backdrops');
    return;
  }
  /** Runs window.ps1 commands; the result of the last one. */
  const win = (...steps) => {
    const text = execFileSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script, '-Exe', ctx.exe, '-Do', steps.join(',')], { encoding: 'utf8' });
    return text.trim().split(/\r?\n/).map((l) => JSON.parse(l)).at(-1);
  };
  const shot = (name) => `capture:${ctx.out.replace(/\.png$/, `-${name}.png`)}`;
  const appearance = async (change) => {
    await bridge('settings:update', { appearance: change });
    await page.waitForTimeout(800);
  };
  const look = async (name, material, dark, steps = []) => {
    const r = win(...steps, shot(name));
    const ok = ([min, max]) => (dark ? max < 60 : min > 200) && max - min < 40;
    await t.check(
      r.backdrop === TYPES[material] && r.dark === dark && r.sysmenu === (material === 'none') && ok(r.sidebar) && ok(r.titlebar),
      `${name}: backdrop, ${dark ? 'dark' : 'light'} frame and chrome, one set of buttons`,
      JSON.stringify(r)
    );
  };

  win('place');
  for (const [theme, dark] of [['dark', true], ['light', false]]) {
    for (const material of ['none', 'mica', 'acrylic']) {
      await appearance({ theme, backgroundMaterial: material });
      await look(`${material}-${theme}`, material, dark, ['place']);
      await look(`${material}-${theme}-max`, material, dark, ['maximize']);
      win('restore');
    }
  }

  // Now: Acrylic, light.
  for (const menu of ['altspace', 'taskbar']) {
    const r = win(`menu:${menu}`);
    await t.check(r.menu === true, `the window menu opens (${menu})`, JSON.stringify(r));
  }
  let r = win('syscommand:F030');
  await t.check(r.maximized, 'Maximize from the window menu', JSON.stringify(r));
  r = win('syscommand:F120');
  await t.check(!r.maximized, 'Restore from the window menu', JSON.stringify(r));
  r = win('syscommand:F020');
  await t.check(r.minimized, 'Minimize from the window menu', JSON.stringify(r));
  r = win('restore');
  await t.check(!r.minimized, 'back from the taskbar', JSON.stringify(r));

  await appearance({ theme: 'dark', backgroundMaterial: 'mica' });
  await ui.send('app:toggleFullscreen');
  await page.waitForTimeout(800);
  r = win('state');
  await t.check(r.backdrop === TYPES.none, 'full screen has no backdrop', JSON.stringify(r));
  await ui.send('app:toggleFullscreen');
  await page.waitForTimeout(800);
  await look('mica-dark-after-fullscreen', 'mica', true, ['place']);

  ({ page, bridge } = await ctx.restart());
  await look('mica-dark-start', 'mica', true, ['place']);
  await appearance({ backgroundMaterial: 'none' });
  await look('solid-again', 'none', true);
  t.done();
}
