# Changelog

All notable changes to SSHTermaq. Newest first.

## [1.3.0] - 2026-12-20

### Added
- Snippets: saved commands in folders beside the sessions, run in the active terminal with a click; placeholders, a
  question before running, a pause between lines, session tags, export and import.
- SFTP opened from a terminal starts in the terminal's folder (Linux, macOS and BSD servers), with a "Terminal folder"
  button and a per-session switch.
- Windows: single local terminals as administrator, marked with a shield.
- Windows 11 (22H2 or later): the Mica and Acrylic backgrounds are back.

### Changed
- A folder copies several files at once over SFTP and S3 (4 by default, up to 8).
- The active terminal has the keyboard when you switch back to the app.
- The PuTTY `.reg` export includes the user name and key file of a login from Credentials, and names what it left out.
- Windows: the new-version notice offers the `winget upgrade` command for copies installed for all users.

### Fixed
- Terminals stayed blank after a crash of the graphics process.
- Deleting a session folder that has sessions in it did nothing.
- The interface jumped while "Interface scale" was dragged.
- The first proxy chosen for a session kept port 1080 (HTTP, Telnet, a custom SSH jump host). Sessions saved with it
  must be corrected by hand.
- Esc closed all of Settings while a shortcut was recorded or a font list or login was open.
- The command palette and a tab's menu left the keyboard nowhere when they closed.
- Settings › Credentials was cut off in a narrow window.
- macOS: the Rlogin settings said "Windows user name".

### Known issues
- In a local terminal, Ctrl+C sometimes doesn't stop a program right away, and very fast output can lose some text.
- Deleting a big folder on a server takes long and shows no progress.
- S3: moving a folder has no progress or cancel; an interrupted upload continues only in the same session.

## [1.2.0] - 2026-12-05

### Added
- Credentials (Settings › Credentials): SSH keys (linked files, or pasted keys stored encrypted) and logins (user name
  with a password, key and/or agent), chosen per session; remembered key passphrases; an optional master password;
  export and import in one password-protected file.
- S3 storage in the file manager: Amazon S3 and S3-compatible services, signed in with an access key, environment
  variables, `~/.aws` profiles (assume role with MFA, SSO), a login from Credentials or anonymously; parallel parts,
  "Copy link…", "Copy s3:// path", `s3://` in quick connect and on the command line, self-signed certificates
  remembered like host keys.
- A notice in the title bar when a new version is out: a daily check with GitHub, off in Settings › About or with
  `--no-update-check`, none in the Microsoft Store version.
- "Allow old SHA-1 RSA" for servers older than OpenSSH 7.2; a failed connection points to it.
- Finished transfers show their size, number of files and time; one app-log line per transfer.

### Changed
- Windows: the font picker lists the installed fonts (also those installed for your user only), monospace first, and
  marks suggestions that aren't installed.
- Links ask before they connect and show any local command they would run; the import marks sessions that run a
  command on this computer.
- After a changed host key, the saved password isn't sent, and forwarding and tunnels stay off until you open them.
- A jump host also carries targets named `localhost` / `127.0.0.1` (behind it, they mean the jump host itself).
- Transfers keep the executable permission; links to folders are copied as folders.
- Windows: built with Control Flow Guard and CET shadow-stack compatibility.

### Fixed
- A resumed download could mix two versions of a file that changed on the server.
- After the window reloaded, the old connections stayed open and every tab connected twice.
- Windows: with an installed and a portable copy, a link could open in the other copy's window.
- Host names with shell characters in links and on the command line are refused.
- SOCKS tunnels: a client's unfinished request is limited in size and time.
- A folder download from a server with very deeply nested folders could crash the app.
- Encoded user names in `sftp://` and `scp://` links.
- Resizing the window held up file panels and dialogs.
- PuTTY keys that ask for more than 1 GiB of memory to unlock are refused.
- macOS: local terminals failed with more than about 1,000 open files and connections.
- macOS: fonts you installed yourself showed boxes with the GPU renderer; such terminals now use the DOM renderer.

### Known issues
- Folders with thousands of small files download slowly (one file at a time).
- Windows: Ctrl+C does not stop the AWS CLI in a local terminal.
- The PuTTY `.reg` export leaves out keys and logins from Credentials without saying so.
- S3: moving a folder has no progress or cancel; an interrupted upload continues only in the same session.

## [1.1.0] - 2026-11-14

### Added
- Local terminals: shells on your computer in tabs and split panes (Windows: Command Prompt, PowerShell, Git Bash,
  Cygwin, MSYS2, WSL; macOS: your login shell and those in `/etc/shells`), from a shortcut, the + menu, quick connect
  (`local:bash`) or the command line (`-local`).
- Upload as… / Download as…: copy or move a file or folder under a new name.

### Changed
- Tabs and panes can be renamed (Ctrl+Shift+R / ⇧⌘R, double-click a pane's title); names are kept after a restart.
- Clearer error reports: an error page instead of an empty window, and connections and errors in the app log.
- "Leave out .DS_Store and ._ files" is off by default on new Windows installations.
- Windows: the Mica / Acrylic window backgrounds are switched off for now (the window buttons appeared twice); they
  will return.

### Fixed
- Tabs keep their width instead of shrinking to their title.
- macOS: serial examples show `/dev/cu.*` instead of `COM3`; the saved-password text names the Keychain instead of
  Windows DPAPI.

### Known issues
- Folders with thousands of small files download slowly from distant servers (one file at a time).

## [1.0.0] - 2026-10-20

### Added
- First release, for Windows and macOS: SSH-2, Telnet, Rlogin, Raw and serial connections with PuTTY-style settings,
  `.ppk` keys and PuTTY's command-line options.
- One-click import of PuTTY sessions and host keys (registry, `.reg` files, `~/.putty`) and of `~/.ssh/config`.
- Passwords, key files, keyboard-interactive (2FA), Pageant and ssh-agent; saved passwords encrypted by the system.
- Local, remote and dynamic port forwarding, agent and X11 forwarding, jump hosts and proxies.
- Tabs, split panes, input broadcast, command palette, quick connect, session folders, themes and colour schemes.
- SFTP panel and two-pane file manager: drag and drop, transfer queue, resume, edit on the server, folder sync,
  search, bookmarks; SCP for servers without SFTP.
- `ssh://`, `sftp://`, `scp://` and `telnet://` links.
