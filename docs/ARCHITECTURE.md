# SSHTermaq — Architecture & contributor contract

A modern, tabbed SSH/Telnet/Rlogin/Raw/Serial client with PuTTY's feature set plus PuTTY session import. It runs on
Windows; the macOS port (Intel and Apple Silicon) builds on the same code, with everything OS-specific in
`native/src/platform` (see [platform/README.md](../native/src/platform/README.md)).

```
SSHTermaq (C++20; Windows: Win32 + WebView2; macOS: AppKit + WKWebView)
├─ app/        composition root, HostController (window policy: allowed origins, close confirmation, placement),
│              core bridge handlers, CLI, embedded UI table, build info (the window, WebView2 host, WinMain,
│              single instance and dialogs: platform/ui)
├─ bridge/     JSON message router  <── web view messages ──>  UI (React + xterm.js, ui/)
├─ store/      sessions.json, settings.json, state.json, known_hosts.json, credentials.json (DPAPI), vault.json,
│              snippets.json
│              (Credentials: keys as links or stored, encrypted, text)
├─ session/    SessionManager: connections, charset, local echo/edit (ldisc), session logging, prompts
├─ transport/  Telnet, Rlogin, Raw, Serial, Local (a shell in a pseudo-terminal)  (+ TransportFactory)
├─ net/        Winsock helpers, proxies (SOCKS4/4a/5, HTTP, Telnet, local command, SSH jump)
├─ ssh/        libssh transport: auth (agent/Pageant, keys, kbd-int, password), host keys, PTY,
│              port forwarding L/R/D, X11, agent forwarding, SFTP task posting
├─ keys/       key loading (OpenSSH/PEM/PPK v2/v3), PPK read/write, keygen (PuTTYgen equivalent)
├─ putty/      PuTTY registry/.reg import + export, PuTTY host key conversion
├─ importers/  ~/.ssh/config, JSON backup, OpenSSH known_hosts, import apply logic + bridge handlers
├─ sftp/       file manager backend on SSH connections: RemoteFs over SFTP or SCP, transfer engine (queue,
│              conflicts, resume, move), find, synchronize, edit with auto-upload
├─ localfs/    local:* bridge handlers for the file manager (the OS side: platform/ui/LocalFs)
└─ platform/   OS-specific code only (platform/README.md): sys/ (files, sockets, pseudo-terminals: ConPTY /
               openpty, ...), ui/ (dialogs, shell, drag & drop of local files with internal drops)
```

Linking: everything is static, including the C/C++ runtime (`/MT`), except libssh, which ships as `ssh.dll`
(LGPL: replaceable) with its own static runtime. Custom vcpkg triplet `triplets/x64-windows-st.cmake`. Because
`ssh.dll` has a separate heap, memory allocated by libssh must be released with libssh functions
(`ssh_string_free_char`, `ssh_key_free`, `sftp_attributes_free`, ...), never with `free()`.

Dependencies (vcpkg manifest `vcpkg.json`, installed into `vcpkg_installed/`): libssh 0.12 (OpenSSL 3, zlib),
OpenSSL 3.6, zlib, nlohmann-json 3.12, WebView2 SDK (Windows only), Catch2 3. libssh sources (for reference while
implementing) are in `vcpkg_installed/vcpkg/blds/libssh/src/libssh-0-e5f4972781.clean/`.

UI: `ui/` — Vite + React 19 + TypeScript 5.9 + zustand + xterm.js 5.5 (+ fit/webgl/search/web-links/unicode11
addons) + lucide-react icons. The built UI (`ui/dist`) is embedded in the executable and served from memory
(`cmake/EmbedUi.cmake`, `app/UiResources.h`, `app/HostController`): on Windows as resources of `SSHTermaq.exe`, served
for `https://app.sshtermaq.local/` by WebView2's `WebResourceRequested` (`HostWindowWin::serveUiResource`); on macOS
as two sections of `SSHTermaq.app`'s executable (`-sectcreate`), served for `sshtermaq://app/` by a
`WKURLSchemeHandler` (`HostWindowMac`). There is no `ui` folder on disk (dev: `--dev-url http://localhost:5173`).

Terminal renderer: WebGL (default) or DOM (Settings › Terminal › Renderer); WebGL falls back to DOM when its context
is lost or unavailable, and for a font a canvas can't draw. WebGL draws every glyph on a canvas first, and WKWebView
gives canvases only the system fonts and the page's web fonts, so a font the user installed (a Nerd Font in
`~/Library/Fonts`) would be drawn in a fallback font with boxes for its icons. `ui/src/terminal/canvasFont.ts` measures
the font list on a canvas and in the page; different widths keep that pane on DOM, and the Renderer setting says so.
WebView2 gives canvases the installed fonts, so on Windows the check always passes. Cost, measured on an M1 (one pane,
a full screen redrawn at 60 Hz): the same 60 fps, about 30% CPU with WebGL and 45% with DOM; output speed is the same
(xterm.js parsing is the limit, not drawing).

When the graphics process crashes, the connections go on and WebGL usually comes back by itself. Terminals with the
same font and colours share one atlas of drawn characters, though, and xterm.js keeps that atlas, now empty, when more
than one terminal uses it: all of them, and new ones, would show no text. So `termSession.ts` (`renewWebgl`) gives every
terminal a new renderer, and with it a new atlas, once the contexts are back; "Reset terminal" does the same by hand.

Version: set only in `CMakeLists.txt` (`project(SSHTermaq VERSION x.y.z)`). On every build `cmake/BuildInfo.cmake`
writes `build/<preset>/generated/st_build_info.h` (version, build number = commit count, short commit hash with
`-dirty`), used by `native/res/windows/app.rc` (file version `x.y.z.<build>`) and `app/BuildInfo.h`, which adds the link time
from the PE header and feeds `app:info`, the startup log line and `--version`. The manifest is generated from
`native/res/windows/app.manifest.in` at configure time. Details: [BUILDING.md](BUILDING.md#9-versions-and-build-ids).

## Contracts (read before writing code)

| Contract | File(s) |
|---|---|
| Domain types (TS) | `ui/src/shared/types.ts` |
| Defaults / normalisation (TS) | `ui/src/shared/defaults.ts` |
| Bridge API + wire format | `ui/src/shared/ipc.ts` (API_SCHEMA lists every channel) |
| Domain types (C++ mirror) | `native/src/core/Types.h` — JSON names/enums/defaults MUST match the TS files |
| Bridge (C++) | `native/src/bridge/Bridge.h` |
| Transport interface + threading rules | `native/src/transport/Transport.h` |
| Prompts | `native/src/session/Prompter.h`, `prompts::*` helpers in `core/Types.h` |
| Module public headers | each module's `.h` in `native/src/**` (stubs exist for all of them) |
| UI stores | `ui/src/store/workspace.ts`, `ui/src/store/ui.ts`, `ui/src/store/data.ts` |
| Terminal handles | `ui/src/terminal/registry.ts` |
| UI primitives + tokens | `ui/src/components/ui/*`, `ui/src/styles/global.css` (CSS variables only, no hard-coded colours) |

Rules:
1. **Public signatures in contract headers / TS contract files are frozen.** You may *add* functions, members,
   fields, files. If you truly must change an existing signature, keep the old one working and note it in
   `docs/notes/<module>.md`.
   *Recorded exception, the platform split (2026):* every declaration that carried an OS type moved into
   `native/src/platform` or changed to an OS-neutral type, without keeping the old form: sockets are
   `sys::SocketHandle` (was `SOCKET`), native windows `void*` handles (was `HWND`), `runApp` takes UTF-8 arguments
   (was `wchar_t** argv`), `widen()`/`narrow()` are private to `platform/win`, `core/Win.h` is gone, and
   `MainWindow`, `Dialogs`, `LocalFs`, `DragDrop` and the Winsock / serial / agent / proxy-command code live in
   `platform/` (the window's policy in `app/HostController`). The wire format and `core/Types.h` did not change.
2. **Only edit files you own** (table below). Need something from another module? Use its declared API; if it's
   missing, write the need into `docs/notes/<your-module>.md` ("Requests") and work around it.
3. Adding a field to SessionConfig/AppSettings requires updating BOTH `types.ts`/`defaults.ts` AND `Types.h`.
   Only the owners listed below may do that (C++ types: owner `host`; TS types: owner `ui-dialogs`) — other
   modules file a request.
4. All strings crossing the bridge are UTF-8 JSON. Paths are UTF-8 strings; convert them with `sys::toPath()` /
   `sys::fromPath()` (`platform/sys/Fs.h`), never through `std::wstring` or `path::string()`.
5. Never block the UI thread (no network, no disk-heavy work, no waiting on prompts). Use `Bridge::handleAsync`
   or your own threads.
6. Never log secrets (passwords, passphrases, private keys) to the event log, app log or session log.
7. Tests must only use localhost. The user's real PuTTY registry may be **read** (never written) — tests that
   read it must not print hostnames/usernames, only counts.
8. **OS-specific code lives only in `native/src/platform`** (and `native/tests/platform`): OS headers, Win32 /
   POSIX / Cocoa types, `#if` on the OS or compiler, wide strings. Everything else uses the OS-neutral headers in
   `platform/sys` and `platform/ui`; CMake picks each OS's implementation folders. The CTest `platform_boundaries`
   enforces it; `cmake/platform_allowlist.txt` lists what has not moved yet (only the Windows test support, until the
   macOS port of the test servers) and may only shrink.
9. No new third-party dependencies without a note in `docs/notes/` (vcpkg/npm installs are coordinated).
10. **Layers:** `platform/sys` (tier 0) includes only the standard library and other `platform/sys` headers;
    `platform/ui` (tier 1) may also use `core/Types.h`, `core/Strings.h`, `core/Threading.h` and `core/Log.h`.
    Platform code never includes module headers (bridge, store, ssh, ...): modules call the platform, and the
    platform reports back through callbacks (e.g. `ui::HostWindow`'s hooks, connected by `app/HostController`).
11. **Never change a stable identifier** (below) to tidy up or refactor: existing installs depend on it.

### Bridge
Channel = `namespace:method` from `API_SCHEMA`. Invoke args are positional JSON arrays (optional trailing args
may be absent/null). Events are pushed with `bridge.emit("ns:onX", Json::array({...callback args}))`.
Every invoke/send channel in `API_SCHEMA` must have exactly one C++ handler (owner in the table).

**Transport per host.** Both directions carry the same JSON messages (`ui/src/shared/ipc.ts`); only the way they cross
into the page differs:

| | Page → host | Host → page |
|---|---|---|
| Windows (WebView2) | `chrome.webview.postMessage` | `PostWebMessageAsJson`, one message at a time |
| macOS (WKWebView) | `webkit.messageHandlers.st.postMessage` | `callAsyncJavaScript` with the queued messages as one JSON array string (page: `JSON.parse`); at most ~1 MB per call and 4 calls in flight, the rest waits in the host |

**A reloaded page.** When the page's renderer process dies, the host loads the page again (`HostWindowWin`'s
`ProcessFailed`, `HostWindowMac`'s `webViewWebContentProcessDidTerminate`). The new page knows nothing of the old one's
tabs, so `app/PageHandover` (from `HostController::onPageLoading`) closes the old page's connections and file sessions
without a word to the new page (`SessionManager::closeForPageReset`, `SftpService::closeForPageReset`: no more data,
status, prompts or progress for them), and `Bridge::newPage()` drops every answer and queued message meant for the old
page (its request ids start at 1 again). The page keeps its workspace in the host's memory (`app:setReloadSnapshot`,
never on disk); the new page asks `app:takeReloadInfo` once, reopens those tabs with new connections and says so.
Taking over the live connections instead is planned for 1.4.0 ([notes/v1.4.0.md](notes/v1.4.0.md)).

**Administrator terminals (Windows).** Windows elevates processes, not terminals, so a local terminal with
`local.elevated` runs in a helper: the app starts its own executable again through the administrator prompt
(`SSHTermaq.exe --admin-terminal <pipe>`, no window), and that process hosts the ConPTY and exchanges input, output, size
and exit code over a named pipe (`platform/win/sys/ElevatedPty.h`, behind `sys::pty::Options::elevated`; the transport
and the UI see an ordinary local terminal). One helper and one prompt per terminal; the helper ends with it and when the
app goes away. Only elevated administrators can open the pipe, the app talks only to the process it started, and the
helper only to its own executable. **Accepted risk:** the app's window belongs to a normal process, so other programs of
the same user could control it and, through it, the administrator's shell. Windows Terminal avoids this by not mixing
the two in a window; Windows' `sudo` (inline) and gsudo accept it, as here. So nothing is elevated without being asked
for, a restored tab waits for Enter, and the terminal is marked in the tab, the pane and the status bar. When the app
itself runs as administrator no helper is needed and every local terminal is marked (`app:info`'s `adminTerminals`).

**Keyboard focus.** `ui/src/terminal/terminalFocus.ts`: the active terminal takes the keyboard when the window comes to
the front, when a menu closes and leaves it nowhere, and when the command palette closes (before the chosen command
runs, so what that opens can take it); not from a dialog, a menu or a text field.

**Mica / Acrylic (Windows 11 22H2+).** `HostWindowWin::applyBackdrop` sets the DWM backdrop and extends the frame over
the whole window; the web view's background is transparent, so the backdrop shows where the page is translucent
(`withMaterial` in `ui/src/theme/applyTheme.ts`: title bar, status bar and sidebar only). Two rules keep it clean:
- `WS_SYSMENU` is off while a backdrop shows. Otherwise Windows draws its own window buttons under the page's. The
  window menu goes with that style, so the window opens it itself (`showWindowMenu`: Alt+Space, the taskbar, a
  right-click on the title bar).
- The window itself is painted black, also under the web view. Windows adds its colour to the backdrop, and black
  counts as transparent; the white painted before the page loads would turn the backdrop light grey.

Full screen has no backdrop. `app:info` says whether the system has backdrops (`backgroundMaterials`); without them the
saved setting is kept but not applied, and the Settings row says what it needs.

**Credentials lock by themselves.** `app/VaultAutoLock` locks the vault (`Vault::lock`) after
`behavior.lockCredentialsMinutes` without input in SSHTermaq (0 = never, the default), and at once when the computer is
locked, handed to another account or goes to sleep. The page reports input (`vault:activity`, `ui/src/store/activity.ts`, at
most every 5 s and only while a time is set); the clock runs in the host, as the timers of a hidden page are slowed down.
The window reports the computer through `HostWindow::onSystemLocked`: `WM_WTSSESSION_CHANGE` and `WM_POWERBROADCAST` on
Windows, `com.apple.screenIsLocked` and `NSWorkspace`'s sleep and user switch notifications on macOS.

**A key by its name.** `-i credentials:<name>` (`app/Cli`) sets the session's `ssh.auth.keyId`. Any `-i` replaces the key
and the login of the session it is used with; of a login only the user name stays.
The other way round, `-l user` or `user@host` with a session that uses the login of someone else keeps the login's key and
agent, but not its stored password. An unknown name is no reason not to
connect: the request goes on without a key and carries `error`, which the page shows.

**The version check.** `update:check` (`app/UpdateCheck`, in CoreHandlers) makes one HTTPS request through
`sys/Http` (WinHTTP / NSURLSession, the system's proxy settings, 10 s, at most 1 MB) for GitHub's
`repos/f1resh/sshtermaq/releases/latest`, reads the tag strictly as N.N.N (drafts and pre-releases are not offered),
compares it with the running version and returns the release page it builds itself (never a URL from the answer).
When to ask is the page's choice (`ui/src/store/updates.ts`: 5 s after start, then once a day; the times, a skipped
version and "remind me tomorrow" in `state.json` under `updateCheck`; the setting `behavior.checkForUpdates`). It is
refused in a Store package (`sys::installChannel()`: `GetCurrentPackageFullName`) and with `--no-update-check`
(`app:info` says so in `installChannel` / `updateChecks`); `ui/scripts/app.mjs` passes that flag unless asked not to.
The notice offers an upgrade command where one fits: Homebrew's for a cask, `winget upgrade f1resh.SSHTermaq` for the
Windows installer's copy (its uninstall entry under HKLM names the folder the app runs from, `win/sys/InstalledCopy`).
A zip, a portable copy and one installed for a single user only get the release page.

**macOS decision** (step B3 of the port, measured with [native/tools/hostprobe](../native/tools/hostprobe/README.md)):
`callAsyncJavaScript` moves about 225 MB/s, 4× what xterm.js can render, passes the messages as data (never as
script source) and its completions give backpressure. Rejected: `evaluateJavaScript` (as fast, but the messages
become script code to compile), a page-driven pull through `WKScriptMessageHandlerWithReply` (25% slower; every
request must be answered and a dead pull loop stops delivery silently), and a streamed `fetch` over the
`sshtermaq://` scheme (12 MB/s, seconds of latency).

**Title bar and menus per host.** `ui/src/shared/platform.ts` is the UI's one switch between the hosts.
- **Windows:** the page's title bar is a CSS `app-region` drag area with HTML caption buttons, and the app's commands
  are behind the logo button.
- **macOS:** the native traffic lights sit over the page's bar. `window:setTitleBarLayout` tells the host the bar's
  height (the lights are centred in it) and its drag areas, which the host hit-tests on mouse-down because WKWebView
  ignores `app-region`; the page keeps room for the lights (`window:onChromeInsets`). The app's commands are in the
  native menu bar (`window:setMenuBar` / `window:onMenuCommand`, `ui/src/commands/menubar.ts`), its shortcuts use ⌘
  (`MAC_KEYBINDINGS` in `ui/src/shared/defaults.ts`) and are shown as Mac symbols; Option types characters in the
  terminal unless "Use Option as Meta key" is set.

### Threading
UI thread = the host window's event loop (Windows: Win32 message loop + WebView2; macOS: the main run loop, where
`Dispatcher::post` uses a run-loop source in the common modes: the GCD main queue stops while a modal panel runs, so
nothing would reach the page) + bridge handlers. Each connection has its own I/O thread (owned by
its Transport). Prompts block the transport thread, never the UI thread. Long bridge work → `handleAsync`
(shared ThreadPool: 4 workers, up to 16 while all are busy, the extra ones end after a minute idle) or a dedicated
thread. Waiting for something to settle uses a `Debouncer` (its own thread), never a sleeping pool job (the window
size while resizing). `Dispatcher::post` marshals to the UI thread.

### Connection data path
```
UI keystroke ─conn:write─▶ SessionManager ─▶ LineDiscipline (echo/edit) ─▶ charset encode ─▶ Transport::write
Transport::onData(bytes) ─▶ SessionLog ─▶ Decoder(charset) ─▶ batch ─conn:onData─▶ xterm.write(string)
```
connId = `<paneId>#<generation>` (the UI restarts a pane by bumping the generation).

**A changed host key.** When the user accepts a host key that differs from the stored one (once or saved), that one
connection sends no saved, login or `-pw` password (the prompt says why), asks for no agent or X11 forwarding (and
refuses an agent channel the server opens anyway), and holds its tunnels until the user picks Special Commands > Open
this session's tunnels (`tunnels:open`, listed only then). `ConnectResult::hostKeyChanged` carries it from
`SshConnector` to the transport; each jump host decides for itself. A new (unknown) key changes nothing.

**Dynamic tunnels (SOCKS).** A client must send a complete SOCKS4/4a/5 request within 30 s and in at most 1 KiB
(`kSocksHandshakeTimeoutMs`, `kSocksMaxHandshake` in `ssh/SshTransport.h`), or it is closed with an event-log line.

### Logs
| Log | Where | What goes in |
|---|---|---|
| App log | `<data>/logs/sshtermaq.log` (`core/Log.h`); past 2 MB, the next start keeps it as `sshtermaq.1.log` | start (version, OS, web view), storage problems, crashes and failed jobs; each connection's start, warnings, errors and end (how long, why), named by connId, protocol and `host:port`, never the user name; failed bridge calls (channel and message, once a minute per kind); the UI's own errors (`app:log`, `ui/src/bridge/reportError.ts`, the error boundary) |
| Event log | per connection, in memory (2,000 entries), Event log window | everything a connection reports (`Transport` `onLog`); gone when the connection is closed |
| Session log | the file the session's Logging settings name | what the session's logging mode records (printable output, all data, or SSH debug messages) |

Never secrets in any of them (rule 6).

### Stable identifiers
Names and values that users' installs and data already depend on. They look like strings to tidy up; changing one
breaks existing installs. Change one only with a migration that reads the old value.

| Identifier | Where | What breaks if it changes |
|---|---|---|
| DPAPI entropy `SSHTermaq/credentials/v1:6f1d…` (Windows) | `native/src/platform/win/sys/SecretWin.cpp` | every saved password and encrypted proxy password becomes unreadable |
| Keychain item: service `SSHTermaq`, account `credentials-key` (macOS) | `native/src/platform/mac/sys/SecretMac.cpp` | the same: the key is not found, saved passwords are lost |
| Secret names in `credentials.json`: `session:<id>:password`, `vault:key:<id>` (a stored key of Credentials), `vault:key:<id>:passphrase` (a key's remembered passphrase), `vault:login:<id>:password` (a login's stored password), `vault:master` (the master password record: Argon2id parameters, salt, check value); with a master password each Credentials secret is `mp1:` + base64(AES-256-GCM nonce, ciphertext, tag; the secret's name as associated data). The exported Credentials file (`*.sshtcred`): `{"format": "SSHTermaq credentials", "version": 1, "kdf": {argon2id m t p salt}, "cipher": "aes-256-gcm", "data"}`, its payload sealed with "SSHTermaq credentials v1" as associated data | `native/src/store/Credentials.h`, `native/src/store/Vault.h` | saved passwords, stored keys, remembered passphrases and logins' passwords are no longer found or no longer open; old exported files no longer import |
| `enc:` prefix of encrypted proxy passwords | `native/src/store/Store.cpp` | stored proxy passwords are read as plain text |
| Second start (Windows): the mutex `Local\SSHTermaq-<key>` (the key: SHA-256 of the data folder, `app/App.cpp`), the window class `SSHTermaqMainWindow`, its properties `SSHTermaq.Instance` and `SSHTermaq.Instance.<key>`, and the `WM_COPYDATA` id `STR2` with "key, cwd, command line" (`STRC` without the key: 1.1.0 and older, sent only to an unmarked window, refused by 1.2.0) | `native/src/platform/win/ui/AppWin.cpp`, `HostWindowWin.h` | a second start of another version no longer reaches the running window, or starts a second instance on the same data folder |
| Data folder `SSHTermaq` (`%APPDATA%\SSHTermaq`, `~/Library/Application Support/SSHTermaq`), portable `portable.flag` / `data` next to the exe, `SSHTERMAQ_DATA_DIR` | `native/src/app/Paths.cpp` | sessions, settings and known hosts are not found; portable copies and scripts stop working |
| Data file names `sessions.json`, `settings.json`, `state.json`, `known_hosts.json`, `credentials.json`, `vault.json`, `snippets.json` and their `version` fields | `native/src/store/Store.cpp`, `native/src/store/Snippets.cpp` | the same; a format change needs a version bump and a reader for the old version |
| JSON field names and enum values of `SessionConfig` / `AppSettings` | `ui/src/shared/types.ts`, `native/src/core/Types.h` | saved sessions and settings lose those values (they are stored as these names) |
| Backup format tag `sshtermaq-sessions`; snippets export format tag `sshtermaq-snippets` | `native/src/importers/Importers.cpp`, `native/src/store/Snippets.cpp` | exported backups / snippet files no longer import |
| Partial download suffix `.st-partial` and its record `.st-partial.info` (JSON: `remote`, `size`, `mtime`) | `native/src/sftp/TransferEngine.cpp` | interrupted downloads no longer resume (they start over) |
| Microsoft Store identity `PavelAKulov.SSHTermaq` and publisher | `scripts/windows/AppxManifest.xml.in` (set by Partner Center) | the Store no longer accepts the package as an update |
| Installer `AppId` `{6C8B2E0B-…}` | `scripts/windows/installer.iss`, `native/src/platform/win/sys/InstalledCopy.h` | an upgrade installs a second copy instead of replacing the first; the update notice no longer offers winget |
| macOS bundle identifier `io.github.f1resh.sshtermaq` | `native/res/macos/Info.plist.in` | macOS treats it as another app: the local network permission is asked again, macOS's own files for the app (caches, saved window state) start over, and the Homebrew cask's `zap` paths no longer match |
| Package names: Store ID `9PPK5DXCRQRC`, winget `f1resh.SSHTermaq`, Homebrew `f1resh/tap/sshtermaq` | the Store listing, the `f1resh/homebrew-tap` repository | install commands in the README, on the website and in lists, and the upgrade command the app offers (`ui/src/store/updatesModel.ts`), stop working |

## Module ownership

| Module (agent) | Owns |
|---|---|
| `ssh` | `native/src/ssh/**`, `native/tests/ssh/**` |
| `net` | `native/src/net/**`, `native/src/transport/{Telnet,Rlogin,Raw,Serial,Local}*`, `native/src/session/LineDiscipline.*`, `native/tests/net/**` |
| `keys-import` | `native/src/keys/**`, `native/src/putty/**`, `native/src/importers/**`, `native/tests/{keys,putty}/**`, `native/tests/fixtures/**` |
| `host` | `native/src/app/**`, `native/src/store/**`, `native/src/core/Types.*` (additions), `native/res/**`, `native/tests/{store,app}/**`, `CMakeLists.txt` (additions only) |
| `session` | `native/src/session/{SessionManager,Charset,SessionLog}.*`, `native/src/transport/TransportFactory.*`, `native/tests/session/**` |
| `s3` | `native/src/s3/**`, `native/src/sftp/S3Fs.*`, `native/tests/s3/**`, `native/tools/tests3server/**`, `ui/src/components/dialogs/session/sections/S3Sections.tsx`, `ui/src/components/files/LinkDialog.tsx` |
| `sftp` | `native/src/sftp/**`, `native/src/localfs/**`, `native/tests/sftp/**`, `ui/src/components/files/**`, `ui/src/bridge/mock/{sftp,local}.ts` |
| `platform` | `native/src/platform/**`, `native/tests/platform/**`, `cmake/CheckPlatformBoundaries.cmake`, `cmake/platform_allowlist.txt`, `triplets/**` |
| `testinfra` | `native/tests/support/**`, `scripts/**` |
| `ui-shell` | `ui/src/App.tsx`, `ui/src/components/{titlebar,sidebar,layout,palette,welcome,statusbar,quickconnect,snippets}/**`, `ui/src/commands/**`, `ui/src/theme/**`, `ui/src/store/**` (keep exported APIs), `ui/src/bridge/mock/{index,core,snippets}.ts` |
| `ui-terminal` | `ui/src/terminal/**`, `ui/src/bridge/mock/conn.ts` |
| `ui-dialogs` | `ui/src/components/dialogs/**`, `ui/src/shared/types.ts` + `defaults.ts` (additions), `ui/src/bridge/mock/{importer,keys}.ts` |

Bridge handler ownership: `conn:*`, `prompts:*` → session · `importer:*`, `keys:*`, `knownHosts:importOpenSsh` →
keys-import · `sftp:*`, `local:*` → sftp · `s3:*` → host (`s3:profiles` in CoreHandlers) · everything else (`sessions`, `snippets`, `credentials`, `settings`, `knownHosts` list/remove,
`serial`, `dialog`, `app`, `update`, `window`) → host. The host's composition root calls `registerConnHandlers`,
`registerImportHandlers`, `SftpService::registerHandlers`, `LocalFsService::registerHandlers` and its own core
handlers, and calls `ui::dialogs::init` and `ui::dnd::init` once the main window exists (`ui::UiThread` sets up
the UI thread: OLE on Windows).

## File manager

An SSH terminal can also show the lighter SFTP side panel (`ui/src/components/sftp/SftpPanel.tsx`, one per tab, toggled with `pane.sftp`):
it opens its own `sftp:open` session on the terminal's connection and shares transfers and conflict questions with the
file manager through `filesStore`. A file manager tab is a workspace pane of kind `files` (always alone in its tab). It works on the connection of
the terminal it was opened from (`linkedPaneId`, no second login) or on a connection of its own: a shell-less copy
of the session (`noShell`, no tunnels / X11 / agent forwarding) opened by `ui/src/components/files/filesConn.ts`.
On that connection `sftp:open` picks the protocol (`ssh.fileProtocol`: auto = SFTP, falling back to SCP).

Opened from a terminal (the panel, a linked file manager), the server side starts in the folder the terminal's shell
is in (`ssh.sftpFollowShell`, on by default; `ui/src/components/files/startFolder.ts`), else in `ssh.sftpStartPath`,
else home; a start folder that doesn't list falls back the same way. `sftp:shellFolder {connId}` (`sftp/ShellFolder`)
asks the server with one exec channel on that connection (`exec sh -c '<one-line script>'`, so `$PPID` is the
connection's sshd process whatever the login shell): the terminal's shell is sshd's only child with a terminal
(tpgid > 0 in `ps -A -o pid= -o ppid= -o tpgid= -o comm=`), the leader of that terminal's foreground group must be a
known shell (so a shell at its prompt, nested shells included; mc / tmux / vim / `su` / a running command are not),
and its folder comes from `/proc/<pid>/cwd`, else `lsof -Fn`. The answer is read between marker lines (`~/.bashrc`
may print first) within 2 s; anything else is `{reason}`, never an error, and both go to the connection's event log
(`SessionManager::logEvent`). Only asked on open and by the "Terminal folder" button: the panel does not follow `cd`.
`ExecChannel` (one command on an exec channel, bounded steps on the connection thread) is shared with `ScpFs`.

Native layering (`native/src/sftp`):

- `RemoteFs` — protocol-neutral remote file access. `SftpFs` (libssh sftp, pipelined `RemoteFile`) and `ScpFs`
  (POSIX `sh -c` scripts on exec channels for browsing — `ls -la` parsed by `ScpProtocol` for GNU / BSD /
  BusyBox / plain formats — and the scp protocol, one `scp -f` / `scp -t` channel per file). Every libssh call runs
  in bounded steps on the connection thread through `SshTransport::post`, so the terminal on the same connection
  stays responsive.
- `SftpPipe` — a second SFTP channel for folders of many files. libssh's open, stat, close and set-times calls wait for
  the server on the connection thread, so they never overlap and a small file costs 4 to 6 round trips. `SftpPipe`
  speaks SFTP v3 itself for these per-file calls: requests are written to the channel, answers come through its data
  callback and wake the thread that asked; the connection thread never waits. A download needs two round trips (open;
  size and data), an upload three (exists?; open; data, close and time). `RemoteFs::parallel()` hands it out, opened by
  the first folder; nullptr for SCP, or when the server refuses a second channel (then one file at a time, as before).
  S3 returns itself: its calls are separate requests anyway. Single files still go through `SftpFs`.
- `TransferEngine` — one queue per remote session (1–6 workers); inside a folder up to "Files at once in a folder" (1–8)
  files under way: folders first, level by level, then the small files, with at most one file of 8 MB or more beside
  them. The first error stops the others, recursive planning (reported as `listing` with the
  files found so far, before the copy starts; downloads onto a disk that ignores letter case number the names that
  differ only in case; uploads may leave out macOS Finder's `.DS_Store` / `._*` files), conflict policy per request
  (ask → `sftp:onConflict` / `sftp:resolveConflict`, one question per request at a time, "apply to all"), resume
  (`.st-partial` files, continued by themselves only when their `.st-partial.info` record matches the remote file's
  path, size and time; SFTP offset writes), move, synchronize deletes, throttled `sftp:onProgress`. Folder walks
  follow links to folders unless their real path leads back into the tree (counted in `skippedLinks`); every remote
  walk (download, delete, find, synchronize) stops past 64 levels or 1,000,000 entries (`checkTreeLimits`). New
  remote files get the local permission bits (macOS; 0644 from Windows), downloads the remote executable bits.
- `FindSync` — glob search (`sftp:find` → `sftp:onFind` batches) and the pure synchronize comparison
  (`compareTrees`) with local / remote walkers. `EditWatcher` logic lives in `SftpService` (temp copy polled every
  500 ms, upload after a quiet period; a changed server copy asks first).
- Drag & drop: local files are a native drag (`platform/ui/DragDrop`: Explorer / Finder take them; drops back on our
  own window are cancelled and handed to the page as "internal"); server items are the page's own drag, which only
  the two panes take, so they never leave the window (to Explorer / Finder: through the local pane or F5). Files from
  Explorer / Finder dropped on a pane or the SFTP panel come in through `files:pathsForFiles`.

Tests: `native/tests/sftp` (transfers, conflicts, resume, move, find, sync, edit, SCP against real GNU `ls` and
OpenSSH `scp` run through Git for Windows' `sh.exe` by the test server; the terminal folder script run by that shell
with stand-in `ps` / `readlink` / `lsof` describing a server's processes), `native/tests/platform/win/ui` (local
files, drag & drop of local files). `st_testserver --sftp off --exec-shell git` serves an SCP-only server.

## S3 storage

An S3 session (`Protocol::S3`, `SessionConfig.s3`) has no terminal: opening it opens a file manager tab, and the UI
drives it like any files pane (`conn:open` → status → `sftp:open`).

- `native/src/s3` (`st_s3`, linked by `st_session`):
  - `SigV4`: AWS Signature Version 4, headers and presigned URLs. Over HTTPS bodies are `UNSIGNED-PAYLOAD`; over
    plain HTTP they are hashed.
  - `Xml`: a small reader for S3 / STS answers.
  - `AwsConfig`: the `~/.aws` files (`AWS_CONFIG_FILE`, `AWS_SHARED_CREDENTIALS_FILE`).
  - `Credentials`: one `CredentialProvider` for keys, the environment, profiles (static keys, `credential_process`,
    assume role through `source_profile` chains / `credential_source = Environment` with MFA, IAM Identity Center
    from `~/.aws/sso/cache`) and anonymous. Temporary credentials are fetched again 5 minutes before they expire.
  - `S3Client`: the REST calls. It retries throttling, 5xx and dropped connections, follows a bucket's region, fixes
    clock skew and refreshes expired credentials once.
  - `S3Transport`: a `Transport` (`asS3()`) that does the sign-in and the certificate question at connect time. It
    holds an `S3Connection` (HTTP session, client, bucket, part size) for the file manager.
- `platform/sys/Http.h`: WinHTTP (Windows) / NSURLSession (macOS). The OS does TLS, the system's root certificates and
  the system proxy; a session can also use no proxy or an HTTP proxy. A certificate the system does not trust is
  accepted only when pinned: its SHA-256 is saved in Known hosts with key type `x509-sha256`. The check runs after
  the handshake and before anything is sent.
- `native/src/sftp/S3Fs`: the third `RemoteFs`, so transfers, conflicts, find, synchronize and edit work unchanged.
  - Paths: `/bucket/key` (or `/key` when the session names a bucket). Folders are `/`-separated prefixes; an empty
    `folder/` object marks a new folder.
  - Downloads: 8 MB ranges, `parallelParts` at a time, handed on in file order, each with `If-Match: <ETag>`.
  - Uploads: one PUT, or a multipart upload. A failed one stays open and continues on the next upload of the same
    file in the session; a cancelled one is aborted (`RemoteWriter::cancel`, which the engine calls for the user's
    cancel; parts that fail because the abort cancelled them do not count as a failure).
  - Times: an upload keeps the file's own time in the object's metadata (`x-amz-meta-mtime`). Reading it back is
    one `HEAD` per file, so a folder shown in the file manager or the side panel (`RemoteFs::listForView`) has
    the listing's time, when the object was uploaded. `stat`, downloads, conflicts and synchronize read the original
    time.
  - Rename / move: a server-side copy, then a delete (`UploadPartCopy` above 5 GB).
  - All requests run on a pool of at most 16 threads per session.
  - Capabilities tell the engine and the UI what differs: `resumeUploads` false, `atomicWrites` true, no `chmod` or
    `symlinks`, `presign` (`sftp:presign`, "Copy link…"), `rootIsBuckets`.
- UI:
  - session editor: `sections/S3Sections.tsx`, with service presets and `s3:profiles` for the profile picker;
  - Quick connect `s3://bucket/folder`, also on the command line;
  - the certificate prompt (`CertificateDialog`);
  - the file manager: no Permissions column, the bucket list read-only, `LinkDialog`.

## Snippets

Saved commands that are typed into the active terminal (1.3.0). They live in their own file, not in the sessions.

- `native/src/store/Snippets` (`Store::snippets()`): `snippets.json` (`{version: 1, snippets, folders}`), written
  atomically; a corrupt file is set aside as for the other stores. The snippets have their own folder tree (empty
  folders are kept in `folders`). Path helpers shared with the session folders are in `store/FolderPaths.h`.
  - `normalize`: defaults, the name of a nameless snippet (its first line, cut to 40 characters), `pauseMs`
    clamped to 50–10000, an unknown `syntax` is `auto`, `variables` (`[{name, value, ask}]`) without nameless or
    repeated ones.
  - Session tags: `sessionIds` and `sessionFolders` (a folder tags its subfolders too). `Store` keeps them in step
    with the sessions: a renamed session folder renames the tag, a deleted session or folder removes it.
  - Export / import: `{"format": "sshtermaq-snippets", version, exportedAt, snippets, folders}`. Import gives every
    snippet a new id, skips one that is already there (same folder, name, text and variables), names a clash "Name (2)" and drops
    tags of sessions this computer doesn't have. Not part of the sessions' JSON backup. Shortcuts are not stored by
    an import but handed back (`shortcuts: [{id, shortcut}]`): only the UI knows the commands' key bindings, so it
    gives the snippets those that are free (`assignImported`).
- Bridge (`CoreHandlers.cpp`): `snippets:list`, `save`, `saveMany`, `delete`, `createFolder`, `renameFolder`,
  `deleteFolder`, `exportFile`, `importFile` (the last two ask for the file when no path is given) and the event
  `snippets:onChanged`.
- UI: `ui/src/components/snippets/`.
  - `snippetModel.ts` (pure, unit-tested): placeholders (`{{host}}`, `{{user}}`, `{{port}}`, `{{session}}`, asked
    `{{?Name}}` / `{{?Name:default}}`), variables, the writes of a run, the panes it reaches, why it can't run, tags, the
    password warning and the tree.
  - Variables: `{{name}}` in the text stands for the value of the snippet's variable `name`. One without a value (and
    without "Ask each time"), and anything else in double braces, is typed as written: Docker, Ansible and Helm use the
    same braces. The text says which there are; `VariablesEditor.tsx` shows a row for each name in it and stores only
    those with a value or the tick.
  - `shortcuts.ts` (pure, unit-tested): a snippet's `shortcut` is a chord of `commands/chords.ts`, stored with the
    snippet. What it may be (not a command's, another snippet's, the system's or one for typing), the next free one of
    Alt+Shift+1..9 (macOS ⌥⌘1..9; an import turns one into the other). `installKeybindings` looks for a snippet when no
    command has the keys; not in a dialog, the palette or a text field.
  - `syntax.ts` (pure, unit-tested): the language of a text (its own signs, then the tagged sessions' shells, else sh)
    and its coloured pieces, for sh, PowerShell and the Command Prompt. No library. `SyntaxText.tsx` shows them;
    `CodeArea` there is a text field with transparent letters under the same text in colour, so both must lay out their
    letters the same way (`.code-area` in `snippets.css`). Off for the whole app: `appearance.highlightSnippets`.
  - `runSnippet.ts`: a run asks for values, asks first when the snippet says so, then writes through `conn:write`
    to the pane (every connected pane of the tab with Ctrl/Cmd, or when the tab broadcasts). Without a pause the
    whole text is one write; with one, one write per line. Lines end with `\r`, as Enter does; charset conversion
    and local echo are the connection's, as for typing.
  - `SnippetsView.tsx` is the sidebar's second list (Sessions | Snippets, `useUi.sidebarView`); the list, the
    "This session" filter and collapsed folders are remembered in `state.json` (`sidebar.view`,
    `snippets.onlySession`, `snippets.collapsed`). A row's arrow shows the whole text under it (`SnippetText`); which
    ones are open is kept for the window only (`useOpenedSnippets`). `SnippetEditor.tsx`, `SnippetValuesDialog.tsx`; the store is
    `useSnippets` in `store/data.ts`. The command palette lists snippets as "Snippet: <name>".
  - Mock backend: `bridge/mock/snippets.ts`.

Tests: `native/tests/store` (Snippets section), `snippetModel.test.ts`, `shortcuts.test.ts`, `syntax.test.ts`, `ui/e2e/snippets.spec.ts`.

## Building & testing

```powershell
# UI
cd ui; npm run typecheck; npm test; npm run build          # build -> ui/dist (embedded into the exe by the native build)
node scripts/shot.mjs --name <you> --out ../artifacts/<you>.png [--steps my-steps.mjs]   # mock-mode screenshot (headless Edge)

# Native — use YOUR OWN build dir (build/<module>) so parallel builds don't collide
$cmake = "C:\Program Files\Microsoft Visual Studio\2022\Community\Common7\IDE\CommonExtensions\Microsoft\CMake\CMake\bin\cmake.exe"
& $cmake --preset vs -B build/<module>                      # configure once (fast; vcpkg already installed)
& $cmake --build build/<module> --config Debug --target st_<lib> -- /nologo /v:minimal /m
& $cmake --build build/<module> --config Debug --target st_test_<module> -- /nologo /v:minimal /m
build/<module>/Debug/st_test_<module>.exe                   # Catch2: add "[tag]" or a test name to filter
```
Libraries: `st_platform_sys st_core st_bridge st_platform_ui st_store st_net st_transport st_keys st_ssh st_session st_putty st_localfs st_sftp st_app`,
executable `SSHTermaq`. Sources are globbed — new `.cpp` files in your folders are picked up automatically.
Tests: `native/tests/<module>/*.cpp` → `st_test_<module>`; `native/tests/support` (TestSshServer, TestEchoServer,
TestScriptServer, TempDir) is linked into every test exe. `ST_FIXTURES_DIR` points at `native/tests/fixtures`.
If the build fails in a file you don't own, another agent is mid-edit: wait a minute and retry; don't touch it.

Reference tools available locally: PuTTY 0.83 (`C:\Program Files\PuTTY\{putty,plink,pscp,psftp,puttygen,pageant}.exe`),
OpenSSH client tools (`C:\Windows\System32\OpenSSH\ssh-keygen.exe`, `ssh.exe`). `plink -batch` is a handy reference
client against the test SSH server (e.g. to validate PPK files we write).

## PuTTY feature parity checklist

Status as of 1.0.0 (all items implemented and covered by native/UI tests or end-to-end checks).
Known gaps: GSSAPI, SSH-1, SUPDUP, bare ssh-connection, SSH certificates, connection sharing, ML-KEM key exchange
(disabled: libssh client issue).

- [x] Protocols: SSH-2, Telnet, Rlogin, Raw, Serial (SUPDUP / bare ssh-connection / SSH-1: not supported)
- [x] Saved sessions (+ folders), "Default Settings" template, duplicate session, restart session, CLI `-load`
- [x] Logging: off / printable / all output / SSH debug; placeholders &Y &M &D &T &H &P &S; overwrite/append/ask; flush
- [x] Terminal: auto-wrap, implicit CR/LF, local echo & line editing (auto/on/off), answerback (^E), bell (none/system/visual/sound), scrollback, remote title
- [x] Keyboard: Backspace ^H/^?, Home/End standard/rxvt, function key modes (ESC[n~, Linux, Xterm R6, VT400, VT100+, SCO, xterm), disable app cursor/keypad, Ctrl+Alt=AltGr
- [x] Window/appearance: font, size, cursor block/underline/bar + blink, fixed title, close on exit always/never/clean, warn on close, full screen
- [x] Translation: remote charset (UTF-8, ISO-8859-x, CP125x, KOI8, CP437/866, Shift_JIS, EUC, GBK, Big5...), CJK ambiguous width
- [x] Selection: copy-on-select, right-click paste or menu, middle click, word separators, rectangular (Alt+drag), Shift+Insert / Ctrl+Insert
- [x] Colours: schemes, bold-as-bright, PuTTY 22-colour import, custom scheme editor
- [x] Connection: keepalives, TCP_NODELAY, SO_KEEPALIVE, IPv4/IPv6/auto, logical host name, TERM, terminal speed, env vars, auto-login username
- [x] Proxy: SOCKS4/4a, SOCKS5 (+auth), HTTP CONNECT (+auth), Telnet, local command, SSH jump; exclusions; localhost; DNS at proxy
- [x] SSH: remote command, no shell, compression, cipher/kex/hostkey/mac preferences, host key cache + verification prompts (new/changed), logical host name for keys
- [x] SSH auth: Pageant + Windows OpenSSH agent, private keys (PPK v2/v3 + OpenSSH/PEM, passphrase), keyboard-interactive, password, banner, saved passwords (DPAPI)
- [x] SSH: agent forwarding, X11 forwarding (fake cookie checked per connection, real cookie from Xauthority; display
  by Unix socket - also XQuartz's launchd path - or TCP), port forwarding L/R/D (+accept from other hosts, IPv4/IPv6), PTY allocation on/off
- [x] Serial: line, speed, data/stop bits, parity, flow control; Telnet: active/passive, keyboard specials, Return=NEWLINE; Rlogin: local username
- [x] Special commands menu (Break, EOF, IGNORE, signals, telnet AYT/Synch/EC/EL/GA/NOP/AO/IP/SUSP/EOR/EOF...)
- [x] Context menu: event log, new/duplicate/restart session, saved sessions, change settings, copy all, clear scrollback, reset terminal, full screen
- [x] PSFTP/PSCP → SFTP side panel + file manager tab (WinSCP-style): local + server panes, SFTP with SCP fallback, copy/move (F5/F6, drag & drop between the panes and in from Explorer, local files out), conflicts (ask/overwrite/newer/skip/resume/rename), resume, edit with auto-upload, synchronize, find, bookmarks, chmod; PuTTYgen → keygen/convert/inspect; Pageant → agent support
- [x] Import: PuTTY registry sessions + Default Settings + SSH host keys, .reg files, export to .reg; ~/.ssh/config; OpenSSH known_hosts; JSON backup
- [x] CLI: `-ssh -telnet -rlogin -raw -serial [user@]host -P -l -pw -i -load -L -R -D -A -a -X -x -C -4 -6 -N -m -sercfg`, `sftp://` / `scp://` URLs
- [x] Modern: tabs (reorder, colours, rename, title from terminal / session name / host), split panes, broadcast input, command palette, quick connect, sidebar (folders, search, drag & drop), app themes + terminal schemes, Mica / Acrylic on Windows 11, settings UI, custom keybindings, reconnect, workspace restore, find, zoom, portable mode
