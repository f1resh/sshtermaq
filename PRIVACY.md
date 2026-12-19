# SSHTermaq privacy policy

*Last updated: 20 December 2026*

SSHTermaq is an SSH, Telnet, Rlogin, Raw, serial and S3 storage client that runs on your own computer. It has no account, no
online service and no analytics.

## What SSHTermaq does not do
- It does not collect, send or sell any information about you or how you use it.
- It contains no telemetry, crash reporting, advertising or tracking.
- It does not contact any server of its developer, so the developer receives nothing from it. The only connection
  the app makes on its own is the version check described below.

On Windows the app's window shows its interface with Microsoft Edge WebView2, a component of Windows. Microsoft's
diagnostic-data settings in Windows apply to WebView2 as they do to Windows itself.

## What stays on your computer
SSHTermaq keeps these in its data folder (Windows: `%APPDATA%\SSHTermaq`; macOS:
`~/Library/Application Support/SSHTermaq`), and nowhere else:
- your saved sessions, folders, snippets (as plain text) and settings;
- trusted host keys;
- passwords you choose to save, encrypted for your user account (Windows DPAPI; on macOS with a key kept in your
  login Keychain);
- keys and logins you keep in Credentials: a linked key file only by its path; pasted keys, stored passwords and
  remembered passphrases encrypted for your user account, and also with your master password when you set one. An
  export of Credentials goes only into the file you choose, encrypted with the password you give;
- session logs, only when you turn logging on for a session;
- an application log of program events and of the connections you open (server address and port, start, end and errors) and of finished file transfers (the file or folder name, its size and the time it took), which contains no user names or passwords and is never sent anywhere.

Deleting the data folder (or uninstalling the app from the Microsoft Store, which removes its package data) removes all
of it.

## Connections you make
SSHTermaq connects only to the hosts, proxies, jump hosts, serial ports and S3 storage services you configure, and
sends them what the connection needs (for example your user name and the authentication you choose). For an S3
session that signs in with an AWS profile, it may also ask AWS's sign-in services for temporary credentials (AWS STS,
or IAM Identity Center for single sign-on), as the AWS command-line tools do. What those servers do with it is
governed by their owners' policies.

Links in the app (such as the project page on GitHub) open in your web browser; GitHub's own privacy statement applies
there.

## Checking for new versions
Once a day at most, a few seconds after it starts, SSHTermaq asks GitHub for the latest published release of the
project (one HTTPS request to `api.github.com/repos/f1resh/sshtermaq/releases/latest`). Nothing about you or your
computer is sent beyond what any HTTPS request shows (your IP address), and the request names the app only as
`SSHTermaq`, without its version. The answer is compared with the running version on your computer; if a newer one
exists, the app says so and links to its release page. It never downloads or installs anything by itself. GitHub's own
privacy statement applies to the request.

You can turn the check off in Settings › About ("Check for new versions"). The Microsoft Store version makes no check
at all: the Store updates it.

## Children
SSHTermaq is a technical tool and does not knowingly handle information about children.

## Changes and contact
Changes to this policy are published in this file, in the project's repository. Questions:
[open an issue](https://github.com/f1resh/sshtermaq/issues) on GitHub.
