# Privacy

DesktopPet has no accounts, no telemetry and no analytics, and it makes no sounds. It uses the network only when you click one of three buttons on the Settings page, and everything else stays on your computer.

## What it stores on your computer

Everything is in DesktopPet's data folder: `%APPDATA%\DesktopPet` on Windows, `~/Library/Application Support/DesktopPet` on macOS, `~/.config/DesktopPet` on Linux.

| What | Where |
| --- | --- |
| Your settings, for example: look, size, activity, which cats are shown, each cat's collar colour, accessory and size, the strength of friendships between cats and when they were last saved (so they can fade while the app is off), your Falling snow choice, where the cat bed is, the date of the last morning stretch | `settings.json` |
| Cats you added, with their photo cut-outs. This includes cats added from a cat file and poses made with the in-app cut-out | the `cats` folder |
| The cat diary: counts only, per cat and per day (nap time, windows landed on, pets, cuddles, plays, how far she wandered). No times of day, no window titles. Turning **Keep a diary** off deletes the file | `diary.json` |
| A small log of warnings and errors, two files of at most 256 KB each. Your home folder, your user name and your cats' names are replaced, and file names inside a cat's folder are cut. Never sent anywhere; it only feeds the diagnostics report you copy yourself | the `logs` folder |
| The add-a-cat tools and guide, copied there for an AI assistant to use | the `kit` folder |
| A downloaded update, deleted at the next start once it is a day old | the `updates` folder |
| After a restore, the cats it replaced, kept once | the `restore-undo` folder |

A cat file import and a restore each work in a temporary folder inside the data folder (`import-...`, `restore-...`) that is removed when they finish, and at the next start if the app was closed part-way.

On Linux, switching on **Start at login** writes one launcher file, `desktoppet.desktop`, into `~/.config/autostart` (or `$XDG_CONFIG_HOME/autostart`). On Windows and macOS it uses the system's own login-item setting.

Files you ask for go only where you choose in a save dialog: a backup, a photo from the photo booth, a `.deskycat` cat file.

## What it reads on your computer

None of this is stored or sent anywhere.

- **Your windows and the pointer.** To let the cats climb and play, DesktopPet reads the position and size of your open windows, which one is in front (to hide the cats on a screen that a full-screen app covers), and where the pointer is, about 30 times a second. On Windows and Linux X11 it only checks whether a window has a title, not what the title says. On macOS it reads each window's position, layer and owning process, and no titles. It never reads what is on your screen. On Wayland it cannot see other windows or the pointer, so it reads none of this. While you hold a cat, it also checks whether the main mouse button is down.
- **Presentations and full-screen games (Windows).** With **Hide in presentations** on, it asks Windows whether a presentation or a full-screen game is running (a state number from the system, read every 2 seconds).
- **How long you have been away.** While **Day and presence** is on, the main process reads how long it has been since your last keyboard or mouse input (the PC's idle seconds), once a second. That number decides whether the cats curl up or greet you. It is not saved, logged or sent anywhere, and nothing records what you typed or clicked.
- **Keys.** The shortcut to steer a cat (Ctrl+Alt+K, or Cmd+Option+K on a Mac) and the shortcut to hide the cats (Ctrl+Alt+H) are registered with your system, which tells DesktopPet only when that exact combination is pressed. While you are steering a cat, the arrow keys, Space, S, L, Z and Esc, with or without Shift, are held the same way (so they don't reach other apps) and DesktopPet reads whether those keys are down. The keys are released when steering ends, and no other key is read. Esc is also held while you place the cat bed.

## What it sends over the network

Three buttons use the network, each only when you click it:

1. **Check for updates** (Settings, under Updates): one request to `api.github.com`, asking for the latest release number. The request carries the app's name and version (`DesktopPet/<version>`) in its User-Agent, as GitHub requires, and nothing else about you. GitHub sees your IP address, as any website does.
2. **Download and install**, shown after a check finds a newer version that this copy can install itself: downloads that version's file for your system from the project's GitHub release, checks it against the SHA-256 checksum GitHub lists for it, then installs it. GitHub may serve the file from its own download servers.
3. **Open download page**, shown after a check finds a newer version: opens the project's releases page in your web browser.

There is no automatic update check. The app's own windows are also barred from loading anything from the internet by their Content Security Policy.

## Photos, cat files and the cut-out

- **The cut-out** (the **CUT OUT A PHOTO HERE** button on a cat's page) runs entirely in the app window: you choose a photo, paint over the cat, and the page works out the cut-out with plain arithmetic. There is no AI model and no network. Only the finished cut-out (a PNG) is saved, into that cat's own folder. Your original photo is not copied.
- **Cat files** (`.deskycat`): **EXPORT CAT FILE** writes one file from the cat's design and the pictures she uses. It holds no settings, no folder paths and no folder name, and it strips the photo details from each picture (PNG text and time chunks, JPEG and WebP EXIF, XMP and comments); a JPEG keeps only its rotation, so a phone photo stays upright. An embedded colour profile in a PNG (the `iCCP` chunk) is dropped too (a profile can name the screen it was calibrated on); a JPEG keeps its colour profile, which for phone photos is a generic one. It does say which DesktopPet version made it. The picture itself is still the picture, so share only photos you are happy to publish. Importing reads the file on your PC, cleans the pictures the same way, and adds the cat only if every check passes. Nothing is sent anywhere either way.
- **The photo booth** (the Photo page) draws only the cats, from the app's own picture of them. It never captures your screen, a window, the desktop or a camera. A photo is written only where you save it, or to the clipboard when you press Copy.
- **Backups** (**BACK UP** in Settings) write your settings and your own cats to one file where you choose. **RESTORE** reads one back. Neither sends anything.
- **Diagnostics** (**SHOW DIAGNOSTICS** in Settings) shows a report: version, system, session type, window tracker, graphics card, the size and scale of each screen, a summary of your settings, how many cats you have, and the last 20 log lines. It is copied to your clipboard only when you press **COPY**. Window titles and screen names are never collected. Your home folder, your user name and your cats' names are replaced, but log lines can still carry other text, so read it before you post it.

## The AI route

Cutting a cat out of a photo with the tools in `tools/` runs on your computer. The cut-out model is a one-time download of about 224 MB made by those Python tools, not by the app, after the tools install their Python packages from the internet.

The one exception is the **Photo cat with AI** route: the AI assistant you choose reads your photos to pick poses, so that AI service sees them. Use only photos you are happy to share with it, and leave out photos with people in them. If you would rather not, the in-app cut-out above needs no assistant.

## Where this comes from

`src/renderer/logic/updates.mjs` (the update check and its addresses), `src/main/updater.js` (the download), `src/main/main.js` (the only places the app fetches or opens a link), `src/renderer/app/index.html` and `src/renderer/overlay.html` (the Content Security Policy), `src/main/track/` (what is read from your windows), `src/main/presence.mjs` (the idle time), `src/main/steer.js` and `src/main/wiring.js` (the shortcuts), `src/main/catpack.mjs` (cat files), `src/main/catstore.mjs` and `src/main/photopose.js` (saving a cut-out), `src/main/booth.js`, `src/main/diarystore.mjs`, `src/main/applog.js` and `src/main/diagnostics.mjs`. See also [SECURITY.md](../SECURITY.md).
