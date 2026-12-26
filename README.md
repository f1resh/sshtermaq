<p align="center">
  <img src="native/res/icon-256.png" width="112" alt="SSHTermaq icon">
</p>

<h1 align="center">SSHTermaq</h1>

<p align="center">
  <b>A modern, PuTTY-compatible SSH client for Windows and macOS: tabs, split panes and a built-in file manager,
  with your PuTTY sessions imported in one click.</b>
</p>

<p align="center">
  For sysadmins, network engineers and developers who know PuTTY and want the same settings in a modern workspace,
  on the PC and on the Mac. It also speaks Telnet, Rlogin, Raw TCP and serial ports, opens local shells and browses S3 storage.
</p>

<p align="center">
  <a href="https://github.com/f1resh/sshtermaq/releases/latest"><img alt="Latest release" src="https://img.shields.io/github/v/release/f1resh/sshtermaq?label=release"></a>
  <a href="https://github.com/f1resh/sshtermaq/releases"><img alt="Downloads from GitHub" src="https://img.shields.io/github/downloads/f1resh/sshtermaq/total?label=downloads"></a>
  <a href="LICENSE"><img alt="MIT License" src="https://img.shields.io/github/license/f1resh/sshtermaq"></a>
  <br>
  <a href="#download"><img alt="Windows 10 and 11" src="https://img.shields.io/badge/Windows-10%20%7C%2011-0078D6?logo=data:image/svg%2bxml;base64,PHN2ZyB4bWxucz0naHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmcnIHZpZXdCb3g9JzAgMCAxNiAxNic+PHBhdGggZmlsbD0nd2hpdGUnIGQ9J00wIDBoNy41djcuNUgwek04LjUgMEgxNnY3LjVIOC41ek0wIDguNWg3LjVWMTZIMHpNOC41IDguNUgxNlYxNkg4LjV6Jy8+PC9zdmc+"></a>
  <a href="#download"><img alt="macOS 12 and later" src="https://img.shields.io/badge/macOS-12%2B-000000?logo=apple&logoColor=white"></a>
</p>

<p align="center">
  <a href="#download"><b>Download for Windows and macOS</b></a> ·
  <a href="https://f1resh.github.io/sshtermaq/">Website</a> · free and open source
</p>

<p align="center">
  <a href="https://apps.microsoft.com/detail/9PPK5DXCRQRC"><img src="https://get.microsoft.com/images/en-us%20dark.svg" width="180" alt="Get it from Microsoft"></a>
</p>

<p align="center">
  <img src="docs/images/split-panes.png" width="900" alt="SSHTermaq on macOS: the session sidebar and a tab split into a live system monitor and an access log">
</p>

## Why SSHTermaq

- **Everything PuTTY does.** PuTTY's session settings, keyboard modes, `.ppk` keys, Pageant and command-line options.
  Your PuTTY sessions and trusted host keys come over in one click, from the registry, a `.reg` file or `~/.putty`,
  and so do the hosts in `~/.ssh/config`.
- **A modern workspace.** Tabs, split panes, input broadcast to all panes, a command palette, quick connect, sessions
  in folders with search, snippets (saved commands that run with one click), and your tabs restored at the next start.
- **Local shells next to your servers.** PowerShell, cmd, Git Bash, WSL or zsh in the same tabs and split panes as
  your SSH sessions; on Windows also as administrator.
- **A file manager built in.**
  - An SFTP panel next to any SSH terminal, on the terminal's own connection (no second login). It opens in the
    folder your shell is in.
  - A WinSCP-style two-pane tab with drag and drop, a transfer queue, resume, edit-on-server and folder sync.
  - Falls back to SCP on routers and other servers without SFTP.
  - S3 storage too: Amazon S3 and S3-compatible services, in the same file manager.
- **Keys and logins in one place.** Credentials keeps your SSH keys and logins, chosen per session, with remembered
  passphrases, an optional master password and an encrypted export.
- **Tunnels and jump hosts.** Local, remote and dynamic (SOCKS) port forwarding, agent and X11 forwarding, jump hosts,
  and SOCKS, HTTP and Telnet proxies.
- **One app on Windows and macOS.**
  - About a 5 MB download, with nothing else to install on Windows 11 or macOS.
  - The macOS app is signed and notarized by Apple.
- **Your look.** 15 app themes, 30 terminal color schemes, a scheme editor and configurable shortcuts.

## See it in action

<p align="center">
  <img src="docs/images/demo.gif" width="900" alt="Connecting to a server from the sidebar, running a deploy snippet, then splitting the tab and following a live access log with another snippet">
</p>

| | |
|---|---|
| <img src="docs/images/demo-file-manager.gif" alt="Downloading a folder by drag and drop, then uploading a large file, in the two-pane file manager"> | <img src="docs/images/demo-broadcast.gif" alt="Typing one command into three panes at once with input broadcast"> |
| **File manager:** drag and drop both ways, with the transfer queue | **Broadcast input:** one command, every pane |

## Screenshots

| | |
|---|---|
| <img src="docs/images/file-manager.png" alt="Two-pane file manager with two downloads in the transfer queue"> | <img src="docs/images/sftp-panel.png" alt="SFTP panel beside a terminal"> |
| **File manager:** this computer and the server side by side, with the transfer queue | **SFTP panel** beside the terminal, on the same connection |
| <img src="docs/images/putty-import.png" alt="Importing sessions from PuTTY"> | <img src="docs/images/session-tunnels.png" alt="Session editor on the SSH tunnels page"> |
| **PuTTY import:** sessions and host keys in one click | **Session editor:** PuTTY's settings, including tunnels |
| <img src="docs/images/broadcast.png" alt="Three panes running the same command with broadcast input on"> | <img src="docs/images/welcome.png" alt="Welcome screen with quick connect, recent sessions and the Snippets list in the sidebar"> |
| **Split panes** with broadcast input | **Welcome screen:** quick connect, recent sessions, and your snippets beside them |
| <img src="docs/images/snippets.png" alt="The Snippets list beside a terminal in which two snippets have run"> | <img src="docs/images/snippet-values.png" alt="A snippet asking for the number of lines and the log before it runs"> |
| **Snippets:** saved commands, run with one click | **Placeholders:** a snippet can ask for values before it runs |
| <img src="docs/images/s3-file-manager.png" alt="The file manager with this computer on the left and an S3 bucket on the right"> | <img src="docs/images/credentials.png" alt="Settings › Credentials listing keys and logins"> |
| **S3 storage** in the same file manager | **Credentials:** keys and logins in one place |

The screenshots are from macOS; the Windows version looks the same apart from the window buttons. The hosts, users
and files in them are made up.

## Download

| Where | How | Updates |
|---|---|---|
| **Microsoft Store** (Windows 10 1809+ / 11) | [SSHTermaq in the Microsoft Store](https://apps.microsoft.com/detail/9PPK5DXCRQRC) | automatic, by the Store |
| **winget** (Windows 10 1809+ / 11) | `winget install f1resh.SSHTermaq` | `winget upgrade f1resh.SSHTermaq` |
| **Homebrew** (macOS 12+) | `brew install --cask f1resh/tap/sshtermaq` | `brew upgrade --cask sshtermaq` |
| **GitHub** (Windows and macOS) | the files of the [latest release](https://github.com/f1resh/sshtermaq/releases/latest), below | download the new version and install it over the old one |

From the command line:

```bash
# macOS (Homebrew)
brew install --cask f1resh/tap/sshtermaq

# Windows (winget): the installer from GitHub
winget install f1resh.SSHTermaq

# Windows: the Microsoft Store version, through winget
winget install --id 9PPK5DXCRQRC --source msstore
```

Updating keeps your sessions and settings. Use one way per PC: the Store version and the installer from GitHub are
separate installations, each with its own entry in the Windows app list. `winget install f1resh.SSHTermaq` runs the
installer from GitHub, for all users (Windows asks for administrator rights once). Homebrew picks the Apple silicon or
Intel build by itself.

### From GitHub

Get the files from the [latest release](https://github.com/f1resh/sshtermaq/releases/latest).

| System | File |
|---|---|
| Windows 10 / 11 (x64) | `SSHTermaq-<version>-setup.exe` (installer), or `SSHTermaq-<version>-win-x64.zip` (unzip and run) |
| macOS 12+, Apple silicon (M1 and later) | `SSHTermaq-<version>-mac-arm64.dmg` (or `.zip`) |
| macOS 12+, Intel | `SSHTermaq-<version>-mac-x64.dmg` (or `.zip`) |

- **Windows:**
  - The Windows files on GitHub are not code-signed yet. SmartScreen may show "Windows protected your PC"; click
    **More info → Run anyway**. The Microsoft Store version is signed by Microsoft and does not show this.
  - Windows 10 needs the Microsoft Edge WebView2 Runtime; SSHTermaq offers the download if it is missing. Windows 11
    has it built in.
- **macOS:** open the `.dmg` and drag SSHTermaq to Applications.

## Features

| Area | What you get |
|---|---|
| Protocols | SSH-2, Telnet (full option negotiation), Rlogin, Raw TCP, Serial (COM ports on Windows, `/dev/cu.*` on macOS, all line settings) |
| Local terminal | Shells on this computer in tabs and split panes, on Windows also one by one as administrator (marked with a shield): Command Prompt, Windows PowerShell, PowerShell 7, Git Bash, Cygwin, MSYS2 and WSL distributions on Windows (Windows 10 1809+, ConPTY); your login shell (zsh), bash and the others in `/etc/shells` on macOS. Found automatically; any other program as a custom command line. Open with Ctrl+Shift+\` (macOS ⇧⌘T) or from the + menu; save them as sessions with a start folder and environment variables. Also from quick connect (`local:bash`, `local:pwsh`) and the command line (`-local`). New local terminals open in the folder the current shell reports (OSC 7, or OSC 9;9 for PowerShell and cmd), when it reports one. Restored tabs wait for Enter instead of starting shells by themselves |
| SSH auth | Key files (OpenSSH, PEM, PuTTY PPK v2/v3 incl. Argon2 encrypted), agents (Pageant and the Windows OpenSSH agent; ssh-agent on macOS), keyboard-interactive (2FA), password; saved passwords encrypted for your user account (Windows DPAPI, macOS Keychain) |
| Credentials | SSH keys (linked key files, or pasted keys stored encrypted) and logins (user name with a password, a key and/or an agent) in Settings › Credentials, chosen per session ("Sign in with") or for a whole folder ("Use login ›"); S3 sessions can sign in with logins too. Remembered key passphrases, an optional master password (locked at every start, asked once; locks again after a time without input, if you choose one), and export / import in one password-protected file. Stored secrets are encrypted for your user account (Windows DPAPI, macOS Keychain), and also with the master password when one is set |
| Host keys | Known-hosts store with new/changed-key prompts (SHA256 + MD5), logical host names, import from PuTTY and OpenSSH `known_hosts`; servers older than OpenSSH 7.2 (SHA-1 `ssh-rsa` only) with a per-session switch, which a failed connection points to. After a changed host key is accepted, the saved password is not sent and forwarding and tunnels stay off |
| Forwarding | Local (-L), remote (-R) and dynamic SOCKS4/4a/5 (-D) port forwarding, agent forwarding, X11 forwarding (the server only gets a fake cookie; the X server gets the real one from Xauthority, or none) |
| Proxies | SOCKS 4/4a/5 (with auth), HTTP CONNECT, Telnet proxy, local proxy command, SSH jump host (`localhost` behind it means the jump host itself); exclusion lists |
| Terminal | PuTTY keyboard modes (Backspace, Home/End, function-key variants, app cursor/keypad), local echo/line editing, charsets (UTF-8, ISO-8859-x, CP125x, KOI8, CP437/866, Shift_JIS, GBK, Big5, ...), bell modes, answerback, find, zoom, copy-on-select, right-click paste, bracketed paste, multi-line paste warning |
| Sessions | Folders, colors, notes, duplicate, restart, renamable tabs and split panes (Ctrl+Shift+R, macOS ⇧⌘R; double-click a pane's header; kept after a restart, optionally), split panes with a title bar and close button, broadcast input to all panes, workspace restore, reconnect, session logging (printable / all / SSH debug, PuTTY `&H &Y &M &D &T &P` placeholders) |
| Snippets | Saved commands in their own folder tree beside the sessions (Alt+Shift+S, macOS ⌥⌘S). Click one to type it into the active terminal, Shift+click to insert it without Enter, or Ctrl+click (macOS ⌘-click) to send it to every pane of the tab. Placeholders `{{host}}`, `{{user}}`, `{{port}}` and `{{session}}` are filled in, and `{{?Name:default}}` asks for a value first. Optional confirmation, a pause between lines, and tags that filter the list to the current session. Also in the command palette and from a terminal selection; export / import |
| File manager | See the next table |
| Appearance | 15 app themes (the default is the neon-on-black SSHTermaq Neon), 30 terminal color schemes, custom scheme editor, configurable keybindings; on Windows 11 (22H2 or later) an optional Mica or Acrylic background for the title bar, sidebar and status bar; terminal fonts chosen from those installed (monospace first), with suggestions that aren't installed marked and linked |
| Keys | Key generator (Ed25519, RSA, ECDSA), inspect and convert between OpenSSH and PPK; save a new key straight to Credentials, or link the file it was saved to |
| Import/export | PuTTY registry and `.reg` files, PuTTY for macOS / Unix's `~/.putty`, `~/.ssh/config` (ProxyJump, forwards, ...), JSON backup; export sessions to a PuTTY `.reg` file, with the user name and key file of a login from Credentials; what PuTTY can't hold is named. Sessions that would run a command on this computer are marked, with the command shown |
| Links | `ssh://`, `sftp://`, `scp://` and `telnet://` links open in SSHTermaq, after asking (any local command they would run is shown) |
| New versions | Once a day the app asks GitHub whether a newer version is out and shows a chip in the title bar (release page, the winget or Homebrew upgrade command where it fits, remind me tomorrow, skip this version). It never downloads anything; turn it off in Settings › About. The Microsoft Store version is updated by the Store instead |

The file manager:

| Part | What you get |
|---|---|
| Two ways to open it | An SFTP side panel next to any SSH terminal, on the terminal's own connection (no second login); or a WinSCP-style tab with this computer on the left, the server on the right and the transfer queue below, on its own connection or on a terminal's |
| Starts where you are | Opened from an SSH terminal, the panel and the file manager start in the folder the shell is in (after `cd`) on Linux, macOS and BSD servers; while a program runs in the terminal (mc, tmux, vim, `sudo`) or on other servers, in the session's initial folder. "Terminal folder" goes there again later. A per-session switch turns it off |
| Fast with many small files | A folder copies several files at once (4 by default, up to 8), over SFTP and S3. On a server far away that is several times faster than one after another |
| Protocols | SFTP, with automatic fallback to SCP for servers without SFTP (routers, BusyBox, Dropbear); S3 storage (next row) |
| S3 storage | Amazon S3 and S3-compatible services (presets for Cloudflare R2, Backblaze B2, Wasabi, DigitalOcean Spaces and MinIO, or any endpoint) in a file manager tab. Sign in with an access key, environment variables, an `~/.aws` profile (assume role with MFA, IAM Identity Center / SSO), a login from Credentials, or anonymously. Buckets at the top (or one bucket and a start folder), large files in parallel parts, "Copy link…" (a link valid for 1 hour to 7 days), "Copy s3:// path", self-signed certificates remembered like host keys, the system's proxy or an HTTP proxy. The list shows when each file was uploaded; downloads, conflicts and synchronize use the original time |
| Copying and moving | F5 / F6 or drag and drop: between the panes, and from Explorer, Finder or the desktop onto either pane. Local files can also be dragged out. "Upload as…" / "Download as…" (right-click) copy one item under a new name, or move it ("… as and delete …"). Files keep their executable permission; links to folders are copied as folders |
| Conflicts and resume | Overwrite / if newer / skip / resume / rename questions; interrupted transfers resume (a download only when the file on the server is unchanged) |
| Transfer times | A finished transfer shows its size, number of files and time (hover: average speed, start and end); failed and cancelled ones say how long they ran. The app log has one line per transfer |
| File operations | Browse, rename, delete, permissions, bookmarks, find files on the server |
| Editing on the server | Opens a server file in your editor and uploads it on every save |
| Synchronizing folders | Shows a preview first |

### Command line (PuTTY compatible)

```
SSHTermaq.exe [-ssh|-telnet|-rlogin|-raw|-serial] [user@]host[:port] [-P port] [-l user] [-pw password]
               [-i key.ppk] [-load "Saved Session"] [-L|-R|-D spec] [-A|-a] [-X|-x] [-C] [-4|-6] [-N]
               [-m file] [-sercfg 115200,8,n,1,N] ...
SSHTermaq.exe -i "credentials:work laptop" user@host              (a key of Settings › Credentials, by its name)
SSHTermaq.exe ssh://user@host:2222   telnet://host   @"Saved Session"
SSHTermaq.exe sftp://user@host/var/www   scp://user@router        (open the file manager)
SSHTermaq.exe -local ["git bash" | pwsh | "<command line>"]       (a local terminal; alone: the default shell)
SSHTermaq.exe s3://bucket/folder                                 (S3: the environment's keys, else the default profile)
SSHTermaq.exe --version                                          (version and build id, also -V)
SSHTermaq.exe --no-update-check                                  (no version check in this run)
```
On macOS the program is `/Applications/SSHTermaq.app/Contents/MacOS/SSHTermaq`, with the same options. A second
invocation opens a new tab in the already running window.

### Requirements

- **Windows 10 or 11 (x64)** with the Microsoft Edge WebView2 Runtime, which Windows 11 includes.
  - The program is two files: `SSHTermaq.exe`, which also contains the user interface, and `ssh.dll` (libssh, kept
    separate so it can be replaced under the LGPL).
  - Everything else, including the C/C++ runtime and OpenSSL, is linked in statically, so no Visual C++
    Redistributable is needed.
- **macOS 12 or later**, on Apple silicon or Intel (separate downloads). libssh is the bundled
  `Contents/Frameworks/libssh.*.dylib`.

### Data and portable mode

Settings, sessions, snippets and trusted host keys live here:
- Windows: `%APPDATA%\SSHTermaq`. The Microsoft Store version keeps it in its own app storage instead
  (`%LOCALAPPDATA%\Packages\PavelAKulov.SSHTermaq_…\LocalCache\Roaming\SSHTermaq`); uninstalling it removes that too.
- macOS: `~/Library/Application Support/SSHTermaq`.

`--data-dir <folder>` (or the `SSHTERMAQ_DATA_DIR` environment variable) uses another folder; separate data folders
run side by side.

On Windows, a file named `portable.flag` next to `SSHTermaq.exe` keeps everything in a `data` folder beside the program
instead.

Keys and passwords stored in Credentials are encrypted for your user account on that computer, so a copied data folder
cannot read them elsewhere. To move them, use Export and Import in Settings › Credentials.

### Privacy

SSHTermaq collects nothing: no accounts, analytics or telemetry. It connects only to the servers and storage you
choose, plus one request a day to GitHub to see whether a new version is out (off in Settings › About; the Microsoft
Store version makes none). Details: [privacy policy](https://f1resh.github.io/sshtermaq/privacy.html).

## Not supported (yet)

GSSAPI/Kerberos authentication, SSH-1, SUPDUP, bare ssh-connection, SSH certificates and connection sharing. The
ML-KEM post-quantum key exchanges are disabled because libssh 0.12's client side fails with them; sntrup761,
curve25519 and ECDH are used instead.

The file manager over SCP (servers without SFTP) has these limits:
- No resume.
- Folders are listed with `ls`, so file names containing line breaks are not shown and times may only be precise to
  the minute.
- The server needs a POSIX shell.

S3 storage in the file manager has these limits: buckets are not created or deleted in the app; no permissions,
links or setting a file's time; an interrupted upload continues only while the session stays open; moving a folder
shows no progress and cannot be cancelled. `s3://` works in quick connect and on the command line, but is not
registered as a link with the system.

Remote-to-remote copies and text-mode (CRLF) transfers are not available.

## Building

- **Native side:** C++20, with libssh 0.12, OpenSSL 3 and zlib. The host is Win32 + WebView2 on Windows and
  AppKit + WKWebView on macOS.
- **UI:** React, xterm.js and zustand. It is built with Vite and embedded in the program.

**Windows** needs:
- Visual Studio 2022 17.14+ with the Desktop C++ workload, which includes CMake and vcpkg 2025-11-19 or newer;
- Node.js 22 LTS;
- the WebView2 Runtime.

Step-by-step setup, Visual Studio usage and troubleshooting: [docs/BUILDING.md](docs/BUILDING.md).

```powershell
# one-time: C++ dependencies (libssh, OpenSSL, zlib, nlohmann-json, WebView2, Catch2)
& "C:\Program Files\Microsoft Visual Studio\2022\Community\VC\vcpkg\vcpkg.exe" install --triplet x64-windows-st --overlay-triplets=triplets --x-install-root=vcpkg_installed

# everything: UI + native Release + dist\SSHTermaq-<version>-win-x64 (+ zip); asks you to check the version first
.\scripts\windows\build.ps1    # -Tests runs the core tests first (-E2E: also the browser tests), -Portable adds portable.flag, -Installer adds setup.exe,
                               # -Sign signs the exe, ssh.dll and the installer (setup: docs/BUILDING.md, section 10)
```

`.\scripts\windows\build.ps1 -Installer` also builds an installer, `dist\SSHTermaq-<version>-setup.exe` (needs Inno
Setup 6).

**macOS** (Apple silicon and Intel builds, macOS 12+): run `scripts/macos/bootstrap.sh` once, then
`scripts/macos/build.sh` for the release zips and disk images. The steps are in
[docs/BUILDING-macos.md](docs/BUILDING-macos.md).

The version is set in one place, `project(SSHTermaq VERSION x.y.z)` in `CMakeLists.txt`. Each build also stamps a
build id from git (commit count and hash), shown in About, in the log and in the program's file properties. See
[docs/BUILDING.md](docs/BUILDING.md#9-versions-and-build-ids).

Development:

```powershell
cd ui; npm install; npm run dev              # UI with a mock backend at http://localhost:5173
cmake --preset vs                            # native Debug build in build\vs
cmake --build build/vs --config Debug --parallel
build\vs\Debug\SSHTermaq.exe --dev-url http://localhost:5173 --devtools
```

## Tests

How everything is tested, the full list of tests and how to run each part: [docs/TESTING.md](docs/TESTING.md).

- **Native (Catch2):** `build\vs\Debug\st_test_*.exe`.
  - What they cover:
    - core, store, CLI, session manager, charsets, logging, sockets, proxies, Telnet/Rlogin/Raw;
    - SSH: all auth methods incl. Pageant, host keys, shell, exec, resize, signals, L/R/D forwarding, jump hosts,
      Credentials (keys, logins, the master password);
    - keys: PPK v2/v3, cross-checked with PuTTY's `plink`;
    - PuTTY import: host-key conversion verified against `ssh-keygen` fingerprints;
    - SFTP; local terminals (ConPTY on Windows, pseudo-terminals on macOS); the host window's policy; the platform layer (files, local files, drag & drop).
    - S3: signing (AWS's test suite), the HTTP client, sign-in methods and the S3 file system, against a fake S3
      service (`st_tests3server`) that checks every request's signature;
  - Integration tests run against an in-process libssh test server (`native/tests/support`), itself validated with
    PuTTY's `plink` and `psftp`.
  - `st_testserver.exe --port 2222 --sftp-root <folder>` runs that server standalone for manual testing (user `test`, password `secret`).
    With `--sftp off --exec-shell git` it is an SCP-only server using Git for Windows' shell, GNU tools and OpenSSH
    `scp`.
  - File manager tests cover transfers, conflicts, resume, move, find, synchronize, edit and SCP.
- **UI (Vitest):** `cd ui; npm test`. Includes the bridge contract test: the native host and the mock backend answer
  the same channels.
- **UI in a browser (Playwright):** `cd ui; npm run test:e2e` runs the UI against the mock backend in Edge, in both
  the Windows and the macOS layout: sessions, terminals, local terminals, the SFTP panel and file manager, import,
  the key generator and settings. `cd ui; npm run coverage` shows the UI's line coverage by area.
- **End-to-end:** `node ui/scripts/app.mjs --steps <file>` drives the real app (Windows: over WebView2's DevTools
  protocol; macOS: a Debug build's automation socket). `ui/scripts/checks/` has checks against the test SSH and S3
  servers and, anonymously, real AWS.

## Architecture

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## License

SSHTermaq is released under the [MIT License](LICENSE).

The release includes third-party components under their own licenses. `THIRD-PARTY-NOTICES.txt` next to the program
lists them with their versions, says where libssh's source code is, and holds every license text:

| Component | License |
|---|---|
| [libssh](https://www.libssh.org/) | LGPL-2.1; shipped as a separate library (`ssh.dll`, on macOS `libssh.*.dylib` in the app), which you may replace with your own build of libssh |
| [OpenSSL](https://www.openssl.org/) | Apache-2.0 |
| [zlib](https://zlib.net/) | zlib |
| [nlohmann/json](https://github.com/nlohmann/json), [React](https://react.dev/), [zustand](https://github.com/pmndrs/zustand), [xterm.js](https://xtermjs.org/) | MIT |
| [Lucide](https://lucide.dev/) icons | ISC |
| [WebView2 SDK](https://developer.microsoft.com/microsoft-edge/webview2/) | BSD-3-Clause |

Session import and the feature set are modelled on [PuTTY](https://www.chiark.greenend.org.uk/~sgtatham/putty/) by
Simon Tatham (MIT). SSHTermaq is not affiliated with the PuTTY project.

## The name

*Your ultimate destination.* The name comes from *terminus ad quem*, Latin for "the end point toward which": where
every connection is headed.
