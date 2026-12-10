# Security policy

## Supported versions

Security fixes go into the latest release only. To update, use **Check for updates** in the app's Settings, or download the newest installer from the [Releases page](https://github.com/varunbudati/DeskyPet/releases/latest).

| Version | Supported |
| ------- | --------- |
| 1.3.x (latest release) | Yes |
| Anything older than the latest release | No |

## What counts

DesktopPet is a desktop app for Windows, macOS and Linux built with Electron. Its windows run sandboxed with context isolation and a strict Content Security Policy. The app never uses the network on its own. The only requests it makes are the update check, one GET to GitHub's releases API sent only when you click **Check for updates**, and, only when you click **Download and install**, the download of that release's file for your system, which is checked against the SHA-256 checksum GitHub lists for it before it is installed. The checksum catches a damaged or altered download; it comes from the same GitHub release as the file, and the installers are not code-signed, so an update is only as trustworthy as the GitHub account that publishes it.

Reports are welcome about:

- the app itself, including its windows, the preload bridge and the main process;
- the installer, the macOS .dmg, the AppImage and the .deb package;
- cat files and how the app loads them from `%APPDATA%\DesktopPet\cats` (on macOS `~/Library/Application Support/DesktopPet/cats`, on Linux `~/.config/DesktopPet/cats`) (for example, a cat folder that can make the app run code or read files it shouldn't);
- the add-a-cat kit tools in `tools/` that ship with the app;
- the update check and Download and install.

Not in scope:

- problems that need an attacker who can already run programs as you;
- the installer and the macOS app not being code-signed, and the Windows SmartScreen and macOS Gatekeeper warnings that causes. This is known and documented in the README and release notes.

## Reporting a vulnerability

Please don't open a public issue for a security problem. Report it privately through GitHub instead: open the **Security** tab of this repository and choose **Report a vulnerability**, or go straight to <https://github.com/varunbudati/DeskyPet/security/advisories/new>.

Please include:

- the DesktopPet version (shown in Settings), and your Windows or macOS version, or Linux distribution and desktop;
- steps to reproduce, and a sample cat folder if one is involved;
- what an attacker could do with it.

DesktopPet is a personal project maintained by one person, so replies are best effort. Confirmed problems are fixed in a new release, and you'll be credited in the advisory if you'd like to be.
