/**
 * Bridge contract between the UI (React, running in WebView2 on Windows, WKWebView on macOS) and the native C++ host.
 *
 * The UI uses `api: Api` from src/bridge/api.ts. Every method is listed in API_SCHEMA with its kind:
 *   - 'invoke' : request/response (returns a Promise)
 *   - 'send'   : fire-and-forget message to the host
 *   - 'event'  : host -> UI push; the UI subscribes with a callback and gets an unsubscribe fn
 *   - 'local'  : implemented in the UI bridge itself (special transport)
 * The channel name is always `${namespace}:${method}`.
 *
 * Wire format (JSON; Windows: window.chrome.webview.postMessage / ICoreWebView2::PostWebMessageAsJson; macOS:
 * window.webkit.messageHandlers.st.postMessage of the JSON text / batches of messages through window.__stReceive):
 *   UI -> host  invoke : {"t":"req","id":<number>,"ch":"sessions:list","args":[...]}
 *   host -> UI  result : {"t":"res","id":<number>,"ok":true,"result":<any>}
 *                        {"t":"res","id":<number>,"ok":false,"error":"<message>"}
 *   UI -> host  send   : {"t":"send","ch":"conn:write","args":[...]}
 *   host -> UI  event  : {"t":"evt","ch":"conn:onData","args":[...]}
 *   UI -> host  files  : chrome.webview.postMessageWithAdditionalObjects(
 *                          {"t":"req","id":<n>,"ch":"files:pathsForFiles","args":[]}, FileList)
 *                        macOS: {"t":"req","id":<n>,"ch":"files:pathsForFiles","args":[[<File.name>...]]}, which
 *                        the host matches with the files of the last drop on the window.
 *                        host answers with a normal "res" whose result is string[] of absolute paths.
 * `args` is always the positional argument array of the Api method (callbacks excluded).
 * Optional trailing arguments may be omitted or null. Methods returning void resolve with null.
 */
import type {
  AppInfo,
  InstalledFont,
  VaultKey,
  VaultExportResult,
  VaultImportResult,
  VaultLogin,
  VaultStatus,
  AppSettings,
  BackgroundMaterial,
  ConflictResolution,
  ConnOpenRequest,
  ConnStatusEvent,
  DeepPartial,
  DragResult,
  EditEvent,
  EditOptions,
  EventLogEntry,
  FileDialogOptions,
  FindEvent,
  FindRequest,
  ImportPreview,
  ImportRequest,
  ImportResult,
  PuttyExportResult,
  KeygenRequest,
  KeygenResult,
  KeyInfo,
  KnownHost,
  LocalEntry,
  OpenRequest,
  PageReloadInfo,
  PromptRequest,
  PromptResponse,
  SerialPortInfo,
  LocalShellInfo,
  SessionConfig,
  SftpEntry,
  SftpOpenOptions,
  SftpOpenResult,
  ShellFolderResult,
  Snippet,
  SnippetImportResult,
  SnippetList,
  SpecialCommandDef,
  SyncItem,
  SyncRequest,
  TransferConflict,
  TransferOptions,
  TransferProgress,
  UpdateCheckResult
} from './types';

export type Unsubscribe = () => void;

export interface Api {
  sessions: {
    list(): Promise<SessionConfig[]>;
    /** Insert or update (by id). Returns the stored, normalized session. */
    save(session: SessionConfig): Promise<SessionConfig>;
    /** Bulk insert/update (moves between folders, imports). */
    saveMany(sessions: SessionConfig[]): Promise<void>;
    delete(ids: string[]): Promise<void>;
    /** All folder paths (explicit + implied by sessions), sorted. */
    folders(): Promise<string[]>;
    createFolder(path: string): Promise<void>;
    /** Renames a folder and re-parents all sessions/sub-folders beneath it. */
    renameFolder(oldPath: string, newPath: string): Promise<void>;
    /** deleteSessions=false moves contained sessions to the parent folder. */
    deleteFolder(path: string, deleteSessions: boolean): Promise<void>;
    /** Fired after any change to sessions or folders (from any source). */
    onChanged(cb: () => void): Unsubscribe;
  };
  snippets: {
    /** All snippets and the folders of the snippets tree. */
    list(): Promise<SnippetList>;
    /** Insert or update (by id; a new id when empty). Returns the stored, normalized snippet. */
    save(snippet: Snippet): Promise<Snippet>;
    /** Bulk insert / update (moves between folders). */
    saveMany(snippets: Snippet[]): Promise<void>;
    delete(ids: string[]): Promise<void>;
    createFolder(path: string): Promise<void>;
    /** Renames a folder and re-parents its snippets and subfolders. */
    renameFolder(oldPath: string, newPath: string): Promise<void>;
    /** deleteSnippets=false moves its snippets and subfolders up one level. */
    deleteFolder(path: string, deleteSnippets: boolean): Promise<void>;
    /** Writes the snippets (all when ids is empty) to a JSON file: a save dialog unless path. Null when cancelled. */
    exportFile(ids: string[], path?: string): Promise<{ path: string; count: number } | null>;
    /** Adds the snippets of an exported file (new ids): an open dialog unless path. Null when cancelled. */
    importFile(path?: string): Promise<SnippetImportResult | null>;
    /** Fired after any change to snippets or their folders (also session tags following session changes). */
    onChanged(cb: () => void): Unsubscribe;
  };
  credentials: {
    hasPassword(sessionId: string): Promise<boolean>;
    setPassword(sessionId: string, password: string): Promise<void>;
    clearPassword(sessionId: string): Promise<void>;
  };
  settings: {
    get(): Promise<AppSettings>;
    /** Deep-merge patch (arrays replace). Returns the new settings and broadcasts onChanged. */
    update(patch: DeepPartial<AppSettings>): Promise<AppSettings>;
    onChanged(cb: (settings: AppSettings) => void): Unsubscribe;
  };
  conn: {
    /** Starts a connection attempt. Resolves once started; progress arrives via onStatus/onData. */
    open(req: ConnOpenRequest): Promise<void>;
    write(connId: string, data: string, binary?: boolean): void;
    resize(connId: string, cols: number, rows: number, widthPx: number, heightPx: number): void;
    close(connId: string): void;
    special(connId: string, commandId: string): void;
    specials(connId: string): Promise<SpecialCommandDef[]>;
    eventLog(connId: string): Promise<EventLogEntry[]>;
    /** Decoded terminal output (already converted from the session charset). */
    onData(cb: (connId: string, data: string) => void): Unsubscribe;
    onStatus(cb: (event: ConnStatusEvent) => void): Unsubscribe;
    onEventLog(cb: (connId: string, entry: EventLogEntry) => void): Unsubscribe;
  };
  prompts: {
    onPrompt(cb: (prompt: PromptRequest) => void): Unsubscribe;
    /** Main withdrew a pending prompt (connection closed / timed out). */
    onCancel(cb: (promptId: string) => void): Unsubscribe;
    respond(promptId: string, response: PromptResponse): void;
  };
  knownHosts: {
    list(): Promise<KnownHost[]>;
    remove(ids: string[]): Promise<void>;
    /** Import an OpenSSH known_hosts file (dialog when path omitted). Returns number imported. */
    importOpenSsh(path?: string): Promise<number>;
    onChanged(cb: () => void): Unsubscribe;
  };
  importer: {
    scanPuttyRegistry(): Promise<ImportPreview>;
    /** Shows an open dialog when path is omitted; null when cancelled. */
    parsePuttyRegFile(path?: string): Promise<ImportPreview | null>;
    /** Defaults to ~/.ssh/config. */
    scanSshConfig(path?: string): Promise<ImportPreview>;
    /** Our own JSON backup format. Dialog when path omitted; null when cancelled. */
    parseJsonFile(path?: string): Promise<ImportPreview | null>;
    apply(req: ImportRequest): Promise<ImportResult>;
    /** Shows a save dialog; null when cancelled. Fails when none of the sessions can be exported. */
    exportPuttyRegFile(sessionIds: string[]): Promise<PuttyExportResult | null>;
    /** Shows a save dialog. Returns the written path or null when cancelled. */
    exportJsonFile(sessionIds: string[]): Promise<string | null>;
  };
  /**
   * Remote files of a connected SSH connection, over SFTP or (fallback / per session) SCP. The namespace keeps its
   * historical name; `open` reports which protocol is in use.
   */
  sftp: {
    open(connId: string, opts?: SftpOpenOptions): Promise<SftpOpenResult>;
    /**
     * The folder the shell of SSH connection connId is in, asked of the server (one short exec on that connection;
     * answers within about 2 s). A reason instead when it can't be known for sure: a program in front of the shell,
     * a server that can't tell. Noted in the connection's event log.
     */
    shellFolder(connId: string): Promise<ShellFolderResult>;
    list(sftpId: string, path: string): Promise<SftpEntry[]>;
    /** null when the path does not exist. Follows symlinks. */
    stat(sftpId: string, path: string): Promise<SftpEntry | null>;
    realpath(sftpId: string, path: string): Promise<string>;
    mkdir(sftpId: string, path: string): Promise<void>;
    rename(sftpId: string, from: string, to: string): Promise<void>;
    remove(sftpId: string, path: string, recursive: boolean): Promise<void>;
    chmod(sftpId: string, path: string, mode: number): Promise<void>;
    /** A link to a file that anyone can open for `seconds` (S3: capabilities.presign). */
    presign(sftpId: string, path: string, seconds: number): Promise<string>;
    /** localDir omitted => folder picker. Returns transfer ids ([] when cancelled). */
    download(sftpId: string, remotePaths: string[], localDir?: string, opts?: TransferOptions): Promise<string[]>;
    /** localPaths omitted => file picker. Directories upload recursively. */
    upload(sftpId: string, remoteDir: string, localPaths?: string[], opts?: TransferOptions): Promise<string[]>;
    cancelTransfer(transferId: string): void;
    /** Download to a temp file and open it with the default application (executables are only revealed). */
    openRemote(sftpId: string, remotePath: string): Promise<void>;
    close(sftpId: string): void;
    onProgress(cb: (p: TransferProgress) => void): Unsubscribe;
    /** A transfer with conflict policy 'ask' hit an existing target and waits for resolveConflict. */
    onConflict(cb: (c: TransferConflict) => void): Unsubscribe;
    resolveConflict(conflictId: string, resolution: ConflictResolution): void;
    /** Starts a recursive name search; results arrive via onFind. Returns the find id. */
    find(sftpId: string, req: FindRequest): Promise<string>;
    cancelFind(findId: string): void;
    onFind(cb: (e: FindEvent) => void): Unsubscribe;
    /** Compares a local and a remote folder tree. */
    syncCompare(sftpId: string, req: SyncRequest): Promise<SyncItem[]>;
    /** Queues the chosen items (deletes run in the queue too). Returns transfer ids. */
    syncApply(sftpId: string, req: SyncRequest, items: SyncItem[], opts?: TransferOptions): Promise<string[]>;
    /** Downloads to a temp file, opens an editor and uploads every saved change. Returns the edit id. */
    edit(sftpId: string, remotePath: string, opts?: EditOptions): Promise<string>;
    stopEdit(editId: string): void;
    onEdit(cb: (e: EditEvent) => void): Unsubscribe;
  };
  /** Local disks of this computer (the left pane of the file manager). */
  local: {
    /** '' => "This PC" / "Computer": known folders and drives / volumes. */
    list(path: string): Promise<LocalEntry[]>;
    /** null when the path does not exist. */
    stat(path: string): Promise<LocalEntry | null>;
    /** The pane's first folder: Documents (Windows) or Home (macOS). */
    home(): Promise<string>;
    mkdir(path: string): Promise<void>;
    rename(from: string, to: string): Promise<void>;
    /** toRecycleBin: to the Recycle Bin / Trash, else deleted permanently. */
    remove(paths: string[], toRecycleBin: boolean): Promise<void>;
    /** Copies or moves into targetDir; the OS asks about existing items (Windows also shows progress). */
    copy(paths: string[], targetDir: string, move: boolean): Promise<void>;
    open(path: string): Promise<void>;
    reveal(path: string): Promise<void>;
    /** Watches one folder (not recursive); onChanged fires (debounced) after changes. Returns the watch id. */
    watch(path: string): Promise<string>;
    unwatch(watchId: string): void;
    onChanged(cb: (watchId: string) => void): Unsubscribe;
    /** Native drag of local files (to Explorer / Finder or back into this window). Resolves when the drag ends. */
    startDrag(paths: string[]): Promise<DragResult>;
  };
  keys: {
    generate(req: KeygenRequest): Promise<KeygenResult>;
    inspect(path: string, passphrase?: string): Promise<KeyInfo>;
    /** Returns converted key file content. */
    convert(path: string, passphrase: string, to: 'openssh' | 'ppk'): Promise<string>;
  };
  /** Credentials: keys (linked files or stored key text). Key text goes UI -> host only when pasted; never back. */
  vault: {
    list(): Promise<VaultKey[]>;
    /** What a pasted text is (type, fingerprint, passphrase protected), before it is stored. Throws for junk / a public key. */
    inspectText(text: string): Promise<KeyInfo>;
    /** Stores key text, encrypted. `name` '' = the key's comment. Throws for junk, a public key, a taken name. */
    addKeyText(name: string, text: string): Promise<VaultKey>;
    /** Links a key file (only the path is stored); no path: the Open dialog (null when cancelled). */
    addKeyFile(name: string, path?: string): Promise<VaultKey | null>;
    rename(id: string, name: string): Promise<VaultKey>;
    delete(id: string): Promise<void>;
    /** Forgets the key's remembered passphrase (it is remembered only at the passphrase prompt). */
    forgetPassphrase(id: string): Promise<void>;
    /* The optional master password (the secrets are sealed with it on top of the OS protection). */
    status(): Promise<VaultStatus>;
    /** Sets it (at least 8 characters); leaves Credentials unlocked. */
    setMaster(password: string): Promise<void>;
    /** Rejects when the current one is wrong. */
    changeMaster(oldPassword: string, newPassword: string): Promise<void>;
    /** Back to OS protection only; rejects when the password is wrong. */
    removeMaster(password: string): Promise<void>;
    /** True when unlocked; a wrong password answers false after a short, growing wait. */
    unlock(password: string): Promise<boolean>;
    lock(): Promise<void>;
    /** The user did something in the app: the time of "Lock without input" starts again (src/store/activity.ts). */
    activity(): void;
    /** The master password is forgotten: deletes every stored secret (stored keys, passwords, passphrases). */
    reset(): Promise<void>;
    /**
     * Writes every key and login to one file sealed with `password` (at least 8 characters); `includeSecrets` adds the
     * logins' stored passwords and the keys' remembered passphrases. Asks where (save dialog) unless `path` is given;
     * null when cancelled.
     */
    exportFile(password: string, includeSecrets: boolean, path?: string): Promise<VaultExportResult | null>;
    /** Adds what an exported file holds (merged: what is already here is skipped). Open dialog unless `path`; null when cancelled. */
    importFile(password: string, path?: string): Promise<VaultImportResult | null>;
    /** A stored key written to a file the user picks (owner-only). The path, or null when cancelled. */
    exportKey(id: string): Promise<string | null>;
    listLogins(): Promise<VaultLogin[]>;
    /** `password`: the password to store when login.password is 'stored' (required then). Throws for a taken name, no user. */
    addLogin(login: Omit<VaultLogin, 'id' | 'createdAt' | 'updatedAt'>, password?: string | null): Promise<VaultLogin>;
    /** `password`: a new password to store; null / omitted keeps the stored one. Leaving 'stored' deletes it. */
    updateLogin(login: VaultLogin, password?: string | null): Promise<VaultLogin>;
    deleteLogin(id: string): Promise<void>;
    onChanged(cb: () => void): Unsubscribe;
  };
  serial: {
    listPorts(): Promise<SerialPortInfo[]>;
  };
  s3: {
    /** The profiles of ~/.aws/config and ~/.aws/credentials (AWS_CONFIG_FILE / AWS_SHARED_CREDENTIALS_FILE), sorted;
     *  `files` says where they were looked for. */
    profiles(): Promise<{ profiles: string[]; files: string[] }>;
  };
  shells: {
    /** The shells installed here, for local terminals; empty where the OS cannot host them. */
    list(): Promise<LocalShellInfo[]>;
  };
  dialog: {
    openFile(opts?: FileDialogOptions): Promise<string | null>;
    openFiles(opts?: FileDialogOptions): Promise<string[]>;
    openDirectory(opts?: FileDialogOptions): Promise<string | null>;
    saveFile(opts?: FileDialogOptions): Promise<string | null>;
    /** Save dialog + write. Returns written path or null. */
    /** secret: readable by the owner only (private keys; POSIX mode 0600). */
    saveTextFile(content: string, opts?: FileDialogOptions, secret?: boolean): Promise<string | null>;
  };
  app: {
    info(): Promise<AppInfo>;
    openExternal(url: string): Promise<void>;
    openPath(path: string): Promise<void>;
    showItemInFolder(path: string): void;
    setBackgroundMaterial(material: BackgroundMaterial): void;
    /** Tells the host which theme variant is active (dark title bar / window frame / native dialogs). */
    setThemeSource(source: 'system' | 'light' | 'dark'): void;
    systemPrefersDark(): Promise<boolean>;
    onSystemThemeChanged(cb: (dark: boolean) => void): Unsubscribe;
    toggleFullscreen(): void;
    onFullscreenChanged(cb: (fullscreen: boolean) => void): Unsubscribe;
    setUiScale(factor: number): void;
    /** Drains open requests queued from CLI args / second instances. */
    takeOpenRequests(): Promise<OpenRequest[]>;
    /** Keeps the workspace in the host's memory (never on disk), for the page that replaces this one after a reload. */
    setReloadSnapshot(snapshot: unknown): void;
    /** Once per page: whether it replaced a reloaded page, how many of that page's connections the host closed, and
     *  that page's last workspace. */
    takeReloadInfo(): Promise<PageReloadInfo>;
    onOpenRequest(cb: (req: OpenRequest) => void): Unsubscribe;
    getState<T = unknown>(key: string): Promise<T | undefined>;
    setState(key: string, value: unknown): Promise<void>;
    readClipboard(): Promise<string>;
    writeClipboard(text: string): void;
    /** System bell. */
    beep(): void;
    /** Installed font families, sorted; [] where the page can list them itself (Windows: Local Font Access). */
    /** The font families installed on this computer, sorted, with the monospace ones marked. */
    listFonts(): Promise<InstalledFont[]>;
    /** data: URL of a local (audio) file, null if unreadable. */
    readFileDataUrl(path: string): Promise<string | null>;
    logDirectory(): Promise<string>;
    /** Writes one of the UI's own errors or warnings into the app log (logs/sshtermaq.log). */
    log(level: 'warn' | 'error', message: string): void;
    /** Main asks the renderer whether it may close (connected sessions). Renderer answers via confirmClose. */
    onCloseRequested(cb: () => void): Unsubscribe;
    confirmClose(allow: boolean): void;
    quit(): void;
  };
  /** The version check (native/src/app/UpdateCheck.h): one request for GitHub's latest release. Refused in a Store
   *  package and with --no-update-check (AppInfo.updateChecks). When to ask is up to the UI (src/store/updates.ts). */
  update: {
    check(): Promise<UpdateCheckResult>;
  };
  /** Native window controls (the UI draws its own title bar with tabs + caption buttons). */
  window: {
    minimize(): void;
    toggleMaximize(): void;
    close(): void;
    isMaximized(): Promise<boolean>;
    onMaximizedChanged(cb: (maximized: boolean) => void): Unsubscribe;
    /** Window activation (to dim the title bar when inactive). */
    onFocusChanged(cb: (focused: boolean) => void): Unsubscribe;
    setTitle(title: string): void;
    /** Flash the taskbar button (bell while inactive). */
    flash(): void;
    /**
     * The title bar the UI draws: its height and the areas that move the window (CSS px), for hosts that do not read
     * CSS app-region (macOS). The host centres its window buttons in it.
     */
    setTitleBarLayout(layout: TitleBarLayout): void;
    /** The commands for the OS menu bar (macOS; Windows has none). A chosen item comes back through onMenuCommand. */
    setMenuBar(menus: MenuBarMenu[]): void;
    onMenuCommand(cb: (command: string) => void): Unsubscribe;
    /** Room the OS keeps over the title bar (macOS: the traffic lights; 0 in full screen), CSS px from each edge. */
    onChromeInsets(cb: (insets: ChromeInsets) => void): Unsubscribe;
  };
  /** Special transport: postMessageWithAdditionalObjects (see wire format above). */
  files: {
    pathsForFiles(files: File[] | FileList): Promise<string[]>;
  };
}

/** A rectangle in CSS px: [x, y, width, height]. */
export type PageRect = [number, number, number, number];

export interface TitleBarLayout {
  height: number;
  /** Areas that move the window... */
  drag: PageRect[];
  /** ...except these (buttons, tabs). */
  noDrag: PageRect[];
}

export interface ChromeInsets {
  left: number;
  right: number;
}

export type MenuBarItem =
  | { command: string; label: string; shortcut?: string; checked?: boolean; enabled?: boolean }
  | { separator: true };

/** A menu of the OS menu bar; title 'app' adds its items to the application menu. */
export interface MenuBarMenu {
  title: string;
  items: MenuBarItem[];
}

export type IpcKind = 'invoke' | 'send' | 'event' | 'local';

type Schema = { [NS in keyof Api]: { [M in keyof Api[NS]]: IpcKind } };

export const API_SCHEMA = {
  sessions: {
    list: 'invoke',
    save: 'invoke',
    saveMany: 'invoke',
    delete: 'invoke',
    folders: 'invoke',
    createFolder: 'invoke',
    renameFolder: 'invoke',
    deleteFolder: 'invoke',
    onChanged: 'event'
  },
  snippets: {
    list: 'invoke',
    save: 'invoke',
    saveMany: 'invoke',
    delete: 'invoke',
    createFolder: 'invoke',
    renameFolder: 'invoke',
    deleteFolder: 'invoke',
    exportFile: 'invoke',
    importFile: 'invoke',
    onChanged: 'event'
  },
  credentials: {
    hasPassword: 'invoke',
    setPassword: 'invoke',
    clearPassword: 'invoke'
  },
  settings: {
    get: 'invoke',
    update: 'invoke',
    onChanged: 'event'
  },
  conn: {
    open: 'invoke',
    write: 'send',
    resize: 'send',
    close: 'send',
    special: 'send',
    specials: 'invoke',
    eventLog: 'invoke',
    onData: 'event',
    onStatus: 'event',
    onEventLog: 'event'
  },
  prompts: {
    onPrompt: 'event',
    onCancel: 'event',
    respond: 'send'
  },
  knownHosts: {
    list: 'invoke',
    remove: 'invoke',
    importOpenSsh: 'invoke',
    onChanged: 'event'
  },
  importer: {
    scanPuttyRegistry: 'invoke',
    parsePuttyRegFile: 'invoke',
    scanSshConfig: 'invoke',
    parseJsonFile: 'invoke',
    apply: 'invoke',
    exportPuttyRegFile: 'invoke',
    exportJsonFile: 'invoke'
  },
  sftp: {
    open: 'invoke',
    shellFolder: 'invoke',
    list: 'invoke',
    stat: 'invoke',
    realpath: 'invoke',
    mkdir: 'invoke',
    rename: 'invoke',
    remove: 'invoke',
    chmod: 'invoke',
    presign: 'invoke',
    download: 'invoke',
    upload: 'invoke',
    cancelTransfer: 'send',
    openRemote: 'invoke',
    close: 'send',
    onProgress: 'event',
    onConflict: 'event',
    resolveConflict: 'send',
    find: 'invoke',
    cancelFind: 'send',
    onFind: 'event',
    syncCompare: 'invoke',
    syncApply: 'invoke',
    edit: 'invoke',
    stopEdit: 'send',
    onEdit: 'event'
  },
  local: {
    list: 'invoke',
    stat: 'invoke',
    home: 'invoke',
    mkdir: 'invoke',
    rename: 'invoke',
    remove: 'invoke',
    copy: 'invoke',
    open: 'invoke',
    reveal: 'invoke',
    watch: 'invoke',
    unwatch: 'send',
    onChanged: 'event',
    startDrag: 'invoke'
  },
  keys: {
    generate: 'invoke',
    inspect: 'invoke',
    convert: 'invoke'
  },
  vault: {
    list: 'invoke',
    inspectText: 'invoke',
    addKeyText: 'invoke',
    addKeyFile: 'invoke',
    rename: 'invoke',
    delete: 'invoke',
    forgetPassphrase: 'invoke',
    status: 'invoke',
    setMaster: 'invoke',
    changeMaster: 'invoke',
    removeMaster: 'invoke',
    unlock: 'invoke',
    lock: 'invoke',
    activity: 'send',
    reset: 'invoke',
    exportFile: 'invoke',
    importFile: 'invoke',
    exportKey: 'invoke',
    listLogins: 'invoke',
    addLogin: 'invoke',
    updateLogin: 'invoke',
    deleteLogin: 'invoke',
    onChanged: 'event'
  },
  serial: {
    listPorts: 'invoke'
  },
  s3: {
    profiles: 'invoke'
  },
  shells: {
    list: 'invoke'
  },
  dialog: {
    openFile: 'invoke',
    openFiles: 'invoke',
    openDirectory: 'invoke',
    saveFile: 'invoke',
    saveTextFile: 'invoke'
  },
  app: {
    info: 'invoke',
    openExternal: 'invoke',
    openPath: 'invoke',
    showItemInFolder: 'send',
    setBackgroundMaterial: 'send',
    setThemeSource: 'send',
    systemPrefersDark: 'invoke',
    onSystemThemeChanged: 'event',
    toggleFullscreen: 'send',
    onFullscreenChanged: 'event',
    setUiScale: 'send',
    takeOpenRequests: 'invoke',
    setReloadSnapshot: 'send',
    takeReloadInfo: 'invoke',
    onOpenRequest: 'event',
    getState: 'invoke',
    setState: 'invoke',
    readClipboard: 'invoke',
    writeClipboard: 'send',
    beep: 'send',
    listFonts: 'invoke',
    readFileDataUrl: 'invoke',
    logDirectory: 'invoke',
    log: 'send',
    onCloseRequested: 'event',
    confirmClose: 'send',
    quit: 'send'
  },
  update: {
    check: 'invoke'
  },
  window: {
    minimize: 'send',
    toggleMaximize: 'send',
    close: 'send',
    isMaximized: 'invoke',
    onMaximizedChanged: 'event',
    onFocusChanged: 'event',
    setTitle: 'send',
    flash: 'send',
    setTitleBarLayout: 'send',
    setMenuBar: 'send',
    onMenuCommand: 'event',
    onChromeInsets: 'event'
  },
  files: {
    pathsForFiles: 'local'
  }
} as const satisfies Schema;

export function channelOf(ns: string, method: string): string {
  return `${ns}:${method}`;
}
