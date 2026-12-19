/**
 * Every field of the session editor is saved where it belongs: change the fields of some pages, save, compare the
 * stored session with the one before (those values changed, nothing else did), restart and open the editor again.
 * S3 has its own spec (s3.spec.ts); keys and logins from Credentials are in credentials*.spec.ts.
 */
import { expect, test } from './fixtures';
import { editorPage, editSession, mockDialog, sessionItem } from './helpers';
import { applyAll, changed, choose, field, flip, pick, showsAll, stored, storedBy, storedSession, type, type Change } from './forms';
import type { Locator, Page } from '@playwright/test';

type Pages = [page: string, changes: Change[]][];

async function save(dialog: Locator): Promise<void> {
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(dialog).toBeHidden();
}

async function newSession(app: Page): Promise<Locator> {
  await app.getByRole('complementary', { name: 'Saved sessions' }).getByRole('button', { name: 'New', exact: true }).click();
  const dialog = app.getByRole('dialog', { name: 'New session' });
  await expect(dialog).toBeVisible();
  return dialog;
}

/** Applies the pages to a saved session and checks what was stored and what the editor shows after a restart. */
async function editAndCompare(app: Page, name: string, pages: Pages, also: Record<string, unknown> = {}): Promise<void> {
  const before = await storedSession(app, name);
  const dialog = await editSession(app, name);
  for (const [page, changes] of pages) {
    await editorPage(dialog, page);
    await applyAll(dialog, changes);
  }
  await save(dialog);

  const all = pages.flatMap(([, c]) => c);
  const newName = (all.find((c) => c.path === 'name')?.stored as string | undefined) ?? name;
  expect(changed(before, await storedSession(app, newName))).toEqual({ ...storedBy(all), ...also });

  await app.reload();
  await expect(sessionItem(app, newName)).toBeVisible({ timeout: 15_000 });
  const again = await editSession(app, newName);
  for (const [page, changes] of pages) {
    await editorPage(again, page);
    await showsAll(again, changes);
  }
  await again.getByRole('button', { name: 'Cancel' }).click();   // only looked at: no "Discard changes?"
  await expect(again).toBeHidden();
}

test.describe('session editor: every field is saved', () => {
  test('Session, Connection and Proxy', async ({ app }) => {
    await editAndCompare(app, 'web-01', [
      ['Session', [
        type('Name', 'web-edited', 'name'),
        type('Folder', 'Lab/Rack 1', 'folder'),
        pick('Colour', '#3fb950', 'color', '#3fb950'),
        type('Host name or IP address', '10.1.2.3', 'host'),
        type('Port', '2222', 'port', 2222),
        type('Username', 'admin', 'username'),
        pick('Open as', 'File manager', 'openAs', 'files'),
        type({ section: 'Notes' }, 'Rack 1, unit 12', 'notes')
      ]],
      ['Connection', [
        type('Keepalive interval', '45', 'connection.keepaliveSeconds', 45),
        type('Connect timeout', '7', 'connection.connectTimeoutSeconds', 7),
        pick('Internet protocol version', 'IPv6', 'connection.addressFamily', 'ipv6'),
        flip("Disable Nagle's algorithm (TCP_NODELAY)", 'connection.tcpNoDelay', false),
        flip('Enable TCP keepalives (SO_KEEPALIVE)', 'connection.tcpKeepalive', true),
        type('Logical host name', 'web.internal', 'connection.logicalHostname'),
        type('Terminal type (TERM)', 'vt220', 'connection.terminalType'),
        type('Terminal speed', '9600,9600', 'connection.terminalSpeed')
      ]],
      ['Proxy', [
        choose('Connect through', 'SOCKS 5', 'proxy.type', 'socks5'),
        type('Host', 'proxy.example.com', 'proxy.host'),
        type('Port', '1081', 'proxy.port', 1081),
        type('Username', 'proxyuser', 'proxy.username'),
        type('Password', 'proxy-test-value', 'proxy.password'),
        type('Exclude hosts', '*.local, 10.*', 'proxy.excludeHosts'),
        flip('Use the proxy for local addresses', 'proxy.proxyLocalhost', true),
        pick('Resolve host names at the proxy', 'Off', 'proxy.dnsAtProxy', 'off')
      ]]
    ]);
  });

  test('SSH, Authentication and X11', async ({ app, os }) => {
    const key = os === 'darwin' ? '/Users/demo/.ssh/id_ed25519' : 'C:\\Users\\demo\\.ssh\\id_ed25519';
    await editAndCompare(app, 'web-01', [
      ['SSH', [
        type({ section: 'Remote command' }, 'tail -f /var/log/syslog', 'ssh.remoteCommand'),
        flip("Don't start a shell or command at all", 'ssh.noShell', true),
        flip('Allocate a pseudo-terminal', 'ssh.allocatePty', false),
        flip('Enable compression', 'ssh.compression', true),
        pick('File protocol', 'SCP', 'ssh.fileProtocol', 'scp'),
        flip("Open in the terminal's folder", 'ssh.sftpFollowShell', false),
        type('Initial remote folder', '/srv/www', 'ssh.sftpStartPath'),
        type('Initial local folder', '/work/site', 'ssh.localStartPath')
      ]],
      ['Authentication', [
        type({ section: 'Private key' }, key, 'ssh.auth.privateKeyPath'),
        pick({ section: 'Agent' }, 'OpenSSH agent', 'ssh.auth.agent', 'openssh'),
        flip('Allow agent forwarding', 'ssh.auth.agentForwarding', true),
        flip('Try authentication using an SSH agent', 'ssh.auth.tryAgent', false),
        flip('Keyboard-interactive', 'ssh.auth.keyboardInteractive', false),
        flip('Password', 'ssh.auth.password', false),
        flip("Show the server's pre-authentication banner", 'ssh.auth.showBanner', false)
      ]],
      ['X11', [
        flip('Enable X11 forwarding', 'ssh.x11.enabled', true),
        type('X display location', 'localhost:1', 'ssh.x11.display')
      ]]
    ]);
  });

  test('Terminal, Keyboard, Appearance, Translation and Logging', async ({ app }) => {
    await editAndCompare(app, 'web-01', [
      ['Terminal', [
        pick('Local echo', 'On', 'terminal.localEcho', 'on'),
        pick('Local line editing', 'Off', 'terminal.localLineEditing', 'off'),
        flip('Auto wrap mode', 'terminal.autoWrap', false),
        flip('Implicit CR in every LF', 'terminal.implicitCrInLf', true),
        flip('Implicit LF in every CR', 'terminal.implicitLfInCr', true),
        type('Answerback to ^E', 'PuTTY', 'terminal.answerback'),
        pick({ section: 'Bell' }, 'Sound file', 'terminal.bell', 'sound'),
        type('Sound file', '/sounds/ding.wav', 'terminal.bellSoundPath'),
        type('Scrollback lines', '5000', 'terminal.scrollbackLines', 5000),
        type('Fixed tab title', 'Front door', 'terminal.windowTitle'),
        flip('Allow the server to change the title', 'terminal.allowRemoteTitle', false),
        pick('Close the pane on exit', 'Always', 'terminal.closeOnExit', 'always')
      ]],
      ['Keyboard', [
        pick('Backspace key sends', 'Control-H (8)', 'keyboard.backspace', 'ctrl-h'),
        pick('Home and End keys', 'rxvt', 'keyboard.homeEnd', 'rxvt'),
        choose('Function keys and keypad', 'VT400', 'keyboard.functionKeys', 'vt400'),
        flip('Disable application cursor keys mode', 'keyboard.disableAppCursorKeys', true),
        flip('Disable application keypad mode', 'keyboard.disableAppKeypad', true),
        flip('Control + Alt is AltGr', 'keyboard.ctrlAltIsAltGr', false)
      ]],
      ['Appearance', [
        choose('Font size', '18px', 'appearance.fontSize', 18),
        pick('Cursor shape', 'Underline', 'appearance.cursorStyle', 'underline'),
        pick('Cursor blinks', 'Off', 'appearance.cursorBlink', false),
        pick('Bold text in bright colours', 'On', 'appearance.boldIsBright', true),
        pick({ section: 'Colour scheme' }, 'Dracula', 'appearance.colorScheme', 'dracula')
      ]],
      ['Translation', [
        type('Remote character set', 'KOI8-R', 'translation.charset'),
        flip('Treat CJK ambiguous characters as wide', 'translation.cjkAmbiguousWide', true)
      ]],
      ['Logging', [
        pick({ section: 'Session logging' }, 'All output', 'logging.mode', 'all'),
        type('File name', '&H-&Y.log', 'logging.path'),
        pick('If the file already exists', 'Ask', 'logging.ifExists', 'ask'),
        flip('Flush to disk frequently', 'logging.flush', false),
        flip('Write a header line', 'logging.header', false)
      ]]
    ]);
  });

  test('Appearance goes back to the global settings', async ({ app }) => {
    const before = await storedSession(app, 'web-01');
    let dialog = await editSession(app, 'web-01');
    await editorPage(dialog, 'Appearance');
    await applyAll(dialog, [
      choose('Font size', '18px', '', 18),
      pick('Cursor shape', 'Bar', '', 'bar'),
      pick('Cursor blinks', 'On', '', true),
      pick({ section: 'Colour scheme' }, 'Nord', '', 'nord')
    ]);
    await save(dialog);

    dialog = await editSession(app, 'web-01');
    await editorPage(dialog, 'Appearance');
    await applyAll(dialog, [
      choose('Font size', 'Global (14px)', '', undefined),
      pick('Cursor shape', 'Global', '', undefined),
      pick('Cursor blinks', 'Global (on)', '', undefined)
    ]);
    await dialog.getByRole('button', { name: 'Reset to global' }).click();
    await save(dialog);
    expect(changed(before, await storedSession(app, 'web-01'))).toEqual({});
  });

  test('Telnet', async ({ app }) => {
    await editAndCompare(app, 'router', [
      ['Session', [type('Host name or IP address', 'switch.example.com', 'host'), type('Port', '2323', 'port', 2323)]],
      ['Telnet', [
        pick('Option negotiation mode', 'Passive', 'telnet.passive', true),
        flip('Keyboard sends Telnet special commands', 'telnet.keyboardSendsSpecials', true),
        flip('Return key sends Telnet New Line instead of ^M', 'telnet.returnSendsNewline', false)
      ]]
    ]);
  });

  test('Rlogin: the port follows the protocol', async ({ app }) => {
    await editAndCompare(
      app,
      'raspberrypi',
      [
        ['Session', [pick('Protocol', 'Rlogin', 'protocol', 'rlogin')]],
        ['Rlogin', [type('Local username', 'me', 'rlogin.localUsername'), type('Remote username', 'root', 'username')]]
      ],
      { port: 513 }
    );
  });

  test('Rlogin names the user of this system (Windows / macOS)', async ({ app, os }) => {
    const dialog = await editSession(app, 'raspberrypi');
    await pick('Protocol', 'Rlogin', '', '').apply(dialog);
    await editorPage(dialog, 'Rlogin');
    const [own, other] = os === 'darwin' ? ['macOS', 'Windows'] : ['Windows', 'macOS'];
    const local = field(dialog, 'Local username');
    await expect(local.getByRole('textbox')).toHaveAttribute('placeholder', `(${own} user name)`);
    await expect(local).toContainText(`Empty = your ${own} user name`);
    await expect(dialog).not.toContainText(other);
  });

  test('Serial, with a speed from the list and one typed', async ({ app }) => {
    await editAndCompare(app, 'Console COM3', [
      ['Serial', [
        type('Serial line', 'COM7', 'serial.line'),
        choose('Speed (baud)', '57,600', 'serial.baudRate', 57600),
        pick('Data bits', '7', 'serial.dataBits', 7),
        pick('Stop bits', '2', 'serial.stopBits', 2),
        choose('Parity', 'Even', 'serial.parity', 'even'),
        choose('Flow control', 'RTS/CTS', 'serial.flowControl', 'rtscts')
      ]]
    ]);

    const dialog = await editSession(app, 'Console COM3');
    await editorPage(dialog, 'Serial');
    await dialog.getByRole('combobox', { name: 'Baud rate' }).selectOption({ label: 'Custom…' });
    await dialog.getByRole('spinbutton', { name: 'Custom baud rate' }).fill('250000');
    await save(dialog);
    expect((await storedSession(app, 'Console COM3')).serial.baudRate).toBe(250000);
  });

  test('a new local terminal session: shell, start folder, environment variables', async ({ app, os }) => {
    const mac = os === 'darwin';
    const folder = mac ? '/work' : 'D:\\work';
    const dialog = await newSession(app);
    await applyAll(dialog, [
      type('Name', 'My shell', 'name'),
      pick('Protocol', 'Local', 'protocol', 'local'),
      choose('Shell', mac ? 'bash' : 'Command Prompt', 'local.command', undefined)
    ]);
    await mockDialog(app, 'openDirectory', folder);
    await field(dialog, 'Start folder').getByRole('button', { name: 'Browse…' }).click();
    await expect(field(dialog, 'Start folder').getByRole('textbox')).toHaveValue(folder);

    await editorPage(dialog, 'Connection');
    const name = dialog.getByRole('textbox', { name: 'Variable name' });
    await dialog.getByRole('button', { name: 'Add variable' }).click();
    await name.fill('NOT VALID');
    await expect(dialog.getByText('Name must not contain spaces or "="')).toBeVisible();
    await name.fill('EDITOR');
    await dialog.getByRole('textbox', { name: 'Variable value' }).fill('vim');
    await dialog.getByRole('button', { name: 'Add variable' }).click();
    await name.last().fill('EXTRA');
    await dialog.getByRole('button', { name: 'Remove variable' }).last().click();
    await expect(name).toHaveCount(1);
    await save(dialog);

    await expect(sessionItem(app, 'My shell')).toBeVisible();
    const s = await storedSession(app, 'My shell');
    expect(s.protocol).toBe('local');
    expect(s.local).toEqual({ command: mac ? '/bin/bash -l' : '"C:\\Windows\\System32\\cmd.exe"', startDir: folder, elevated: false });
    expect(s.connection.environment).toEqual([{ name: 'EDITOR', value: 'vim' }]);
  });
});

test.describe('session editor: lists and checks', () => {
  test('tunnels: add, refuse a port used twice, edit, switch off, delete', async ({ app }) => {
    let dialog = await editSession(app, 'web-01');
    await editorPage(dialog, 'Tunnels');
    const rows = dialog.locator('.tunnels .dlg-table__row');   // the table has no roles of its own
    const start = () => dialog.getByRole('button', { name: 'Add forwarding' }).first().click();
    const commit = () => dialog.locator('.tunnel-editor').getByRole('button', { name: 'Add forwarding' }).click();
    const kind = (name: string) => dialog.getByRole('radiogroup', { name: 'Forwarding type' }).getByRole('radio', { name }).click();

    await start();
    await applyAll(dialog, [
      type('Source port', '8080', ''),
      type('Destination host', 'db.internal', ''),
      type('Destination port', '5432', ''),
      type('Description', 'Database', '')
    ]);
    await commit();
    await expect(rows).toHaveCount(1);
    await expect(rows).toContainText('localhost:8080');
    await expect(rows).toContainText('db.internal:5432');

    await start();
    await kind('Dynamic');
    await type('Source port', '8080', '').apply(dialog);
    await commit();
    await expect(dialog.getByText('Port 8080 is already used by another local forwarding')).toBeVisible();
    await type('Source port', '1080', '').apply(dialog);
    await commit();
    await expect(rows).toHaveCount(2);

    await start();
    await kind('Remote');
    await applyAll(dialog, [
      type('Bind address', '0.0.0.0', ''),
      type('Source port', '2222', ''),
      type('Destination port', '22', ''),
      pick('IP version', 'IPv4', '', '')
    ]);
    await commit();
    await expect(rows).toHaveCount(3);

    await rows.nth(1).locator('label.switch').click();
    await flip('Local ports accept connections from other hosts', '', true).apply(dialog);
    await expect(rows.nth(0)).toContainText('*:8080');
    await flip('Remote ports do the same', '', true).apply(dialog);
    await rows.nth(0).getByRole('button', { name: 'Edit forwarding' }).click();
    await type('Destination port', '5433', '').apply(dialog);
    await dialog.locator('.tunnel-editor').getByRole('button', { name: 'Apply' }).click();
    await save(dialog);

    const { ssh } = await storedSession(app, 'web-01');
    expect(ssh.tunnels.map(({ id: _id, ...t }) => t)).toEqual([
      { type: 'local', enabled: true, bindAddress: '', sourcePort: 8080, destHost: 'db.internal', destPort: 5433, addressFamily: 'auto', description: 'Database' },
      { type: 'dynamic', enabled: false, bindAddress: '', sourcePort: 1080, destHost: 'localhost', destPort: 0, addressFamily: 'auto', description: '' },
      { type: 'remote', enabled: true, bindAddress: '0.0.0.0', sourcePort: 2222, destHost: 'localhost', destPort: 22, addressFamily: 'ipv4', description: '' }
    ]);
    expect([ssh.localPortsAcceptAll, ssh.remotePortsAcceptAll]).toEqual([true, true]);

    dialog = await editSession(app, 'web-01');
    await editorPage(dialog, 'Tunnels');
    await expect(rows).toHaveCount(3);
    await rows.nth(1).getByRole('button', { name: 'Delete forwarding' }).click();
    await save(dialog);
    expect((await storedSession(app, 'web-01')).ssh.tunnels.map((t) => t.type)).toEqual(['local', 'remote']);
  });

  test('algorithms: switch one off, change the order, back to the defaults', async ({ app }) => {
    let dialog = await editSession(app, 'web-01');
    await editorPage(dialog, 'Algorithms');
    const ciphers = dialog.locator('.algo', { has: app.getByRole('list', { name: 'Ciphers' }) });
    const chacha = ciphers.getByRole('checkbox', { name: 'Enable chacha20-poly1305@openssh.com' });
    await chacha.uncheck();
    await ciphers.getByRole('button', { name: 'Move aes256-gcm@openssh.com up' }).click();
    await save(dialog);
    const { ssh } = await storedSession(app, 'web-01');
    expect(ssh.ciphers.slice(0, 2)).toEqual(['aes256-gcm@openssh.com', 'aes128-gcm@openssh.com']);
    expect(ssh.ciphers).not.toContain('chacha20-poly1305@openssh.com');
    expect([ssh.kex, ssh.macs, ssh.hostKeyAlgorithms]).toEqual([[], [], []]);   // untouched lists stay "Defaults"

    dialog = await editSession(app, 'web-01');
    await editorPage(dialog, 'Algorithms');
    await expect(chacha).not.toBeChecked();
    await ciphers.getByRole('button', { name: 'Use defaults' }).click();
    await expect(chacha).toBeChecked();
    await save(dialog);
    expect((await storedSession(app, 'web-01')).ssh.ciphers).toEqual([]);
  });

  test('proxy: a jump host from the saved sessions, a Telnet proxy, a local command', async ({ app }) => {
    const jump = (await storedSession(app, 'staging')).id;
    const cases: [name: string, changes: Change[]][] = [
      ['web-01', [
        choose('Connect through', 'SSH jump host', 'proxy.type', 'ssh'),
        choose('Jump through saved session', 'Staging / staging (staging.example.com)', 'proxy.jumpSessionId', jump)
      ]],
      ['web-02', [
        choose('Connect through', 'Telnet', 'proxy.type', 'telnet'),
        type('Host', 'gw.example.com', 'proxy.host'),
        type('Port', '2323', 'proxy.port', 2323),
        type({ section: 'Telnet proxy command' }, 'open %host %port\\n', 'proxy.telnetCommand')
      ]],
      ['db-primary', [
        choose('Connect through', 'Local command', 'proxy.type', 'command'),
        type({ section: 'Local proxy command' }, 'ncat %host %port', 'proxy.localCommand')
      ]]
    ];
    for (const [name, changes] of cases) await editAndCompare(app, name, [['Proxy', changes]], name === 'web-01' ? { 'proxy.port': 22 } : {});
  });

  test("proxy: the first type chosen sets that type's usual port, also after None", async ({ app }) => {
    const dialog = await editSession(app, 'web-01');
    await editorPage(dialog, 'Proxy');
    const port = field(dialog, 'Port').getByRole('spinbutton');
    for (const [kind, expected] of [['SSH jump host', '22'], ['HTTP CONNECT', '3128'], ['Telnet', '23'], ['SOCKS 5', '1080']] as const) {
      await choose('Connect through', kind, '', '').apply(dialog);
      await expect(port).toHaveValue(expected);
      await choose('Connect through', 'None (direct connection)', '', '').apply(dialog);
    }
  });

  test('proxy: the port follows from one type to another, unless it was changed', async ({ app }) => {
    const dialog = await editSession(app, 'web-01');
    await editorPage(dialog, 'Proxy');
    const port = field(dialog, 'Port').getByRole('spinbutton');
    for (const [kind, expected] of [['SOCKS 5', '1080'], ['HTTP CONNECT', '3128'], ['Telnet', '23'], ['SSH jump host', '22']] as const) {
      await choose('Connect through', kind, '', '').apply(dialog);
      await expect(port).toHaveValue(expected);
    }
    await port.fill('2200');
    await choose('Connect through', 'HTTP CONNECT', '', '').apply(dialog);
    await expect(port).toHaveValue('2200');
  });

  test('saved password: set, undo, clear; only Save changes it', async ({ app }) => {
    const { id } = await storedSession(app, 'web-01');
    const has = () =>
      app.evaluate(async (sid) => {
        const module = '/src/bridge/api.ts';
        const { api } = (await import(module)) as typeof import('../src/bridge/api');
        return api.credentials.hasPassword(sid);
      }, id);
    let dialog = await editSession(app, 'web-01');
    await editorPage(dialog, 'Authentication');
    const set = async () => {
      await expect(dialog.getByText('No password saved')).toBeVisible();
      await dialog.getByRole('button', { name: 'Set password…' }).click();
      await dialog.getByLabel('Password to save').fill('test-value');
      await dialog.getByRole('button', { name: 'Use password' }).click();
      await expect(dialog.getByText('A new password will be saved')).toBeVisible();
    };
    await set();
    await dialog.getByRole('button', { name: 'Undo' }).click();
    await set();
    expect(await has()).toBe(false);
    await save(dialog);
    expect(await has()).toBe(true);

    dialog = await editSession(app, 'web-01');
    await editorPage(dialog, 'Authentication');
    await expect(dialog.getByText('A password is saved for this session')).toBeVisible();
    await dialog.getByRole('button', { name: 'Clear', exact: true }).click();
    await expect(dialog.getByText('The saved password will be removed')).toBeVisible();
    expect(await has()).toBe(true);
    await save(dialog);
    expect(await has()).toBe(false);
  });

  test('a wrong field stops Save, marks its page and opens it', async ({ app }) => {
    const before = await storedSession(app, 'web-01');
    const dialog = await editSession(app, 'web-01');
    const trySave = () => dialog.getByRole('button', { name: 'Save', exact: true }).click();
    const marked = (page: string) =>
      dialog.getByRole('navigation', { name: 'Session categories' }).getByRole('button', { name: new RegExp(`^${page}`) }).getByLabel('Has errors');
    await type('Host name or IP address', '', '').apply(dialog);
    await editorPage(dialog, 'Logging');
    await pick({ section: 'Session logging' }, 'Printable output', '', '').apply(dialog);
    await type('File name', '', '').apply(dialog);
    await editorPage(dialog, 'Keyboard');
    await trySave();
    await expect(dialog.getByText('2 fields need attention')).toBeVisible();
    await expect(dialog.getByText('Host name is required')).toBeVisible();
    await expect(marked('Session')).toBeVisible();
    await expect(marked('Logging')).toBeVisible();
    expect(await storedSession(app, 'web-01')).toEqual(before);

    await type('Host name or IP address', 'ok.example.com', '').apply(dialog);
    await trySave();
    await expect(dialog.getByText('Log file name is required')).toBeVisible();
    await type('File name', 'a.log', '').apply(dialog);
    await save(dialog);
    expect(changed(before, await storedSession(app, 'web-01'))).toEqual({ host: 'ok.example.com', 'logging.mode': 'printable', 'logging.path': 'a.log' });
  });

  test('a pasted user@host:port is split; Save & Connect saves and opens the session', async ({ app }) => {
    const count = (await stored(app)).sessions.length;
    const dialog = await newSession(app);
    const host = field(dialog, 'Host name or IP address').getByRole('textbox');
    await host.fill('ops@new.example.com:2200');
    await host.blur();
    await expect(host).toHaveValue('new.example.com');
    await expect(field(dialog, 'Port').getByRole('spinbutton')).toHaveValue('2200');
    await expect(field(dialog, 'Username').getByRole('textbox')).toHaveValue('ops');
    await type('Name', 'new-box', '').apply(dialog);
    await dialog.getByRole('button', { name: 'Save & Connect' }).click();
    await expect(dialog).toBeHidden();
    await expect(app.getByRole('tab', { name: /new-box/, selected: true })).toBeVisible();
    await expect(app.getByRole('contentinfo')).toContainText('ops@new.example.com:2200');
    expect(await storedSession(app, 'new-box')).toMatchObject({ host: 'new.example.com', port: 2200, username: 'ops' });
    expect((await stored(app)).sessions).toHaveLength(count + 1);
  });
});
