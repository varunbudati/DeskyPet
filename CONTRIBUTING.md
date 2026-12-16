# Contributing to DesktopPet

Thanks for looking. DesktopPet is a small personal project, so replies are best effort, but bug reports, cat submissions and fixes are all welcome. For a security problem, don't open an issue: see [SECURITY.md](SECURITY.md).

## Reporting a problem or an idea

Open an [issue](https://github.com/varunbudati/DeskyPet/issues/new/choose) and pick a form: **Bug report**, **My cat looks wrong** or **Feature idea**. Blank issues are turned off, so the forms ask for what is needed.

- For a bug, give the version (in the app's Settings, under Updates) and your system. If the app can open, paste the diagnostics report too: in Settings, in the Help and backup box, press **SHOW DIAGNOSTICS**, read it, then **COPY**. It replaces your home folder, your user name and your cats' names, but read it before you post it.
- [docs/TROUBLESHOOTING.md](docs/TROUBLESHOOTING.md) answers the common ones (SmartScreen and Gatekeeper warnings, Wayland, no tray icon, CPU use).

## Run it from source

You need Node.js 22.12 or newer (see `engines` in `package.json`).

```bash
npm install
npm start
```

`npm start` runs the real app, with its tray icon and see-through cat windows on your desktop. Quit it from the tray menu. If DesktopPet is already installed and running, quit it first: a second copy hands over to the first and exits.

Most work doesn't need the real app. The simulator draws the same cats on a fake two-screen desktop in a browser:

```bash
python -m http.server 8765 --bind 127.0.0.1
# then open http://127.0.0.1:8765/tools/sim.html?look=pixel   (also look=photo, look=3d, size=L, activity=playful)
# add &steer=molly to steer her with the keys (click the page first)
# add &treat=4 to drop a treat for the cats 4 seconds in
# and http://127.0.0.1:8765/tools/app-preview.html#/cats     (the app window with a stubbed backend)
```

## Tests

```bash
npm test                           # unit tests: node --test test/*.test.mjs
bash tools/run-scenarios.sh        # scripted simulator checks in headless Chrome
bash tools/run-app-checks.sh       # app window checks in headless Chrome
bash tools/check-pixels.sh compare # pixel-art snapshots must stay identical
npm run validate-cat -- <folder>   # check one cat folder
```

The three shell scripts need `bash` (Git Bash on Windows), Python on PATH (they start a local `python -m http.server`) and Chrome. Their default Chrome path is the Windows one, so on macOS and Linux always set `CHROME=<path to Chrome>`. `PORT=<n>` changes the port. `bash tools/run-app-checks.sh pack cutout` runs just the checks you name.

Run `npm test` before every pull request. Run the scenarios if you touched the brain, the overlay or a look, and the app checks if you touched the app window.

Some tests only run on one system (`DP_X11_TESTS=1` for the Linux window tracker, `DP_MAC_TESTS=1` for macOS) and are skipped elsewhere. CI runs them on Windows, Linux and macOS, so you don't need all three machines. Steering reads held keys on Windows through `tools/keys-check.mjs`, a small live check you can run by hand there.

## Where things live

[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) is the full tour. In short:

- `src/main/` is the Electron main process: windows, tray, settings, the per-system window trackers in `track/`.
- `src/renderer/logic/` is the brain: plain ES modules with no DOM, shared by the app and the simulator, and the easiest place to add tests. Behaviours live in `logic/parts/`.
- `src/renderer/looks/` draws a cat (pixel, photo, 3D). `src/renderer/app/` is the app window.
- `src/renderer/vendor/three/` is a copy of a few three.js files, regenerated with `npm run vendor-three`. Don't edit it by hand.
- `test/` holds one `*.test.mjs` per module. `tools/` holds the simulator, the check scripts and the add-a-cat kit.

## Cats are data

Nothing in the brain, the looks or the app window knows about a particular cat. A cat is a folder with a `cat.json` (name, a `pixel` design, traits, and optionally photo cut-outs under `photos/`). Molly and Ciggy live in `assets/cats/`, and cats people add live in the `cats` folder inside DesktopPet's data folder. If a change makes you write "if the cat is Molly", it belongs in a cat's data instead.

### Submitting a cat

Cats are submitted as issues, not pull requests: please don't open a pull request that adds a folder under `assets/cats/`. The starter cats ship with the app, and what ships is the author's call.

Make the cat with the app (Add a cat), or follow [docs/ADD_A_CAT.md](docs/ADD_A_CAT.md), then:

1. For a cat made by hand, run `npm run validate-cat -- <your cat folder>`. It must print `OK`.
2. Use only photos of your own pet that you are happy to publish. Leave out photos with people in them.
3. On the cat's page press **EXPORT CAT FILE** to get a `.deskycat` file. Open a **Feature idea** issue with the cat's name, a line saying the photos are yours and may be published, and the file, zipped: GitHub does not accept a bare `.deskycat` attachment, so zip it and attach the `.zip`.

## Code style, as practised here

- Plain JavaScript, no build step, no TypeScript, no bundler. Renderer code is ES modules (`.mjs`); the main process uses CommonJS (`.js`), with a few `.mjs` modules it imports.
- Keep logic pure and put it in `src/renderer/logic/` where a test can reach it; keep Electron and DOM calls thin.
- Comments say why, not what. Small files, small functions.
- Text from users or from files goes into the page as text, never as HTML (see `ui.mjs`).
- Add or update a test with every behaviour change.
- A new IPC channel for the app window must answer the app window only (`appOnly` in `src/main/guard.js`, or the `fromApp` check the handler modules use), and main never opens a file path that came from a window: a file arrives as bytes, or through a dialog that main shows. A test fails if `main.js` has an `ipcMain.handle` that is not app-window only.

## House rules for changes

- No sounds, no telemetry, and no network use the user didn't click for. The only requests the app makes are listed in [docs/PRIVACY.md](docs/PRIVACY.md).
- No new dependency without a very good reason.
- Keep it light on the CPU. A feature should run only on a click, while its page is open, or while it is on screen. Say in the pull request if your change adds per-frame work.
- No personal details (names, emails, paths, photos of people) in files you commit.
- The app's name stays DesktopPet.

## Pull requests

Fork the repository, branch from `main`, keep a pull request to one idea, and fill in the template. CI runs the tests on all three systems.
