# Architecture

DesktopPet is an Electron app (Windows, macOS and Linux) written as plain ES modules with no build step. One idea runs through it: **cats are data**. The brain, the looks and the app window know nothing about particular cats; they read a list of cat definitions.

## Processes

```
main process (src/main)                         renderer windows
  brain (src/renderer/logic, no DOM)   frame     overlay x one per display  -> draws cats, hit-tests the cursor
  window tracker (src/main/track) ───────────>   app window (src/renderer/app) -> Cats, Cat, Add, Settings pages
  cursor poll, tray, settings, cat loader  <───  input events, settings and cat changes over IPC
```

Coordinates shared between the brain and the overlays are global DIPs (the whole multi-monitor desktop in one space). Each overlay is told its display's origin and subtracts it.

### Main process (`src/main/`)

- `main.js`: starts everything. Creates a transparent, click-through, always-on-top overlay per display, runs the brain loop, polls the cursor (no mouse hook) and the open windows, hides a display's overlay while a fullscreen app covers it, owns the app window, registers the `app://` protocol that serves the repo files and the user cats' pictures (images only) to the renderers, and handles all IPC (the window's calls are `settings:get`, `settings:set`, `settings:displays`, `cats:*`, and the update calls `app:version`, `updates:check` and `updates:openPage`).
- `track/`: how main sees the desktop. `index.js` picks a tracker for the system and documents the shape they share: the visible app windows (top of the z-order first, frames in physical pixels), the focused window, and whether the primary mouse button is down. `win32.js` reads them from Win32 through `koffi`. `x11.js` reads them from the X server through libxcb (also via `koffi`), using the window manager's EWMH properties; `ewmh.js` holds its pure rules (which windows count, the visible frame) and it also reports whether a compositing manager runs, without which main keeps the overlays hidden. `mac.js` reads them from Quartz (`CGWindowListCopyWindowInfo`, no permission needed) via `koffi`, with its pure rules in `quartz.js`; macOS reports points, which are already DIPs. `none.js` is the fallback for a system without a tracker, Wayland included: no windows, so cats walk along the bottoms of the screens. Under Wayland main also runs the app through XWayland, so the overlays can be placed and kept on top.
- `displays.js`: pure helpers: choosing a display, converting between physical pixels and DIPs (Electron does this on Windows; `physToDip` and `dipToPhys` do it elsewhere), fullscreen detection, display labels.
- `store.js`: loads and saves `settings.json` in the app's data folder (`%APPDATA%\DesktopPet`, `~/Library/Application Support/DesktopPet` on macOS, `~/.config/DesktopPet` on Linux); validation lives in `logic/settings.mjs`.
- `autostart.js`: start at login on Linux, as an XDG autostart entry (Windows and macOS use Electron's `setLoginItemSettings`). The setting is still called `startWithWindows`.
- `catstore.mjs`: reads cat folders from disk, validates them, and creates, updates and removes user cats; builds the prompt for the photo-cat route. Also used by the node tests.
- `cats.js`: copies the AI kit into `%APPDATA%\DesktopPet\kit` and turns cats into the plain copies sent to the renderers (overlays get no folder paths).
- `tray.js`: builds the tray menu from the current settings and the away state: grouped (see [Away, hiding and the tray](#away-hiding-and-the-tray)).
- `away.js`, `wiring.js`, `governor.js`, `loops.js`, `dnd.js`: the away model, the Electron-free wiring that applies it, the lock/sleep/battery governor, the registry of timers, and the presentation detector. `help.js`, `backup.mjs`, `diagnostics.mjs`, `applog.js`: the Help and backup handlers, backup and restore, the diagnostics text and the bounded log. All described below.

### The brain (`src/renderer/logic/`)

Pure modules, loaded by the main process and by the simulator page alike.

- `brain.mjs`: state, decisions and physics for every cat, including toys, the perch and quiet time. `tick()` returns a frame: where each cat is and which pose and facing to draw.
- `surfaces.mjs`: turns display work areas and window frames into floors and ledges, splitting a ledge where a higher window covers it.
- `behavior.mjs`: what a cat does next (hop, leap or climb to a ledge, roam to another screen, nap, play).
- `attach.mjs`: riding along with a window as it moves. `props.mjs`: the cushion and the toy mouse.
- `clickthrough.mjs`: when clicks pass through an overlay. `settings.mjs`: settings and defaults.
- `updates.mjs`: the Check for updates logic (`compareVersions`, and `checkForUpdate`, which takes `net.fetch` and the app version as arguments), and which release file updates this copy (`assetName`, `pickAsset`, which accepts only the exact file name at the release's own download address with a SHA-256 digest). `catdef.mjs`: the `cat.json` format, defaults and validation. `describe.mjs`: turns "orange tabby, white chest" into a pixel design. `metrics.mjs`: sprite sizes, anchors and pose lookup.

### Steering a cat

One cat at a time can be steered like a game, with keys or by following the mouse.

- **The brain** (`brain.steer(id|null)`, `brain.steering`, `brain.steerInput({ down, pressed })`) replaces the steered cat's `decide()` with steering moves built from the same primitives and planners as everything else (`walkTo`, `jumpTo`, `startClimb`, `set`), so physics, surfaces and screens behave as they always do. Key names are `left right up down shift space s l z` (held, or newly pressed) and `esc`. In mouse mode she walks under the pointer, jumps to a ledge above it and hops down when it is below her surface. She crosses to a neighbouring unblocked screen with `planRoam`'s geometry: in key mode by holding left or right at the floor edge that faces it, in mouse mode by walking to that edge when the pointer is on another floor. Input while her screen is covered by a fullscreen app does not renew the 60 s idle timer. Stopping makes a walking cat stand and gives a rest she was told to hold (S/L/Z) a normal finite length. While steering, the frame's `rate` is at most 33 ms. The newest input wins: a key switches to keys, and moving the pointer more than 40 px from where it was at the last key switches back (any smaller pointer movement keeps the keys but still renews the idle timer). Steering ends on Esc, `steer(null)`, the cat being hidden, any away reason (below), or 60 s without a key or any pointer movement (this runs even while her screen is covered by a fullscreen app). `frame.steered` names her for the overlays.
- **The main process** (`src/main/steer.js`) owns the keyboard. The start hotkey (`CommandOrControl+Alt+K`, not while the cats are away: paused, hidden, stepped out, or the PC locked or asleep) is the only shortcut held while not steering. While steering, the steering keys are registered as global shortcuts, so they don't reach the app behind, and the tracker's `keysDown` is polled for held keys; all of it is released when steering ends for any reason. Every steering key is registered with and without Shift (18 accelerators), a key counts as held only if a steering shortcut fired during the hold (so Ctrl+Left meant for another app doesn't walk her), and nothing throws out of the poll or a callback: an error is logged once and steering stops. Where a tracker can't read key state (none), or hides keys that are registered as shortcuts, a key counts as held while its auto-repeat events keep arriving (700 ms after the first press, 150 ms after each repeat). Under Wayland the tracker is `none` with `cursorKnown: false`, so neither keys nor mouse-following work and the tray item is greyed out. The X11 keycode map is read once and not rebuilt on MappingNotify: a keyboard layout switch mid-session can make S/L/Z read wrong until the next session. The tray's "Steer a cat" menu starts and stops it too.
- **The overlay** shows the name tag above the steered cat with the text "You're steering · Esc to stop" (the hover tag's element and style) for as long as `frame.steered` names her.
- **The simulator** maps its page's own `keydown`/`keyup` to `brain.steerInput`, so it can be tried in a browser: `tools/sim.html?steer=molly` (any look). The `steer` scenario in `tools/run-scenarios.sh` checks walking, jumping onto a window top, the tag and the idle release.

### Away, hiding and the tray

**One model.** `src/main/away.js` (pure, with an injectable clock and timers) owns every reason the cats are off the desktop or frozen. Nothing else keeps its own "hidden" flag; main, the tray, steering, the governor and the presentation poll all read it.

| Reason | Starts | Ends | Persisted |
|---|---|---|---|
| `pause` | tray Pause checkbox | unchecking it (which also clears any hide) | yes, `settings.paused` |
| `hide` | tray Hide choices, Ctrl+Alt+H | its own expiry, Bring the cats back, the hotkey again, unpausing | no, memory only |
| `presenting` | the poll sees a presentation or a full-screen game on two polls in a row | it sees neither on two polls; the setting turned off; Show them anyway until it ends | no |
| `locked` | `lock-screen` | `unlock-screen`, or the watchdog | no |
| `suspended` | `suspend` | `resume`, or the watchdog | no |

- One reason ends only itself: a hide that expires while presenting leaves `presenting` set, a presentation that ends while hidden leaves the hide, and a resume while locked stays frozen until unlock.
- Only two rules cross reasons: unpausing clears a hide, and Bring the cats back (or the hotkey) clears pause and hide but never `presenting`, `locked` or `suspended`.
- The hotkey toggles: paused or hidden brings the cats back, otherwise it hides them until brought back (while presenting it sets the hide too, so the choice survives the end of the presentation). Show them anyway lasts only until the presentation ends.
- **Hide is never saved.** `hiddenUntil` is not a setting (an old one is dropped on load), so a restart brings the cats back; only pause is restored. A timed hide ends at its wall-clock time with one timer (cleared while frozen and checked again on waking, so a hide that ran out during a lock ends at unlock). "Until tomorrow" is the next 7 am. The tray label ("back in 14 min", "back tomorrow morning", "until you bring them back") is worked out in `away.js`.
- **What each reason does.** `pause`: windows hidden at once. `hide`: the brain walks each cat off the nearest free outer screen edge (never a seam between screens), and the windows hide once every cat is gone; on return they stroll in. `presenting`: cats leave at once, no walk, and stroll back. `locked` and `suspended`: everything stops and the windows are left as they are.
- **Steering.** `wiring.js` runs one `applyAway()` from every away change: `brain.setAway(brainAway, { instant })`, `steering.setPaused(stopsSteering)`, overlay visibility, the `away` event to the app window and a tray rebuild. Any reason stops steering (except a presentation overridden by Show them anyway), which releases the steering keys and Ctrl+Alt+K so a presentation does not lose that shortcut; `steer()` is refused while away, gone cats cannot be steered, and the tray's Steer a cat is disabled.

**The presentation detector** (`dnd.js`, Windows only). Main polls `SHQueryUserNotificationState` every 2 s (bound in `track/win32-notify.js`; if the binding fails the tracker still works and the setting is simply not offered). Only `PRESENTATION_MODE` (what PowerPoint's slideshow sets) and `RUNNING_D3D_FULL_SCREEN` (a full-screen game) count. A maximised app or a video in a window reports "busy" and is ignored, and nothing here reads Windows' own quiet-hours settings. A state must hold for two polls to flip, so a blip never flaps; the poll keeps running while paused. The setting is `hideInPresentations` (default on); off removes the poll and ends `presenting`.

**The governor** (`governor.js`, `loops.js`). Every recurring timer (message pump, cursor poll, compositing and always-on-top checks, the brain's re-armed timeout, the presentation poll, the app window's status timer) is registered with `loops`, so `stopAll()` stops them all and `startAll()` never duplicates. On `lock-screen` or `suspend` the governor sets the away reason and stops every loop; the brain's clock leaves the frozen time out (`now = clock - frozen()`), while the 25-minute "Settle down" uses wall time so it still ends on time. On waking, the world is re-read, the loops restart, the presentation state is resampled at once and an expired hide ends. The only timer that runs while frozen is a 30 s **watchdog**: if the PC reports the user is active (`getSystemIdleState(60) === 'active'`) while a lock or suspend flag is still set (a missed unlock event, a fast user switch), it clears the frozen reasons. A click on the tray, a second launch and the hotkeys also wake it. On battery the brain's frame limits drop: moving cats at 100 ms instead of 50, and the 3D look is capped at 12 fps (resting stays 250 ms). Limits that change while frozen apply on waking. Only the six real power events are subscribed; `lock-screen` and `unlock-screen` exist on Windows and macOS only (per Electron's typings), so on Linux only sleep and resume freeze the cats. `on-battery` is sent on macOS only, so off macOS a 60 s `power` loop in `loops` (stopped while frozen, restarted on wake) reads `isOnBatteryPower()` and applies the saver or normal limits when it changes.

**Reduce motion.** The setting `reduceMotion` is `auto` (follows the system's reduced-motion preference), `on` or `off`. When it applies the brain uses the `reduced` activity profile (no roaming, no chasing the pointer) without changing the saved Activity choice. Steering by the user is not limited by it.

**The tray** (`tray.js`). A grouped menu: Open DesktopPet; while hidden, Bring the cats back (with the hotkey text only if Ctrl+Alt+H was registered) and a "back in ..." line; while stepped out, a status line and Show them anyway; Toss a toy; **Play** (Pin or Cancel perch, Remove perch, Steer a cat); Settle down for 25 minutes; **Quiet & away** (the four Hide choices, and Hide in presentations on Windows); Pause (hide cats) as a top-level checkbox; the cats; **Look & feel** (Look, Size, Activity); **More** (Screens, React to cursor, Start with Windows); Quit. Labels are written with `&&` because Windows reads a single `&` as a mnemonic, and cat names have `&` doubled. A group with one entry is shown inline, and four or more cats fold into one "Cats (n of m out)" submenu. Toss, Pin, Settle and Steer are disabled while any reason is set. The deepest path is Play > Steer a cat > cat; on Linux desktops whose tray cannot show a third level, the hotkey and the app are the alternatives.

### Help and backup

The Settings page's Help and backup box talks to `help.js`, whose IPC channels (`help:*`, and `away:*`) all begin with the app-window-only check used by `updates:install`; a message from an overlay gets "not allowed" and touches nothing.

- **Diagnostics** (`diagnostics.mjs`): a plain-text report (versions, system, settings, cat counts, the recent log) shown first, then copied on request. The home folder (also as `%20`-encoded and `file:///` forms), your user name and your cats' names are replaced, and file names after a cat's folder are cut; this is applied when a line is logged and again when it is shown. It does not claim to be anonymous: the text says to read it before sending it. The GPU string from the renderer is accepted only if it is a string of at most 200 characters.
- **The log** (`applog.js`): two files of at most 256 KB, lines cut at 600 characters, at most 50 lines per 10 s (then one "n more lines dropped" line), and `recent()` reads at most 512 KB. A failure to write never throws, nor does a failure to read the user name.
- **Backup** (`backup.mjs`): one JSON file with the settings and every cat's files, written to `<file>.tmp` and renamed. Caps: 100 MB in total, 20 MB per file, 3000 files (size is checked before a file is read). A cat that does not load, and files with unsafe names, unsupported types or too deep, are left out and counted ("Saved 2 cats; 1 cat left out because it has a problem").
- **Restore is all-or-nothing.** The backup is validated (format, version, caps, safe paths, no duplicates; Windows device names such as `CON` or `nul.json`, and names ending in a dot or space, are refused), every file is staged in `<data>/restore-<random>/` on the same volume as the cats folder, and the staged cats are loaded with the app's own `loadCats`; one problem rejects the whole backup before anything changes. Then each cat's existing folder is moved to `<data>/restore-undo/<id>` (the one undo copy; the previous undo copy is replaced only once the new one is in) and the staged folder renamed into place; any failure rolls everything back, and the staging folder is always removed. Settings are applied only after the swap succeeded. A restore never changes this PC's Start with Windows, pause or screen choice, and keeps per-cat settings only for cats that exist afterwards. A marker file (`restore-undo/.swapping`) lets `recoverRestore` finish or undo an interrupted swap at the next start, before the cats are loaded. Only one restore runs at a time.
- **Reset settings** is also app-window only and keeps Start with Windows (Start at login off Windows) and the screen choice; it also unpauses the cats, and the confirmation says so.

### Overlays and looks

`overlay.mjs` is one instance per display. It draws whichever cats touch its display (a cat straddling the seam shows on both), and reports pets and drags back to the brain. It draws through a **look**, behind one interface:

- `looks/pixel.mjs` draws a cat procedurally at 64x48 from the cat's `pixel` design.
- `looks/photo.mjs` shows the cat's cut-out photos or animation frames. A cat without photos falls back to the pixel look, so every cat works in both looks.
- **Hats.** The pixel and 3D looks take an optional `accessory` (the Santa hat) in `draw`; the photo look ignores it. `logic/accessories.mjs` is pure: a cat's pick (`santa`, `none`, or absent for Auto) plus the `seasonal` setting and a date give what she wears, Dec 20-26 by the local date. The overlay and the cat page ask the bridge's `clock()` each frame, so the hat comes and goes at midnight with the app running (the simulator and `tools/app-preview.html` supply `?date=`). The hat is left off where the head is at the frame's edge: in the Pixel look while a cat is held or climbing, in the 3D look while she is held only (it fits while climbing). The 3D hat is built on the head bone and rebuilt only when the item changes.

### 3D look

`looks/model.mjs` draws every cat as one stylised, animated 3D cat, painted from her `pixel` design. It is loaded lazily: `overlay.mjs` only `import()`s it when the look is `3d` (it pulls in the vendored three.js, which Pixel and Photo users never load), and cats draw pixel until the model is ready, so nothing is ever blank.

- **The model contract** (`assets/model/cat.glb`, built by `tools/build_cat_model.py`). Materials: `Coat`, `Eye`, `Pupil`, `Shine`, `Nose`, `EarIn`, `Collar`, `Tag`. Morph targets: `blink`, `happy`, `sleep`, `wide`, `twitch`, `fluffCheeks`, `fluffTail`. Fourteen clips named `walk`, `stand`, `sit`, `loaf`, `sleep`, `stretch`, `jump`, `fall`, `climb`, `held`, `pet`, `bellyroll`, `bat`, `cuddle` (the brain's `sniff` plays `stand`). Vertex colours mark body regions for the coat shader; the coat colours come from the pure `looks/coat.mjs` (`coatOf(design)`).
- **The renderer.** One offscreen three.js WebGL renderer per overlay draws each cat and copies the result into her own 2D canvas sprite, which has the pixel sprite's frame (64x48 logical px times the size scale) and anchors, so placement and hit-testing are shared with the pixel look. The sprite is never mirrored: she yaws towards her facing instead. Resting poses always redraw about 4 times a second; moving ones at the `fps3d` setting (12, 20, 30 or 60, default 30; chosen under "3D smoothness" on the app's Settings page, shown only in the 3D look). While a cat moves the brain sends frames at `round(1000 / fps3d)` ms in the 3D look (83, 50, 33 or 17 ms); held stays 16 ms and resting 250 ms, and Pixel and Photo are unchanged. An unchanged frame is not redrawn. A change of clip cross-fades for 0.25 s and a change of facing turns her at about 720 degrees a second; both run at the moving rate even for a resting pose, and the brain counts a cat as moving for 0.3 s after any state change (3D look only) so those frames arrive. Climbing and being held draw at full size on a taller canvas (extra rows above or below), so she never shrinks. Sleeping and cuddling cats have their eyes shut by pose, as in the pixel look. A cat's calico/tortie markings are seeded from her id.
- **The fallback.** With no WebGL (checked with a throwaway context before three.js is even fetched) the whole overlay draws pixel; if one cat fails, that cat alone draws pixel. If the GPU context is lost, every cat draws pixel until the browser restores it, then 3D resumes. Choosing 3D again after a failure tries once more. The saved setting stays `3d`.
- **CPU.** `node tools/measure-cpu.mjs --look pixel|3d --size L --cats 6 (the only count it honours) [--fps3d 12|20|30|60]` runs the sim in headless Chrome for 60 s and prints the renderer's main-thread time and the browser's total CPU seconds. The smoothness setting trades CPU for smoothness by the owner's choice: 12 fps costs about the same as the pixel look, and higher settings cost more. Total CPU against the pixel look (L, 6 cats, measured on a desktop GPU): 12 fps +11%, 20 fps +15%, 30 fps (the default) +49%, 60 fps +104%. Resting cats are repainted at 4 fps in every setting, even while another cat moves (the renderer steps resting poses at 4 fps however fast frames arrive).
- **Rebuilding the model.** Blender is a build tool only (the app, CI and tests never need it). With Blender 5.3.1: `blender -b -P tools/build_cat_model.py -- --out assets/model/cat.glb`.
- **Regenerating three.js.** The files in `src/renderer/vendor/three/` are copied from the `three` package by `npm run vendor-three`; nothing is fetched at run time.

### App window (`src/renderer/app/`)

A single page with a hash router (`#/cats`, `#/cat/<id>`, `#/add`, `#/settings`). Each page in `pages/` exports `mount(root, app, route)`. `ui.mjs` holds the DOM helpers (text only ever goes in as text, never HTML); `status.mjs`, `catinfo.mjs` and `sync.mjs` (settings changes: shown at once, a newer change wins, a refused one re-reads main's) are pure helpers shared with the tests. The Add page is split into its shell (`add.mjs`) and its two tabs (`add-pixel.mjs`, `add-ai.mjs`). The window talks to main through `window.petApp` (`src/preload.cjs`); overlays use `window.pet`.

## Data flow

1. At start, and on **Reload cats**, main loads cats from two roots: starters in `assets/cats/` and user cats in `%APPDATA%\DesktopPet\cats/`. Each valid folder becomes a cat; a broken one is reported as a problem and skipped, never fatal.
2. The cat list goes to the brain (`setCats`), the overlays and the app window over the `cats` IPC channel. Settings changes (tray or app window) follow the same path.
3. The brain ticks every 16 to 250 ms depending on activity (500 ms while paused, 1 s while hidden and gone, and not at all while the PC is locked or asleep); main sends the frame to each overlay. About 8 times a second main lists the open windows and gives the brain a new world; the cursor is polled about 30 times a second.
4. Overlays draw and send input back (`pet:input`); the brain decides.

## Cats on disk

A cat is a folder `<root>/<id>/` containing `cat.json` and optional photos. The id is the folder name: lowercase `a-z`, `0-9` and single dashes (no leading or trailing dash), at most 24 characters (an id is valid when `slugify` in `catdef.mjs` leaves it unchanged); `molly` and `ciggy` are reserved for the starters.

```json
{
  "schemaVersion": 1,
  "name": "Pumpkin",
  "pixel":  { "pattern": "tabby", "coat": "#d98a3d", "eyes": "#9fbf4a", "collar": "#2f7de1", "...": "..." },
  "traits": { "likesHeights": true, "inspectsEdges": false, "rollChance": 0.3, "rollSeconds": 3.6 },
  "photos": {
    "poses":  { "sit": { "file": "photos/sit.png", "h": 110, "facing": 0 } },
    "states": { "sit": "sit", "stand": "sit" }
  }
}
```

`pixel` is the design the pixel look draws. `photos.poses` are transparent PNG cut-outs (or `frames` plus `fps` for a loop) with a height in pixels (16 to 600) and the direction the cat faces; `photos.states` maps the brain's states (walk, sit, sleep, climb and so on) to a pose or a list of up to 16 poses, and a state without a pose borrows `sit`. The brain picks one pose per state each time a cat enters it, and the frame carries that choice as `pick`. Pairs of cats can share combined cuddle pictures (one or several), listed in `assets/cats/pairs.json`; the brain picks one for each cuddle so every display draws the same one. `npm run validate-cat -- <folder>` checks a folder.

Each loaded cat also gets a revision, worked out from the size and modified time of her `cat.json` and pictures. Every picture URL carries it (`?r=<rev>`, see `photoUrl` in `metrics.mjs`), so a pose redone under the same file name shows after **Reload cats** instead of the cached picture.

## The AI kit

The photo-cat route is an AI assistant following [ADD_A_CAT.md](ADD_A_CAT.md) with a small toolkit: `tools/make_cutout.py` and `make_walk.py` (local background removal with rembg), `requirements.txt`, `validate_cat.mjs`, and `catdef.mjs`. The installer ships them as `resources/kit/`; at run time main copies them to `%APPDATA%\DesktopPet\kit` (from `tools/` and `docs/` when running from source) the first time the Photo-cat prompt is made, and afterwards re-copies a file only when the app's own copy changed (tracked in `.kit-state.json`), so edits a user made there are kept; and the Add page's prompt points the assistant there. The app itself does no photo processing and never sends your photos or cats anywhere.

## Testing

- `npm test` runs the unit tests in `test/` with `node --test` (all the pure modules, the cat store, the tray, the validator).
- `tools/sim.html` hosts the brain and one overlay in a normal browser on a fake two-screen desktop. `bash tools/run-scenarios.sh` drives it in headless Chrome through scripted scenarios (hover, lost mouse-up, pinning, photo loops, fallbacks, cuddling, roaming).
- `bash tools/check-pixels.sh compare` renders every pixel pose of both starters and compares them with `test/fixtures/pixel-baseline.json`, so a drawing change is always deliberate.
- `tools/app-preview.html` shows the app window against a stubbed `window.petApp`, and `tools/poses.html` shows every pixel pose.
- `bash tools/run-app-checks.sh` drives that preview in headless Chrome through the checks in `tools/app-checks.mjs` (names shown as text, the six-cat limit, refused Add links, one cat per ADD, page state kept through updates, settings races, start-up failure), each asserting what must not reach the stubbed main as well as what must.

## Design constraints

- At most six cats out at once (`MAX_SHOWN`).
- No network access from the app on its own: no automatic or background checks. The one request is the Settings page's **Check for updates** button: main (not the renderer, whose CSP allows no connections) makes a single GET to `https://api.github.com/repos/varunbudati/DeskyPet/releases/latest` with only `Accept` and `User-Agent: DesktopPet/<version>` headers, reads `tag_name` and discards the rest. `app:version` returns the version, `updates:check` returns `{ status: 'current' | 'available' | 'error', current, latest, canInstall, how }` (it never throws), and `updates:openPage` opens the fixed releases page; the renderer cannot pass a URL.
- **Download and install** (`updates:install`, only after a check found an update this copy can install): `src/main/updater.js` works out how the app was installed (`installKind`: the Windows installer, a Mac app per architecture, the AppImage or the .deb), streams the release file into `<userData>/updates` while checking its size and SHA-256 against the release, then installs it. Windows runs the installer silently (`/S --updated --force-run`), which replaces the app and starts it again; macOS copies the new `DesktopPet.app` out of the .dmg beside the old one and a small shell script swaps them once the app has quit, then opens it; the AppImage is swapped the same way; the .deb opens in the system's software installer. Where the app can't write to its own folder the file is opened or shown instead. Progress comes back as `updates:progress`. The CI checks point the updater at a feed on the same computer with `DP_UPDATE_FEED=http://127.0.0.1:<port>`; any other value is ignored.
- Light on the CPU: the brain's tick rate drops when nothing moves, the governor's loops (message pump, cursor poll, compositing and always-on-top checks, brain, status) stop while the PC sleeps, and on Windows and macOS while the screen is locked (Electron has no lock event on Linux); while the cats are only paused, hidden or stepped out those loops keep running at their normal rate but return early, and the overlay windows' own 250 ms interval keeps running too, and on battery moving cats are drawn less often (see the governor above); and the idle target is under 2% total CPU with two cats (measured: 0.9–1.6% with 2 cats, 1.9–2.9% with 6; all processes, 60 s per look, two screens, 8 logical cores; six cats in the pixel look cost the most).
- A failing overlay, cat or photo must never block the user's clicks or take the app down: overlays fall back to click-through, a broken cat folder is skipped, a broken photo falls back to the pixel look.
