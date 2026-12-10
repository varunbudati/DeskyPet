# DesktopPet

**Desktop pets for Windows, macOS and Linux: add a cat that walks across your screen, rides along with your windows, naps, and plays.**

[![Download](https://img.shields.io/badge/Download-Windows%20%7C%20macOS%20%7C%20Linux-blue)](https://github.com/varunbudati/DeskyPet/releases)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](LICENSE)
![Platform: Windows | macOS | Linux](https://img.shields.io/badge/Platform-Windows%20%7C%20macOS%20%7C%20Linux-0078D4)

Desk cats for Windows, macOS and Linux. They walk along the bottom of your screens, hop onto your windows and ride along when you drag one, nap, chase a toy and let you pet them. Two starter cats, Molly and Ciggy, come built in. Add your own cat from a few pickers, or from photos of the real one.

## About

DesktopPet is a free, open-source desktop companion built with Electron. It adds animated cats to your desktop without accounts or telemetry, and it never checks for updates on its own (the Check for updates button in Settings sends one request to GitHub, only when you click it, and Download and install fetches the new version from GitHub only when you click that). Cats can be fully stylized pixel art or custom photo cut-outs of real cats.

### Features

- Walk, climb, nap, chase toys, and interact with open windows
- Pet and drag cats across one or more monitors
- Use built-in pixel cats or add your own
- Create a pixel cat with live coat and color pickers
- Create a photo cat from local images with a guided AI workflow
- Keep everything local: no accounts or telemetry

![Cats on a desktop, pixel look](docs/images/desktop-pixel.png)

Every cat has two looks, switched any time from the tray icon: **pixel art** (drawn in code) and **real photos** (cut-outs of the actual cat).

![Cats on a desktop, photo look](docs/images/desktop-photo.png)

## Install

### Windows

Download `DesktopPet-Setup-x.y.z.exe` from [Releases](https://github.com/varunbudati/DeskyPet/releases) and run it. It installs for the current user, no admin rights needed. The installer is not code-signed, so Windows SmartScreen may say "Windows protected your PC": choose **More info**, then **Run anyway**.

### macOS

Download `DesktopPet-x.y.z-arm64.dmg` (Apple Silicon: M1 and later) or `DesktopPet-x.y.z-x64.dmg` (Intel Macs) from [Releases](https://github.com/varunbudati/DeskyPet/releases), open it, and drag DesktopPet into Applications. It needs macOS 13 (Ventura) or newer.

The app is not signed with an Apple developer certificate yet, so macOS stops it the first time:

1. Open DesktopPet from Applications. macOS says it can't check it for malicious software; choose **Done** (or **OK**).
2. Right after that, open **System Settings > Privacy & Security**, scroll down to the message about DesktopPet, and choose **Open Anyway** (the button shows for about an hour after a blocked launch). Confirm, and it starts. From then on it opens normally.
3. If macOS instead says the app "is damaged and can't be opened", run `xattr -dr com.apple.quarantine /Applications/DesktopPet.app` in Terminal, then open it again. Nothing is wrong with the app: that is how macOS treats unsigned apps downloaded from the internet.

DesktopPet lives in the menu bar (a cat head icon), with no Dock icon. If the menu bar is too full to show it (the notch on newer MacBooks can hide icons), open DesktopPet again from Applications to bring up its window. Everything works as on Windows; cats show on every desktop, and stay out of apps in full screen.

### Linux

Download one of these from [Releases](https://github.com/varunbudati/DeskyPet/releases) (64-bit PCs):

- **.deb** for Ubuntu, Debian, Mint and their relatives: `sudo apt install ./desktoppet_x.y.z_amd64.deb`, then open DesktopPet from your app menu.
- **AppImage** for any other distribution: `chmod +x DesktopPet-x.y.z-x86_64.AppImage`, then run it. AppImages need FUSE 2: on Ubuntu 24.04 that is `sudo apt install libfuse2t64`, on 22.04 `libfuse2`.

What works depends on your session:

- **X11** (Xfce, Cinnamon, MATE, or KDE and GNOME on Xorg): everything, as on Windows.
- **Wayland** (the default on current Ubuntu, Fedora and KDE): Wayland keeps other apps' windows and the pointer private, so the cats only walk along the bottoms of your screens. They can't climb onto windows, come over to the pointer, or be petted or picked up. For all of that, pick the Xorg session on the login screen (on Ubuntu, "Ubuntu on Xorg").

Two more things to know:

- The cats are drawn in see-through windows, and on X11 those need a compositor. Most desktops run one. On a window manager such as i3 or Openbox, start one such as `picom`. Without one, DesktopPet hides the cats and tells you why.
- The tray icon needs a tray that shows app indicators. Stock GNOME needs the AppIndicator extension (Ubuntu ships it). Without a tray, launch DesktopPet again from the app menu to open its window.

### Build from source

You need Windows 10 or 11, macOS 13 or newer, or Linux, and Node.js 22.12 or newer (Electron 45 needs it to install, and `npm test` relies on `node --test` expanding the file pattern itself).

```bash
npm install
npm start          # run it
npm run dist       # build dist/DesktopPet-Setup-<version>.exe (on Windows)
npm run dist:linux # build the AppImage and .deb in dist/ (on Linux)
npm run dist:mac   # build the .dmg for this Mac in dist/ (on macOS)
```

## Using it

Everything is controlled from the tray icon (it may sit in the tray overflow). **Open DesktopPet** opens the app window: a card per cat, plus look, size, activity, screens and start at login (called Start with Windows on Windows).

- Click a cat to pet her, drag her to pick her up.
- **Toss a toy** drops a felt mouse for the cats to bat.
- **Pin a perch** places a cushion on a window ledge for them to settle on.
- **Settle down for 25 minutes** sends everyone off to nap.
- Cats hide on a screen while a fullscreen app (video, game) covers it, and clicks pass straight through to your windows everywhere except on a cat.

![The Cats page](docs/images/app-cats.png)

## Add your own cat

Up to six cats can be out at once. Open the app window, choose **Add a cat**, then pick a way.

**Pixel cat (a minute).** Type a name and a description ("orange tabby, white chest, green eyes"), then fine-tune coat, pattern, eyes and collar with the pickers while a live preview plays the poses.

![The Add a cat page](docs/images/app-add.png)

**Photo cat (with an AI assistant).** On the **Photo cat with AI** tab, choose the folder with your photos and copy the prompt it makes. Paste it into an AI coding assistant such as Claude Code, Codex or Cursor. The assistant follows the guide [docs/ADD_A_CAT.md](docs/ADD_A_CAT.md): it sets up Python, picks the best photo for each pose, cuts the cat out on your PC and writes the cat's folder. Press **Reload cats** and she appears. The installer ships the tools and the guide in its `resources\kit` folder, and when the Photo cat tab makes its prompt they are copied to the `kit` folder in DesktopPet's data folder, where the prompt points the assistant; your cats live in its `cats` folder. The data folder is `%APPDATA%\DesktopPet` on Windows, `~/Library/Application Support/DesktopPet` on macOS and `~/.config/DesktopPet` on Linux. You need Python 3.11 or newer; ffmpeg only if you want animated poses from videos.

## Privacy

The app never touches the network on its own: no telemetry, no accounts, and no automatic updates check. The Check for updates button in Settings sends one request to GitHub, only when you click it, to read the latest release number. If a newer version is out, **Download and install** downloads that version's file for your system from the GitHub release, checks it against the SHA-256 checksum GitHub lists for it, and installs it: on Windows, macOS and with the AppImage DesktopPet then starts again on the new version; the .deb opens in your software installer. That happens only when you click it. Your settings and cats stay in DesktopPet's data folder (`%APPDATA%\DesktopPet`, `~/Library/Application Support/DesktopPet` on macOS, `~/.config/DesktopPet` on Linux). Cutting a cat out of a photo runs locally (the cut-out model is a one-time download of about 224 MB by the tools, not by the app). The one exception is the AI route: the assistant you choose reads your photos to pick poses, so they are seen by that AI service. Use only photos you are happy to share with it. Photos with people in them are best left out.

## Development

```bash
npm test                           # unit tests (node --test)
bash tools/run-scenarios.sh        # scripted simulator checks in headless Chrome
bash tools/run-app-checks.sh       # app window checks in headless Chrome, against a stubbed backend
bash tools/check-pixels.sh compare # pixel-art snapshot check (448 renders must be identical)
npm run validate-cat -- <folder>   # check a cat folder
bash tools/linux-ci.sh             # the Linux checks CI runs on a virtual X display (Linux only; see the script for what it needs)
bash tools/mac-ci.sh               # the macOS checks CI runs (macOS only; opens TextEdit and installs to ~/Applications)
```

The three check scripts start `python -m http.server`, so they need Python on PATH, and Chrome at its default install path or `CHROME=<path>` set (`PORT=<n>` changes the default port 8765).

The simulator and previews are plain pages; serve the repo root with `python -m http.server 8765` and open:

- `http://localhost:8765/tools/sim.html?look=pixel` runs the brain and overlay on a fake two-screen desktop
- `http://localhost:8765/tools/app-preview.html#/cats` shows the app window with a stubbed backend (`?clean` hides the test-only cats)
- `http://localhost:8765/tools/poses.html` shows every pixel pose

How the code fits together is in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## License

[MIT](LICENSE)
