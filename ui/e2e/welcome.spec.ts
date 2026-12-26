import { expect, test } from './fixtures';

test.describe('welcome screen and window', () => {
  test('lists the recent sessions and quick connect', async ({ app }) => {
    const main = app.getByRole('main');
    await expect(main.getByRole('heading', { name: 'SSHTermaq', level: 1 })).toBeVisible();
    await expect(main.getByRole('heading', { name: 'Recent sessions' })).toBeVisible();
    for (const name of ['web-01', 'db-primary', 'router', 'Console COM3'])
      await expect(main.getByRole('button', { name: new RegExp(`^${name}\\b`) })).toBeVisible();
    await expect(main.getByRole('button', { name: 'Connect' })).toBeDisabled();
  });

  test('S3 is named, a recent S3 session says where it goes, and s3:// opens the storage', async ({ app }) => {
    const main = app.getByRole('main');
    await expect(main.getByText(/^SSH, SFTP, S3 storage, Telnet/)).toBeVisible();
    await expect(main.getByRole('button', { name: /^media \(S3\)/ })).toContainText('all buckets · AWS');
    const input = main.getByRole('textbox').first();
    expect(await input.getAttribute('placeholder')).toContain('s3://bucket/folder');
    // The whole hint fits the field in a 1280-wide window.
    await app.setViewportSize({ width: 1280, height: 800 });
    const [text, room] = await input.evaluate((el: HTMLInputElement) => {
      const css = getComputedStyle(el);
      const ctx = document.createElement('canvas').getContext('2d')!;
      ctx.font = css.font;
      return [ctx.measureText(el.placeholder).width, el.clientWidth - parseFloat(css.paddingLeft) - parseFloat(css.paddingRight)];
    });
    expect(text).toBeLessThanOrEqual(room);
    await input.fill('s3://photos-2026/january');
    await main.getByRole('button', { name: 'Connect' }).click();
    await expect(app.locator('.fm-badge--s3')).toBeVisible();
  });

  test('quick connect shows the serial example of the system', async ({ app, os }) => {
    const input = app.getByRole('main').getByRole('textbox').first();
    const placeholder = await input.getAttribute('placeholder');
    if (os === 'darwin') {
      expect(placeholder).toContain('/dev/cu.');
      expect(placeholder).not.toContain('COM3');
    } else {
      expect(placeholder).toContain('serial://COM3');
    }
  });

  test('title bar: caption buttons and app menu on Windows, none on macOS', async ({ app, os }) => {
    const banner = app.getByRole('banner');
    const windowButtons = [
      banner.getByRole('button', { name: 'Minimize' }),
      banner.getByRole('button', { name: 'Maximize' }),
      banner.getByRole('button', { name: 'Close', exact: true }),
      banner.getByRole('button', { name: 'Application menu' })
    ];
    for (const button of windowButtons) {
      if (os === 'darwin') await expect(button).toHaveCount(0);   // traffic lights and the menu bar are native
      else await expect(button).toBeVisible();
    }
    if (os === 'darwin') return;
    await banner.getByRole('button', { name: 'Application menu' }).click();
    await expect(app.getByRole('menuitem', { name: /^Command palette/ })).toBeVisible();
    await expect(app.getByRole('menuitem', { name: /sidebar|snippets/i })).toHaveCount(0);   // shown by their own buttons
  });

  test('the sidebar can be hidden and shown again', async ({ app }) => {
    const toggle = app.getByRole('button', { name: /session sidebar/ });
    const sidebar = app.getByRole('complementary', { name: 'Saved sessions' });
    await toggle.click();
    await expect(sidebar).toBeHidden();
    await app.getByRole('button', { name: /session sidebar/ }).click();
    await expect(sidebar).toBeVisible();
  });
});
