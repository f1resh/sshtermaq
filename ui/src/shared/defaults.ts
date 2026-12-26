import { isMac } from './platform';
import type { AppSettings, CommandId, LocalShellInfo, PortForward, Protocol, SessionConfig, Snippet, SnippetVariable } from './types';

export const APP_NAME = 'SSHTermaq';

export const DEFAULT_PORTS: Record<Protocol, number> = {
  ssh: 22,
  telnet: 23,
  rlogin: 513,
  raw: 0,
  serial: 0,
  local: 0,
  s3: 0
};

export function newId(): string {
  return globalThis.crypto.randomUUID();
}

/** The terminal font this OS has (macOS: Menlo; SF Mono cannot be named in web content). */
export const DEFAULT_FONT_FAMILY = isMac
  ? "Menlo, Monaco, 'Courier New', monospace"
  : "'Cascadia Mono', 'Cascadia Code', Consolas, 'Courier New', monospace";

/** Builds a complete session with sensible modern defaults. */
export function createDefaultSession(overrides: Partial<SessionConfig> = {}): SessionConfig {
  const now = Date.now();
  const base: SessionConfig = {
    id: newId(),
    name: '',
    folder: '',
    color: '',
    notes: '',
    protocol: 'ssh',
    host: '',
    port: 22,
    username: '',
    openAs: 'terminal',
    createdAt: now,
    updatedAt: now,
    lastUsedAt: 0,
    connection: {
      keepaliveSeconds: 30,
      tcpNoDelay: true,
      tcpKeepalive: false,
      addressFamily: 'auto',
      connectTimeoutSeconds: 20,
      logicalHostname: '',
      terminalType: 'xterm-256color',
      terminalSpeed: '38400,38400',
      environment: []
    },
    proxy: {
      type: 'none',
      host: '',
      port: 1080,
      username: '',
      password: '',
      excludeHosts: '',
      proxyLocalhost: false,
      dnsAtProxy: 'auto',
      telnetCommand: 'connect %host %port\\n',
      localCommand: '',
      jumpSessionId: ''
    },
    ssh: {
      remoteCommand: '',
      noShell: false,
      allocatePty: true,
      compression: false,
      kex: [],
      ciphers: [],
      hostKeyAlgorithms: [],
      macs: [],
      allowSha1Rsa: false,
      auth: {
        privateKeyPath: '',
        keyId: '',
        loginId: '',
        tryAgent: true,
        agent: 'auto',
        agentForwarding: false,
        keyboardInteractive: true,
        password: true,
        showBanner: true
      },
      x11: { enabled: false, display: '' },
      tunnels: [],
      localPortsAcceptAll: false,
      remotePortsAcceptAll: false,
      sftpStartPath: '',
      sftpFollowShell: true,
      fileProtocol: 'auto',
      localStartPath: ''
    },
    telnet: {
      passive: false,
      keyboardSendsSpecials: false,
      returnSendsNewline: true
    },
    rlogin: { localUsername: '' },
    serial: {
      line: 'COM1',
      baudRate: 9600,
      dataBits: 8,
      stopBits: 1,
      parity: 'none',
      flowControl: 'xonxoff'
    },
    local: {
      command: '',
      startDir: '',
      elevated: false
    },
    s3: {
      preset: 'aws',
      endpoint: '',
      region: '',
      addressing: 'auto',
      bucket: '',
      startPath: '',
      auth: { method: 'keys', accessKeyId: '', loginId: '', profile: '' },
      systemProxy: true,
      partSizeMiB: 16,
      parallelParts: 4
    },
    terminal: {
      autoWrap: true,
      localEcho: 'auto',
      localLineEditing: 'auto',
      implicitCrInLf: false,
      implicitLfInCr: false,
      answerback: 'SSHTermaq',
      bell: 'visual',
      bellSoundPath: '',
      scrollbackLines: 0,
      allowRemoteTitle: true,
      windowTitle: '',
      closeOnExit: 'never'
    },
    keyboard: {
      backspace: 'del',
      homeEnd: 'xterm',
      functionKeys: 'xterm',
      disableAppCursorKeys: false,
      disableAppKeypad: false,
      ctrlAltIsAltGr: true
    },
    appearance: {},
    translation: { charset: 'UTF-8', cjkAmbiguousWide: false },
    logging: {
      mode: 'off',
      path: '&S-&Y&M&D-&T.log',
      ifExists: 'append',
      flush: true,
      header: true
    }
  };
  return deepMerge(base, overrides as Record<string, unknown>) as SessionConfig;
}

export function createPortForward(overrides: Partial<PortForward> = {}): PortForward {
  return {
    id: newId(),
    type: 'local',
    enabled: true,
    bindAddress: '',
    sourcePort: 0,
    destHost: 'localhost',
    destPort: 0,
    addressFamily: 'auto',
    description: '',
    ...overrides
  };
}

/** A snippet's pause between lines: range and default (ms), as the host clamps it (native/src/store/Snippets.h). */
export const SNIPPET_PAUSE_MIN_MS = 50;
export const SNIPPET_PAUSE_MAX_MS = 10000;
export const SNIPPET_PAUSE_DEFAULT_MS = 500;

export const SNIPPET_SYNTAXES: readonly Snippet['syntax'][] = ['auto', 'sh', 'powershell', 'cmd', 'none'];

export function createSnippet(overrides: Partial<Snippet> = {}): Snippet {
  return {
    id: '',
    name: '',
    text: '',
    folder: '',
    enter: true,
    confirm: false,
    pauseEnabled: false,
    pauseMs: SNIPPET_PAUSE_DEFAULT_MS,
    note: '',
    shortcut: '',
    syntax: 'auto',
    variables: [],
    sessionIds: [],
    sessionFolders: [],
    createdAt: 0,
    updatedAt: 0,
    ...overrides
  };
}

/** Nameless ones dropped, the first of a name kept (as the native store does). */
function normalizeVariables(raw: unknown): SnippetVariable[] {
  const out: SnippetVariable[] = [];
  for (const v of Array.isArray(raw) ? raw : []) {
    if (!isPlainObject(v)) continue;
    const { name, value, ask } = v as Partial<Record<keyof SnippetVariable, unknown>>;
    const n = typeof name === 'string' ? name.trim() : '';
    if (n && !out.some((x) => x.name === n)) out.push({ name: n, value: typeof value === 'string' ? value : '', ask: ask === true });
  }
  return out;
}

/** A stored snippet with every field (as the host's Snippets::normalize, for the mock and older data). */
export function normalizeSnippet(raw: unknown): Snippet {
  const r = (isPlainObject(raw) ? raw : {}) as Partial<Record<keyof Snippet, unknown>>;
  const str = (v: unknown) => (typeof v === 'string' ? v : '');
  const strings = (v: unknown) => (Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === 'string' && !!x))] : []);
  const pause = typeof r.pauseMs === 'number' && Number.isFinite(r.pauseMs) ? r.pauseMs : SNIPPET_PAUSE_DEFAULT_MS;
  const text = str(r.text);
  // A nameless snippet is named after its first line, cut to 40 characters (as the native store does).
  const line = text.split('\n').map((l) => l.trim()).find(Boolean);
  return {
    id: str(r.id) || newId(),
    name: str(r.name).trim() || (line && line.length > 40 ? line.slice(0, 40) + '…' : line) || 'Snippet',
    text,
    folder: normalizeFolder(str(r.folder)),
    enter: typeof r.enter === 'boolean' ? r.enter : true,
    confirm: r.confirm === true,
    pauseEnabled: r.pauseEnabled === true,
    pauseMs: Math.round(Math.min(SNIPPET_PAUSE_MAX_MS, Math.max(SNIPPET_PAUSE_MIN_MS, pause))),
    note: str(r.note),
    shortcut: str(r.shortcut).trim(),
    syntax: SNIPPET_SYNTAXES.find((x) => x === r.syntax) ?? 'auto',
    variables: normalizeVariables(r.variables),
    sessionIds: strings(r.sessionIds),
    sessionFolders: [...new Set(strings(r.sessionFolders).map(normalizeFolder).filter(Boolean))],
    createdAt: typeof r.createdAt === 'number' ? r.createdAt : 0,
    updatedAt: typeof r.updatedAt === 'number' ? r.updatedAt : 0
  };
}

/** Windows: Ctrl+Shift for the app, so plain Ctrl+<letter> stays the terminal's. */
export const PC_KEYBINDINGS: Record<CommandId, string> = {
  'app.commandPalette': 'Ctrl+Shift+P',
  'app.quickConnect': 'Ctrl+Shift+O',
  'app.newSession': 'Ctrl+Shift+N',
  'app.settings': 'Ctrl+,',
  'app.toggleSidebar': 'Ctrl+Shift+B',
  'app.importPutty': '',
  'app.fullscreen': 'F11',
  'app.keygen': '',
  'app.lockCredentials': '',
  'app.toggleSnippets': 'Alt+Shift+S',
  'app.newSnippet': '',
  'app.openLog': '',
  'tab.new': 'Ctrl+Shift+T',
  'tab.newLocal': 'Ctrl+Shift+`',
  'tab.close': 'Ctrl+Shift+W',
  'tab.next': 'Ctrl+Tab',
  'tab.prev': 'Ctrl+Shift+Tab',
  'tab.duplicate': 'Ctrl+Shift+D',
  'tab.rename': 'Ctrl+Shift+R',
  'tab.goto1': 'Ctrl+Alt+1',
  'tab.goto2': 'Ctrl+Alt+2',
  'tab.goto3': 'Ctrl+Alt+3',
  'tab.goto4': 'Ctrl+Alt+4',
  'tab.goto5': 'Ctrl+Alt+5',
  'tab.goto6': 'Ctrl+Alt+6',
  'tab.goto7': 'Ctrl+Alt+7',
  'tab.goto8': 'Ctrl+Alt+8',
  'tab.goto9': 'Ctrl+Alt+9',
  'pane.splitRight': 'Alt+Shift+=',
  'pane.splitDown': 'Alt+Shift+-',
  'pane.close': 'Alt+Shift+W',
  'pane.focusNext': 'Alt+Shift+ArrowRight',
  'pane.focusPrev': 'Alt+Shift+ArrowLeft',
  'pane.restart': '',
  'pane.rename': '',
  'pane.toggleBroadcast': '',
  'pane.sftp': 'Ctrl+Shift+S',
  'pane.fileManager': '',
  'pane.eventLog': '',
  'pane.changeSettings': '',
  'term.copy': 'Ctrl+Shift+C',
  'term.paste': 'Ctrl+Shift+V',
  'term.copyAll': '',
  'term.selectAll': 'Ctrl+Shift+A',
  'term.find': 'Ctrl+Shift+F',
  'term.clearScrollback': '',
  'term.reset': '',
  'term.zoomIn': 'Ctrl+=',
  'term.zoomOut': 'Ctrl+-',
  'term.zoomReset': 'Ctrl+0'
};

/** macOS: Command for the app, as Mac apps do (Control stays the terminal's), in the usual Mac terminal places. */
export const MAC_KEYBINDINGS: Record<CommandId, string> = {
  'app.commandPalette': 'Shift+Meta+P',
  'app.quickConnect': 'Shift+Meta+O',
  'app.newSession': 'Meta+N',
  'app.settings': 'Meta+,',
  'app.toggleSidebar': 'Ctrl+Meta+S',
  'app.importPutty': '',
  'app.fullscreen': 'Ctrl+Meta+F',
  'app.keygen': '',
  'app.lockCredentials': '',
  // ⌥⇧S types a character on most Mac keyboard layouts.
  'app.toggleSnippets': 'Alt+Meta+S',
  'app.newSnippet': '',
  'app.openLog': '',
  'tab.new': 'Meta+T',
  'tab.newLocal': 'Shift+Meta+T',
  'tab.close': 'Meta+W',
  'tab.next': 'Shift+Meta+]',
  'tab.prev': 'Shift+Meta+[',
  'tab.duplicate': '',
  'tab.rename': 'Shift+Meta+R',
  'tab.goto1': 'Meta+1',
  'tab.goto2': 'Meta+2',
  'tab.goto3': 'Meta+3',
  'tab.goto4': 'Meta+4',
  'tab.goto5': 'Meta+5',
  'tab.goto6': 'Meta+6',
  'tab.goto7': 'Meta+7',
  'tab.goto8': 'Meta+8',
  'tab.goto9': 'Meta+9',
  'pane.splitRight': 'Meta+D',
  'pane.splitDown': 'Shift+Meta+D',
  'pane.close': 'Shift+Meta+W',
  'pane.focusNext': 'Alt+Meta+ArrowRight',
  'pane.focusPrev': 'Alt+Meta+ArrowLeft',
  'pane.restart': '',
  'pane.rename': '',
  'pane.toggleBroadcast': 'Alt+Meta+I',
  'pane.sftp': 'Shift+Meta+S',
  'pane.fileManager': '',
  'pane.eventLog': '',
  'pane.changeSettings': 'Meta+I',
  'term.copy': 'Meta+C',
  'term.paste': 'Meta+V',
  'term.copyAll': '',
  'term.selectAll': 'Meta+A',
  'term.find': 'Meta+F',
  'term.clearScrollback': 'Meta+K',
  'term.reset': 'Alt+Meta+R',
  'term.zoomIn': 'Meta+=',
  'term.zoomOut': 'Meta+-',
  'term.zoomReset': 'Meta+0'
};

/** This OS's default key bindings (src/shared/platform.ts). */
export const DEFAULT_KEYBINDINGS: Record<CommandId, string> = isMac ? MAC_KEYBINDINGS : PC_KEYBINDINGS;

export function createDefaultSettings(): AppSettings {
  return {
    version: 1,
    appearance: {
      theme: 'neon',
      accentColor: '',
      backgroundMaterial: 'none',
      showSidebar: true,
      sidebarWidth: 260,
      uiScale: 1,
      tabTitle: 'terminal',
      highlightSnippets: true
    },
    terminal: {
      fontFamily: DEFAULT_FONT_FAMILY,
      fontSize: 14,
      lineHeight: 1.2,
      letterSpacing: 0,
      fontWeight: 'normal',
      fontWeightBold: 'bold',
      cursorStyle: 'block',
      cursorBlink: true,
      colorScheme: 'auto',
      scrollback: 10000,
      renderer: 'webgl',
      drawBoldTextInBrightColors: true,
      minimumContrastRatio: 1,
      padding: 6,
      optionAsMeta: false,
      defaultShell: ''
    },
    behavior: {
      copyOnSelect: true,
      rightClick: 'paste',
      middleClickPaste: false,
      wordSeparators: ' ()[]{}\'"`,;:|<>',
      warnOnMultilinePaste: true,
      confirmCloseConnected: true,
      confirmLinks: true,
      restoreTabs: false,
      restoreNames: true,
      reconnect: 'prompt',
      scrollOnOutput: false,
      scrollOnKeystroke: true,
      sessionDoubleClick: 'tab',
      lockCredentialsMinutes: 0,
      checkForUpdates: true
    },
    keybindings: { ...DEFAULT_KEYBINDINGS },
    customSchemes: [],
    defaultSession: createDefaultSession({ id: 'default', name: 'Default Settings', createdAt: 0, updatedAt: 0 }),
    logging: { directory: '' },
    files: {
      editor: '',
      defaultConflict: 'ask',
      showHidden: false,
      confirmDelete: true,
      deleteToRecycleBin: true,
      preserveTimestamps: true,
      // Finder's .DS_Store / ._ files exist only on macOS; elsewhere a ._ file is a real file.
      skipMacFiles: isMac,
      parallelTransfers: 2,
      filesAtOnce: 4
    }
  };
}

/* ------------------------------------------------------------------------ */
/* Merging / normalisation                                                   */
/* ------------------------------------------------------------------------ */

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/**
 * Deep merge `patch` into a copy of `base`. Objects merge recursively, arrays and primitives replace.
 * `undefined` values in the patch are ignored.
 */
export function deepMerge<T>(base: T, patch: unknown): T {
  if (!isPlainObject(patch)) return (patch === undefined ? structuredClone(base) : patch) as T;
  const out: Record<string, unknown> = isPlainObject(base) ? { ...(structuredClone(base) as Record<string, unknown>) } : {};
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined) continue;
    const cur = out[k];
    out[k] = isPlainObject(v) && isPlainObject(cur) ? deepMerge(cur, v) : structuredClone(v);
  }
  return out as T;
}

/**
 * Fill any missing fields of a (possibly older / partial) stored session from the template.
 * Guarantees a complete SessionConfig with an id.
 */
export function normalizeSession(raw: unknown, template?: SessionConfig): SessionConfig {
  const base = template ? structuredClone(template) : createDefaultSession();
  const merged = deepMerge(base, raw) as SessionConfig;
  if (!merged.id || (template && merged.id === template.id && !(isPlainObject(raw) && raw.id))) merged.id = newId();
  if (typeof merged.port !== 'number' || !Number.isFinite(merged.port)) merged.port = DEFAULT_PORTS[merged.protocol] ?? 22;
  merged.folder = normalizeFolder(merged.folder);
  return merged;
}

export function normalizeSettings(raw: unknown): AppSettings {
  const merged = deepMerge(createDefaultSettings(), raw);
  merged.version = 1;
  merged.defaultSession = normalizeSession(merged.defaultSession, createDefaultSession({ id: 'default', name: 'Default Settings' }));
  merged.defaultSession.id = 'default';
  merged.keybindings = { ...DEFAULT_KEYBINDINGS, ...merged.keybindings };
  return merged;
}

/** Trim slashes/whitespace, collapse duplicate separators. '' = root. */
export function normalizeFolder(folder: string | undefined | null): string {
  if (!folder) return '';
  return folder
    .split('/')
    .map((p) => p.trim())
    .filter(Boolean)
    .join('/');
}

/**
 * A local terminal's program name for labels (as native localProgramName): `"C:\...\pwsh.exe" -NoLogo` → "pwsh",
 * "/bin/zsh -l" → "zsh"; '' → "Local terminal".
 */
export function localProgramName(command: string): string {
  const c = command.trim();
  if (!c) return 'Local terminal';
  let program: string;
  if (c[0] === '"' || c[0] === "'") {
    const end = c.indexOf(c[0], 1);
    program = c.slice(1, end < 0 ? undefined : end);
  } else {
    program = c.split(/[ \t]/)[0];
  }
  program = program.slice(Math.max(program.lastIndexOf('/'), program.lastIndexOf('\\')) + 1);
  if (/\.exe$/i.test(program)) program = program.slice(0, -4);
  return program || 'Local terminal';
}

/**
 * A new local terminal session for `shell` (from shells:list), based on `template` (settings.defaultSession): no
 * name (it is labelled after the program), and the tab closes when the shell exits cleanly, as terminal apps do.
 */
export function createLocalSession(shell: LocalShellInfo | null, template?: SessionConfig, elevated = false): SessionConfig {
  const s = normalizeSession({}, template);
  s.id = newId();
  s.name = '';
  s.protocol = 'local';
  s.host = '';
  s.port = 0;
  s.username = '';
  s.openAs = 'terminal';
  s.local = { command: shell?.command ?? '', startDir: '', elevated };
  s.connection.environment = shell ? shell.environment.map((v) => ({ ...v })) : [];
  s.translation.charset = 'UTF-8';
  s.terminal.closeOnExit = 'clean';
  s.logging.mode = 'off';
  return s;
}

/** Human-friendly label for a session (name, else user@host:port). */
export function sessionLabel(
  s: Pick<SessionConfig, 'name' | 'host' | 'port' | 'username' | 'protocol' | 'serial'> & { local?: SessionConfig['local'] }
): string {
  if (s.name) return s.name;
  if (s.protocol === 'serial') return s.serial.line;
  if (s.protocol === 'local') return localProgramName(s.local?.command ?? '');
  const user = s.username ? `${s.username}@` : '';
  const port = s.port && s.port !== DEFAULT_PORTS[s.protocol] ? `:${s.port}` : '';
  return `${user}${s.host}${port}`;
}
