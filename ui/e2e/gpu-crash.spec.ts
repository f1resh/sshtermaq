/**
 * The terminals after a crash of the graphics process. With the default WebGL renderer, terminals of the same font and
 * colours share one atlas of drawn characters (canvases outside the page), which is lost in such a crash. The tests play
 * it by emptying those canvases and taking the WebGL contexts away and back. The text is on a canvas, so they look at
 * screenshots: how many pixels differ from the background ("ink").
 */
import { expect, test } from './fixtures';
import { openPalette, sessionItem, sessionTabs, tabMenu } from './helpers';
import type { Locator, Page } from '@playwright/test';

type Recorder = { __canvases2d: Set<HTMLCanvasElement> };

/** A terminal full of text has many thousands; the cursor alone, about 150. */
const SOME_TEXT = 1000;

/** The terminals on screen (those of other tabs are hidden). */
const screens = (page: Page) => page.locator('.xterm-screen:visible');

async function ink(screen: Locator): Promise<number> {
  const png = (await screen.screenshot()).toString('base64');
  return screen.page().evaluate(async (data) => {
    const image = new Image();
    image.src = `data:image/png;base64,${data}`;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = image.width;
    canvas.height = image.height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
    ctx.drawImage(image, 0, 0);
    const { data: px } = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const last = px.length - 4;  // the bottom right corner: background
    let n = 0;
    for (let i = 0; i < px.length; i += 4)
      if (Math.abs(px[i] - px[last]) + Math.abs(px[i + 1] - px[last + 1]) + Math.abs(px[i + 2] - px[last + 2]) > 60) n++;
    return n;
  }, png);
}

/** Waits until the terminal shows text and nothing more arrives; returns its ink. */
async function settledInk(screen: Locator): Promise<number> {
  let now = 0;
  await expect
    .poll(
      async () => {
        const before = now;
        now = await ink(screen);
        return now > SOME_TEXT && Math.abs(now - before) < 300;  // the cursor blinks
      },
      { intervals: [400], timeout: 15_000 }
    )
    .toBe(true);
  return now;
}

const usesGpu = (screen: Locator) => expect(screen.locator('canvas').first()).toBeAttached();

/** Empties the atlas of drawn characters, as a crash of the graphics process does. */
async function loseAtlas(page: Page): Promise<void> {
  const emptied = await page.evaluate(() => {
    const atlas = [...(globalThis as unknown as Recorder).__canvases2d].filter((c) => !c.isConnected && c.width >= 512);
    for (const c of atlas) c.getContext('2d')!.clearRect(0, 0, c.width, c.height);
    return atlas.length;
  });
  expect(emptied, 'the atlas was found').toBeGreaterThan(0);
}

/** The whole crash: the atlas is lost, and every terminal loses its WebGL context and gets it back. */
async function crashGraphics(page: Page): Promise<void> {
  await loseAtlas(page);
  const contexts = await page.evaluate(async () => {
    const lost = [...document.querySelectorAll<HTMLCanvasElement>('.xterm-screen canvas')].flatMap((canvas) => {
      const ext = canvas.getContext('webgl2')?.getExtension('WEBGL_lose_context');
      return ext ? [{ canvas, ext }] : [];
    });
    const all = (event: string) => Promise.all(lost.map(({ canvas }) => new Promise((done) => canvas.addEventListener(event, done, { once: true }))));
    const gone = all('webglcontextlost');
    for (const { ext } of lost) ext.loseContext();
    await gone;
    await new Promise((done) => setTimeout(done));  // it can be given back only after the event
    const back = all('webglcontextrestored');
    for (const { ext } of lost) ext.restoreContext();
    await back;
    return lost.length;
  });
  expect(contexts, 'terminals with a WebGL context').toBeGreaterThan(0);
}

test.describe('a crash of the graphics process', () => {
  test.beforeEach(async ({ app }) => {
    // Remember every canvas drawn on in 2D: the atlas is never part of the page.
    await app.addInitScript(() => {
      const seen = ((globalThis as unknown as Recorder).__canvases2d = new Set());
      const original = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, ...args: unknown[]) {
        if (args[0] === '2d') seen.add(this);
        return (original as (...a: unknown[]) => unknown).apply(this, args);
      } as typeof original;
    });
    await app.reload();
    await expect(app.getByRole('tree', { name: 'Sessions' })).toBeVisible({ timeout: 15_000 });
    await sessionItem(app, 'web-01').dblclick();
    await expect(screens(app)).toHaveCount(1);
    await usesGpu(screens(app));
  });

  test('every terminal shows its text again, and so does a new one', async ({ app }) => {
    await tabMenu(app, /^Split right/);
    await expect(screens(app)).toHaveCount(2);
    const before = [await settledInk(screens(app).nth(0)), await settledInk(screens(app).nth(1))];

    await crashGraphics(app);
    for (const i of [0, 1]) await expect.poll(() => ink(screens(app).nth(i)), { message: `pane ${i + 1}` }).toBeGreaterThan(before[i] * 0.8);
    for (const i of [0, 1]) await usesGpu(screens(app).nth(i));   // not by falling back to the DOM renderer

    await sessionItem(app, 'web-01').dblclick();
    await expect(sessionTabs(app)).toHaveCount(2);
    await expect(screens(app)).toHaveCount(1);
    await settledInk(screens(app));
    await usesGpu(screens(app));
  });

  test('"Reset terminal" brings the text back when the characters are damaged without a notice', async ({ app, os }) => {
    const resetAndPrompt = async () => {
      const palette = await openPalette(app, os);
      await app.keyboard.type('reset terminal');
      await expect(palette.getByRole('option', { name: /Reset terminal/ })).toBeVisible();
      await app.keyboard.press('Enter');
      await expect(palette).toBeHidden();
      await screens(app).click();   // the palette doesn't give the keyboard back to the terminal
      await expect(app.locator('.xterm-helper-textarea:focus')).toHaveCount(1);
      await app.keyboard.press('Enter');   // the reset cleared the screen: a new prompt
    };
    await settledInk(screens(app));
    await resetAndPrompt();
    await app.waitForTimeout(500);
    const prompt = await ink(screens(app));   // a healthy terminal with only a prompt

    await loseAtlas(app);
    await sessionItem(app, 'web-01').dblclick();   // a new terminal takes over the empty atlas
    await expect(sessionTabs(app)).toHaveCount(2);
    await expect(screens(app)).toHaveCount(1);
    await app.waitForTimeout(1500);
    expect(await ink(screens(app)), 'no text: the damage is played').toBeLessThan(SOME_TEXT);

    await resetAndPrompt();
    await expect.poll(() => ink(screens(app))).toBeGreaterThan(prompt * 0.6);
    await sessionTabs(app).first().click();   // the other terminal shared the atlas
    await expect.poll(() => ink(screens(app))).toBeGreaterThan(prompt * 0.6);
    await usesGpu(screens(app));
  });
});
