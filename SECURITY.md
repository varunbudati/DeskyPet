# Security policy

## Supported versions

Security fixes go into the latest release only. To update, use **Check for updates** in the app's Settings, or download the newest installer from the [Releases page](https://github.com/varunbudati/DeskyPet/releases/latest).

| Version | Supported |
| ------- | --------- |
| 1.0.x (latest release) | Yes |
| Anything older than the latest release | No |

## What counts

DesktopPet is a desktop app for Windows and Linux built with Electron. Its windows run sandboxed with context isolation and a strict Content Security Policy. The app never uses the network on its own; the only request it makes is the update check, one GET to GitHub's releases API, sent only when you click **Check for updates**.

Reports are welcome about:

- the app itself, including its windows, the preload bridge and the main process;
- the installer, the AppImage and the .deb package;
- cat files and how the app loads them from `%APPDATA%\DesktopPet\cats` (on Linux `~/.config/DesktopPet/cats`) (for example, a cat folder that can make the app run code or read files it shouldn't);
- the add-a-cat kit tools in `tools/` that ship with the app;
- the update check.

Not in scope:

- problems that need an attacker who can already run programs as you;
- the installer not being code-signed, and the Windows SmartScreen warning that causes. This is known and documented in the release notes.

## Reporting a vulnerability

Please don't open a public issue for a security problem. Report it privately through GitHub instead: open the **Security** tab of this repository and choose **Report a vulnerability**, or go straight to <https://github.com/varunbudati/DeskyPet/security/advisories/new>.

Please include:

- the DesktopPet version (shown in Settings), and your Windows version or Linux distribution and desktop;
- steps to reproduce, and a sample cat folder if one is involved;
- what an attacker could do with it.

DesktopPet is a personal project maintained by one person, so replies are best effort. Confirmed problems are fixed in a new release, and you'll be credited in the advisory if you'd like to be.
