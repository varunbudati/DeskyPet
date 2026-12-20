# Security policy

## Supported versions

Security fixes go into the latest release only. To update, use **Check for updates** in the app's Settings, or download the newest installer from the [Releases page](https://github.com/varunbudati/DeskyPet/releases/latest).

| Version | Supported |
| ------- | --------- |
| 2.0.x (latest release) | Yes |
| Anything older than the latest release | No |

## What counts

DesktopPet is a desktop app for Windows, macOS and Linux built with Electron. Its windows run sandboxed with context isolation and a strict Content Security Policy. The app never uses the network on its own. The only requests it makes are the update check, one GET to GitHub's releases API sent only when you click **Check for updates**, and, only when you click **Download and install**, the download of that release's file for your system, which is checked against the SHA-256 checksum GitHub lists for it before it is installed. The checksum catches a damaged or altered download; it comes from the same GitHub release as the file, and the installers are not code-signed, so an update is only as trustworthy as the GitHub account that publishes it.

Reports are welcome about:

- the app itself, including its windows, the preload bridge and the main process;
- the installer, the portable Windows zip, the macOS .dmg, the AppImage and the .deb package;
- cat files and how the app loads them from `%APPDATA%\DesktopPet\cats` (on macOS `~/Library/Application Support/DesktopPet/cats`, on Linux `~/.config/DesktopPet/cats`) (for example, a cat folder that can make the app run code or read files it shouldn't);
- `.deskycat` cat files, which the app reads from a stranger, and the in-app cut-out that saves photo poses;
- the add-a-cat kit tools in `tools/` that ship with the app;
- the update check and Download and install.

The 1.9.0 behaviours add no network use and no new dependency. Two things are new on disk and on screen, and both are in scope. The **cat diary** keeps counts per cat and per day (nap time, windows landed on, pets, cuddles, plays, how far she wandered) in `diary.json` next to `settings.json`, written only by the main process (a temporary file, then a rename; a corrupt, empty or oversized file is set aside as `diary.json.bak`). It holds counts, cat ids and dates only: no times of day, no window titles, no display ids, no screenshots. It is read by the app window alone, through an app-window-only channel (`diary:get`), is never sent anywhere, and switching **Keep a diary** off deletes the file. **Day and presence** reads how long the PC has been idle from the system (`powerMonitor`, in the main process only) once a second while Day and presence is on; that number is used to decide whether the cats curl up, is never saved, logged or sent to a window, and nothing records what you typed or clicked. Focus for... shows one silent system notification, "Break time", with no buttons, no sound and no link, and only when a session ends. The cat bed, the bird, the laser dot and the focus ring are drawn in the overlays, are never hit-tested and cannot catch a click, so they cannot take input meant for another app. The only global shortcut added is Esc, and it is held only while you are placing the cat bed.

The photo booth and the IPC guard are in scope too. The booth (the Photo page) draws only the cats, from the brain's last frame that main hands it; it never captures the screen, a window, the desktop or the camera, and nothing in the app calls a capture API. Its handlers (`photo:save`, `photo:copy`, `app:getOpen`) check the PNG header (signature, at most 4096 a side, a pixel cap) before decoding and again after, and Save writes only to the path the user picks in the Save dialog. Every `ipcMain.handle` channel (settings, help and backup, cats, adopt, booth, updates) answers the app window only: a message from an overlay or any other sender is refused with `null` and runs nothing, and a test fails if `main.js` has an unguarded `handle` or an extra `ipcMain.on`. A way around that guard, or a way to get the booth to include anything but the cats, is a report worth sending.

The 1.10.0 cat files, cut-out, welcome and treat add no network use and no new dependency, and these parts are in scope. A **`.deskycat` file is untrusted input**: it is one JSON file, not an archive. Its size is checked (25 MB) before it is parsed. The format and version, every picture's file name (no `..`, no absolute path, no Windows device names) and every picture's declared size are checked before anything is decoded, each picture must be a PNG, JPEG or WebP by its first bytes, and the cat's description goes through the same validation as any cat folder. The cat is staged in a temporary folder inside the data folder, must load through the app's own cat loader with no problems, and only then is renamed into the cats folder. It never overwrites a folder (a name clash gets a new folder name), and the staging folder is always removed. Metadata (PNG text, EXIF and XMP, JPEG and WebP tags, comments) is stripped from the pictures on export and again on import (a JPEG keeps one rebuilt tag: its rotation). Main never opens a path that came from a window: a cat file arrives as bytes, and the save dialog is main's own. The cut-out's `cats:addPhotoPose` takes the picture as bytes and checks it (a PNG with transparency, 8 to 2048 pixels a side, at most 8 MB) and every other field (name, height, facing, behaviours), builds the file name itself, and writes only inside that user cat's own `photos` folder, never over an existing file. The new channels `treat:give`, `welcome:info`, `packs:export`, `packs:import` and `cats:addPhotoPose` answer the app window only, like every other `ipcMain.handle` channel, and the overlays gain no new channel. A way to make a cat file write outside the data folder, overwrite a cat, run code, or get past these checks is a report worth sending.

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
