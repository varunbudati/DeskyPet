# DesktopPet

**Desktop pets for Windows, macOS and Linux: add a cat that walks across your screen, rides along with your windows, naps, and plays.**

[![Download](https://img.shields.io/badge/Download-Windows%20%7C%20macOS%20%7C%20Linux-blue)](https://github.com/varunbudati/DeskyPet/releases)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](LICENSE)
![Platform: Windows | macOS | Linux](https://img.shields.io/badge/Platform-Windows%20%7C%20macOS%20%7C%20Linux-0078D4)

![Two cats in the 3D look: one hops onto a window and strolls along its top, the other walks along the taskbar and climbs the side of another window; then they cuddle and one is petted](docs/images/hero.gif)

Desk cats for Windows, macOS and Linux. They walk along the bottom of your screens, hop onto your windows and ride along when you drag one, nap, chase a toy and let you pet them. Two starter cats, Molly and Ciggy, come built in. Add your own cat from a few pickers, or from photos of the real one.

## About

DesktopPet is a free, open-source desktop companion built with Electron. It adds animated cats to your desktop without accounts or telemetry, and it never checks for updates on its own (the Check for updates button in Settings sends one request to GitHub, only when you click it, and Download and install fetches the new version from GitHub only when you click that). Cats can be fully stylized pixel art, a stylised 3D cat painted from the same design, or custom photo cut-outs of real cats.

### Features

- Walk, climb, nap, chase toys, and interact with open windows
- Pet cats and pick them up, across one or more monitors (not under Linux Wayland, which keeps the pointer private)
- Use built-in pixel cats or add your own
- Steer a cat like a game (Ctrl+Alt+K, or Steer a cat in the tray menu): arrows walk, Shift runs, Up jumps or climbs, Down hops down, Space pounces, S sits, L loafs, Z sleeps, Esc stops; or let her follow your mouse
- Create a pixel cat with live coat and color pickers
- Create a photo cat from local images with a guided AI workflow, or cut a photo out by hand inside the app with no AI at all (**new in 1.10.0**)
- Switch to a 3D look, where each cat is a stylised 3D cat painted from her pixel design, at a smoothness you choose from 12 to 60 frames a second; it falls back to pixel art where 3D can't run
- Dress a cat up: a Santa hat (Auto puts one on every cat Dec 20 to 26), a party hat (Auto on Dec 31), a bow, a bandana that matches her collar, or round glasses. Pick them on a cat's page; turn the automatic seasonal ones off with Seasonal hats in Settings. Shown on pixel and 3D cats; a cat drawn from real photos wears nothing (a cat without photos is drawn as pixel art in that look, and does wear hers)
- A soft shadow under each cat that shrinks when she jumps (Shadows, in Settings and the tray menu), and in winter (Auto, Dec 1 to the end of February) a snow drift along the bottom of the screen, a dusting on window tops and paw prints that fade (Snow in winter, in Settings), and light **Falling snow** that piles up on window tops and the screen's bottom edge and melts after, a cat who sits and watches it, and windows that shake their snow off when you move them (**Falling snow**: Off, Showers or All winter, in Settings and the tray's Look & feel; **Let it snow** in the Play menu for a heavier fall; it pauses with the cats, in presentations, while the PC runs on battery and with Reduce motion)
- Start a new cat from one of 11 coat presets (orange tabby, tuxedo, calico, Siamese and more) or press Surprise me, and undo it with one click
- Adopt one of four ready-made cats (Marmalade, Midnight, Snowball and Domino) from the Add page, and rename her when you do
- Make any one cat bigger or smaller with the size slider on her page (70% to 130%), on top of the overall size
- Take a photo of your cats: the Photo page puts them on a backdrop you choose. It draws only the cats and never looks at your screen or any window. Save keeps the transparency; Copy puts the picture on white, ready to paste
- Hide the cats for a while (15 minutes, an hour, until tomorrow, or until you bring them back), with Ctrl+Alt+H; on Windows they step out by themselves during a presentation or a full-screen game
- Quiet on your PC: the cats pause when the PC sleeps (and, on Windows and macOS, while the screen is locked), and they move at a lower frame rate on battery
- Back up your cats and settings to one file, and copy a diagnostics report from Settings if something goes wrong
- **Behaviours (new in 1.9.0):** cats who are friends play-fight and nap beside each other, each cat has a personality, they sleep at night and curl up when you leave, they lie in wait at the edge of a window, they have a cat bed, a bird visits, you can play with a laser pointer, and Focus for... puts them to sleep while you work. Each one is described under [Behaviours](#behaviours) below
- **A welcome (new in 1.10.0):** the first time you run DesktopPet on a PC, three short steps show you how to pet a cat, pick one up and find the tray icon. Replay it any time from the Help and backup box at the bottom of Settings
- **Give them a treat (new in 1.10.0):** a biscuit drops on the floor of the screen with the most cats, and the cats that are awake come over and sniff it until it is eaten (Play > Give them a treat in the tray, or the button in the welcome)
- **Share a cat (new in 1.10.0):** save one of your own cats as a single `.deskycat` file and add a cat from one on this or another PC (see [Cat files](#cat-files))
- **What's new in 2.0.1:** a snow plough or shooting star cut off early by quiet time, a Focus session and the like is tried again within minutes instead of 20 to 80 minutes later (one you started with Surprise me keeps its usual timing); cats up near the top of the screen can now show a cat fact when the fact fits; the sleigh ends cleanly if the screen changes size mid-flight; the keyboard guide says the one-click tray open is Windows only; and small fixes to the tests and tools.
- **What's new in 2.0:** 2.0 is a milestone: your settings, cats and backups carry over.
  - On Windows, one click on the tray icon opens the app window (a double click works too, a right click shows the menu), and the window shows at once. On macOS and Linux a click shows the menu.
  - **Graphics** (Light, Balanced or Smooth): smoother falling snow and surprises, with the measured cost of each level in the table under Using it; it starts at Light.
  - **Surprises** (one switch, on by default): a snow plough clears the built-up drift now and then, a shooting star crosses the sky at night, Santa's sleigh flies Dec 20-26 with one of the cats riding, and now and then a cat shares a fun cat fact in a speech bubble. None makes a sound, none needs the internet, and none runs during quiet time, a focus session, a presentation or Reduce motion.
  - The cut-out page can be painted by keyboard.
  - The **Window play** switch (Settings and the tray) turns the cats' play with windows on or off.
  - The focus-session ring fixes: the sleepers stay down and the ring sits over one cat.
  - A portable zip for Windows, for running DesktopPet from a folder without installing it.
  - The three looks clips re-recorded with the cats apart.
- **What's new in 1.11.0:** the morning stretch and friendship fixes (a friendship no longer resets after a restore, and long-unseen friends fade), the cat bed has a 90 second placing limit and is saved when Windows logs off (best effort: a move in the last second can be lost), bigger photos open in the cut-out, the tray tooltip says what the cats are doing, friendship hearts read as "Friends with ...", a keyboard-only guide ([docs/KEYBOARD.md](docs/KEYBOARD.md)), and falling snow (see above)
- Keep everything local: no accounts or telemetry

### What they do

<table>
<tr>
<td align="center" width="50%"><img src="docs/images/do-walk.gif" alt="A cat walking along the bottom of the screen" width="320"><br><b>Walk the screen</b><br>along the bottom of your screens</td>
<td align="center" width="50%"><img src="docs/images/do-hop.gif" alt="A cat hopping onto a window and strolling along its top edge" width="320"><br><b>Hop onto windows</b><br>and stroll along their top edge</td>
</tr>
<tr>
<td align="center"><img src="docs/images/do-climb.gif" alt="A cat climbing the side of a window" width="320"><br><b>Climb</b><br>up the side of a window to reach the top</td>
<td align="center"><img src="docs/images/do-cuddle.gif" alt="Two cats cuddling, then one is petted and hearts float up" width="320"><br><b>Cuddle, and be petted</b><br>click a cat to pet her and she shows hearts</td>
</tr>
</table>

They also nap, chase a toy you toss, come for a treat, and settle on a cushion you pin to a window ledge (see [Using it](#using-it)). The clips above are recorded from the built-in simulator ([tools/sim.html](tools/sim.html), re-recorded with `node tools/make-showcase.mjs`). On Linux under Wayland the cats stay along the bottom of the screen and can't be petted or picked up (see [Linux](#linux)).

### Three looks

Switch the look any time from the tray icon: **pixel art** (drawn in code), **real photos** (cut-outs of the actual cat) and **3D** (a stylised 3D cat painted from her pixel design; it falls back to pixel art where 3D can't run). Molly and Ciggy have all three. A cat you make with the pixel pickers has pixel and 3D, and is drawn as pixel art in the photo look until she has photos of her own.

<table>
<tr>
<td align="center"><img src="docs/images/looks-pixel.gif" alt="Molly and Ciggy in the pixel look" width="300"><br><b>Pixel</b></td>
<td align="center"><img src="docs/images/looks-photo.gif" alt="Molly and Ciggy in the photo look" width="300"><br><b>Photo</b></td>
<td align="center"><img src="docs/images/looks-3d.gif" alt="Molly and Ciggy in the 3D look" width="300"><br><b>3D</b></td>
</tr>
</table>

## Install

### Windows

Download `DesktopPet-Setup-x.y.z.exe` from [Releases](https://github.com/varunbudati/DeskyPet/releases) and run it. It installs for the current user, no admin rights needed. The installer is not code-signed, so Windows SmartScreen may say "Windows protected your PC": choose **More info**, then **Run anyway**.

Prefer no installer? Download `DesktopPet-Portable-x.y.z.zip`, extract it anywhere and run `DesktopPet.exe`. It keeps your settings in the same place as the installed app, does not update itself (download the newer zip), and is removed by deleting its folder. If Start with Windows is on, the copy you ran last is the one Windows starts: turn it off in the zip copy before deleting its folder, or start the installed app once afterwards. Windows on ARM and Linux on arm64 are not offered.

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
- **Wayland** (the default on current Ubuntu, Fedora and KDE): Wayland keeps other apps' windows and the pointer private, so the cats only walk along the bottoms of your screens. They can't climb onto windows, come over to the pointer, or be petted or picked up, and steering a cat isn't available either. For all of that, pick the Xorg session on the login screen (on Ubuntu, "Ubuntu on Xorg").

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

Click the tray icon to open the app window (on Windows; double click works too), and right-click it for the menu (on macOS and Linux, clicking shows the menu). It may sit in the tray overflow. Prefer the keyboard? [docs/KEYBOARD.md](docs/KEYBOARD.md) says how to reach the tray, the app window and the cats' steering keys without a mouse. **Open DesktopPet** opens the app window: a card per cat, plus look (pixel, photo or 3D), 3D smoothness, size, activity, graphics, screens and start at login (called Start with Windows on Windows). The tray menu is grouped: **Play** (pin a perch, steer a cat, laser pointer, give them a treat, take a photo of the cats, let it snow, surprise me), **Quiet & away** (Focus for..., hide the cats), **Pause**, **Look & feel** (look, size, activity, graphics, the cat bed, falling snow) and **More** (screens, react to cursor, Start with Windows, or Start at login on macOS and Linux, and Behaviours).

- Click a cat to pet her, drag her to pick her up (not under Linux Wayland).
- **Graphics** (Settings, and the tray's Look & feel) sets how smoothly falling snow and the little surprises move: **Light** (the least CPU: snow at 8 pictures a second, 6 for the Pixel look's light fall, surprises at 15), **Balanced** (snow 15, surprises 24) or **Smooth** (snow 24, surprises 30). It does not change the 3D look, which keeps its own smoothness setting. The default is **Light**: it is the only level whose light snow stays within the 10% extra CPU limit in every measurement, and it costs the same as 1.11.0. Extra CPU of falling snow over no snow (total Chrome CPU, the median of paired rounds, on a quiet desktop PC with hardware graphics; `node tools/measure-fall.mjs --graphics light,balanced,smooth`, 5 rounds of 45 s at 1600 x 900). Each cell reads light snow / **Let it snow** (the two-minute heavy fall you ask for, reported and not limited):

  | Level | Rate | Light snow / Let it snow, Pixel | Light snow / Let it snow, Photo |
  |---|---|---|---|
  | Light | 8 a second | +7.4% / +10.7% | -2.7% / -3.2% |
  | Balanced | 15 a second | +27.1% / +22.9% | +9.0% / +10.1% |
  | Smooth | 24 a second | +28.3% / +27.4% | +11.4% / +19.7% |

  The Photo numbers are noisy: its no-snow baseline varied by 35% between rounds on this PC, so the tool flagged that run unreliable, and a negative figure means "within noise". On a wide screen (3840 x 1080, two screens side by side, Pixel only, 3 rounds of 45 s) the figures were Light +4.6% / +9.0%, Balanced +21.4% / +13.7%, Smooth +27.5% / +20.5% (Balanced and Smooth flagged unreliable). Your PC will differ; if falling snow costs too much, pick Light.

- **3D smoothness** (Settings, shown while the look is 3D) sets how many frames a second a moving 3D cat is drawn at: 12, 20, 30 (the default) or 60. Higher is smoother and uses more CPU: with 6 large cats the app used about 11%, 15%, 49% and 104% more than the Pixel look at 12, 20, 30 and 60 (measured; see docs/ARCHITECTURE.md). Resting cats are redrawn about 4 times a second at any setting.
- **Toss a toy** drops a felt mouse for the cats to bat.
- **Give them a treat** (tray: **Play > Give them a treat**, or the button in the welcome) drops a biscuit on the floor of the screen with the most cats, near the middle. The cats that are awake and free come over, sniff it, and once the first has sniffed for a moment and the others have got there it is eaten and the ones who reached it are happy. A cat on a window hops down first; cats asleep or cuddling stay asleep. It does not come while the cats are paused or hidden, in quiet time or a focus session, or while the laser pointer is on, and it is not run with the laser. If nobody gets to it, it goes after about 45 seconds.
- **Pin a perch** places a cushion on a window ledge for them to settle on.
- **Focus for...** (in the tray under **Quiet & away**) replaced "Settle down for 25 minutes" in 1.9.0; see Behaviours below.
- **Steer a cat** from the tray (or press Ctrl+Alt+K, Cmd+Option+K on a Mac; if another app already uses that shortcut, use the tray) to drive a cat (the hotkey picks the cat nearest the pointer; the tray picks by name); she goes back to her own life on Esc, on the hotkey again, or after a minute without input (moving the pointer counts as input, so the keys stay captured while you work with the mouse). While steering, the arrow keys, Space, S, L, Z and Esc don't reach other apps, with or without Shift. On Linux Wayland steering isn't available: Wayland keeps the pointer and other apps' keys private, so the tray entry is greyed out. It works on X11. She can cross to a neighbouring screen: hold the arrow at the edge, or move the pointer onto it.
- **Hide for a while** is under **Quiet & away** in the tray: for 15 minutes, for an hour, until tomorrow (7 am) or until you bring them back. The cats walk off the edge of the screen and walk back in when it ends. **Ctrl+Alt+H** hides them until you bring them back and brings them back when you press it again (or choose **Bring the cats back** in the tray). Hiding is not remembered: if you quit and start DesktopPet again, the cats are back. Unpausing also brings them back. If another app already uses Ctrl+Alt+H, use the tray.
- **Presentations and full-screen games (Windows).** While a PowerPoint slideshow (or another app's presentation mode) or a full-screen game is running, the cats step out of the way by themselves and stroll back when it ends. The tray shows that they stepped out, with **Show them anyway** if you want them. Turn it off with **Hide in presentations** under Quiet & away, or in Settings. A maximised window or a video in a window doesn't count.
- **Locked screen, sleep and battery.** The cats stop when the PC sleeps, and on Windows and macOS also while the screen is locked (Linux reports sleep only), and carry on when you are back. On battery falling snow stops and they move at a lower frame rate (on Windows noticed within a minute of unplugging, on macOS at once, and on Linux where the system reports battery status), and a 3D cat is drawn at 12 frames a second at most.
- **Reduce motion** (Settings, under Behaviour) is Auto (follows your system's reduced-motion setting), On or Off. When it applies, the cats don't roam between screens and don't chase the pointer. Your Activity choice is kept, and steering a cat yourself still works.
- **Help and backup** (bottom of Settings) shows a diagnostics report you can copy when something goes wrong. Home folder, your user name and your cats' names are replaced. Read it before you send it. **Back up** saves your settings and every cat to one file; **Restore** reads one back, all or nothing: if anything in the file is wrong, nothing changes, and the cats it replaces are kept once in a `restore-undo` folder in DesktopPet's data folder. Restore leaves this PC's Start with Windows (Start at login on macOS and Linux) and screen choice alone. **Reset settings** puts the settings back to the defaults and keeps your cats. **Show the welcome again** replays the three-step tour that opens by itself on a first run.
- **The welcome** opens by itself once, on a brand-new profile (no settings and no cats folder yet). It has three steps: pet a cat, pick one up and put her down, and where the tray icon is. The first two steps finish by themselves when you do the thing, and SKIP ends the tour early. On a desktop where the cats can't be touched (Linux Wayland) it says so and you press NEXT instead; the treat button still works. An update from an earlier version never opens it.
- Cats hide on a screen while a fullscreen app (video, game) covers it, and clicks pass straight through to your windows everywhere except on a cat.

![The Cats page](docs/images/app-cats.png)

## Behaviours

Version 1.9.0 adds nine things the cats do on their own or that you can start. Four of them have a switch: **Cat friendships**, **Day and presence**, **Bird visitors** and **Keep a diary**, and 2.0.0 adds two more, **Surprises** and **Window play**. Each is a row in the **Behaviours** box on the Settings page and also a checkbox in the tray under **More > Behaviours**; they all start on. The cat bed has its own switch in **Look & feel**. The laser pointer and Focus for... are things you start from the tray. Personalities have no switch (they are chosen per cat).

- **Cat friendships** (switch: Cat friendships). Cats who spend time together grow fond of each other. Friends play-fight (stalk, pounce, wrestle, chase) and nap beside one that is asleep. A cat's page shows a line with her friends and how close they are. Friendships are kept in your settings, fade slowly (about 2 points a day) and are included in a backup. Turn it off and they stop; the saved values stay until they fade.
- **Personalities.** Every cat has one of six: balanced, lazy, zoomies, shy, clingy or curious. Molly is curious (she roams and likes heights) and Ciggy is clingy (she follows Molly, cuddles often and comes to the pointer). Starter cats keep theirs. For your own cats, choose it in the **Personality** box on her page, or in the picker on the Add page. A cat who is balanced behaves exactly as before.
- **Day and presence** (switch: Day and presence). The cats sleep more from 23:00 to 06:00 by the PC's clock and stretch once in the morning, once a day. When you have been away from the keyboard and mouse for a while (6, 10 or 15 minutes for Calm, Normal and Playful) one cat curls up and the other cuddles up to her. If you come back with the **mouse**, the nearest cat on that screen trots over and sits for a few seconds; if you come back by keyboard, they only wake up. Locking the PC (or letting it sleep) for longer than that counts as being away too, and unlocking is the return. Reading how long you have been away uses the system's idle time and is never saved or sent anywhere. Where the system cannot say (Linux Wayland), this does nothing.
- **Window play** (switch: Window play, in **Settings > Behaviours** or the tray under **More > Behaviours**; on by default). A cat may lie in wait behind the side of a window, with half of her tucked out of sight, and pounce when the pointer comes close (this one needs **React to cursor** on). If you drag the window a cat is sitting on quickly, she hops and shakes. Toss a toy onto a window top and a cat there will go and bat it. Turn the switch off and none of this happens. "Peek" (a cat looking out from behind a window) is not in this release.
- **Cat bed** (switch: Cat bed in **Look & feel** in the tray, or in the Behaviours box). Choose **Place the cat bed...** and click once on the bottom of the screen or on a window top (Esc or a right click cancels). Cats go there to nap, two at a time. The bed never takes a click, so you can work right over it. If its window closes it drops to the floor. It is off until you place it. In the photo look two sleepers share one cuddling picture.
- **Bird visitors** (switch: Bird visitors). Now and then a small bird flies in and lands on a window top or the bottom of the screen. The cats freeze and creep up on it, but it always flies off before they can catch it, and it flies off at once if the pointer comes near. It does not come while a laser session or a Focus session is on. In the photo and 3D looks the bird is drawn rather than pixel art.
- **Surprises** (new in 2.0.0; switch: Surprises). Now and then something small happens on your desktop: a snow plough clears deep snow (sometimes only a window top, with a small one), at night a shooting star crosses the sky and the cats look up, Santa's sleigh flies by with one of the cats riding (Dec 20-26), and now and then a cat shares a fun cat fact in a speech bubble. They are rare, silent and never in the way of a click, and they stay away during quiet time, a focus session, a presentation and Reduce motion. Want to see one now? **Play > Surprise me** starts one if it can (the star at any time, the plough only when snow lies deep, Santa in December, a cat fact when a cat is free). Turn the switch off to stop them all.
- **Laser pointer** (tray: **Play > Laser pointer**; no hotkey). Switch it on and a red dot follows your pointer; awake cats crouch, chase and bat it. Cats who are asleep or curled up ignore it. It stops by itself after 2 minutes, and turning on steering, pausing or hiding ends it too. Clicks go straight through the dot to the app underneath.
- **Focus for...** (tray: **Quiet & away > Focus for...**: 25 minutes, 50 minutes, or your own length; **End focus session** while it runs). The cats go to the left end of the bottom of the screen and sleep, with a thin ring above them showing how much time is left. When it ends they wake, one comes to the pointer, and you get a quiet "Break time" notification; the cats then play for 5 minutes. Set your own length in **Settings > Behaviours > Focus length** (1 to 180 minutes, 40 to start with). Pause freezes the timer; hiding the cats or locking the screen does not. A focus session does not survive quitting DesktopPet.
- **Cat diary** (switch: Keep a diary). A **Today** box on each cat's page says in a few friendly lines what she got up to, and shows a seven-day strip of her naps. It keeps **counts only**, per cat and per day: how long she napped, how many windows she landed on, how often she was petted or cuddled, and the like. No times of day, no window titles, no screens. The counts stay on this PC in a file called `diary.json` in DesktopPet's data folder, are never sent anywhere, and **turning Keep a diary off deletes the file**.

A cat who is steered, held, hidden or on a screen with a full-screen app is left out of all of this, and while the cats are hidden, paused, in a presentation or the PC is locked, nothing is left on screen: no bird, no laser dot, no bed. With **Reduce motion** on, the cats do not play-fight, lie in wait, greet you, hop when a window is dragged, run in bursts or chase the dot or the bird.

## Add your own cat

Up to six cats can be out at once. Open the app window, choose **Add a cat**, then pick a way.

**Pixel cat (a minute).** Type a name and a description ("orange tabby, white chest, green eyes"), then fine-tune coat, pattern, eyes and collar with the pickers while a live preview plays the poses.

![The Add a cat page](docs/images/app-add.png)

**Photo cat (with an AI assistant).** On the **Photo cat with AI** tab, choose the folder with your photos and copy the prompt it makes. Paste it into an AI coding assistant such as Claude Code, Codex or Cursor. The assistant follows the guide [docs/ADD_A_CAT.md](docs/ADD_A_CAT.md): it sets up Python, picks the best photo for each pose, cuts the cat out on your PC and writes the cat's folder. Press **Reload cats** and she appears. The installer ships the tools and the guide in its `resources\kit` folder, and when the Photo cat tab makes its prompt they are copied to the `kit` folder in DesktopPet's data folder, where the prompt points the assistant; your cats live in its `cats` folder. The data folder is `%APPDATA%\DesktopPet` on Windows, `~/Library/Application Support/DesktopPet` on macOS and `~/.config/DesktopPet` on Linux. You need Python 3.11 or newer; ffmpeg only if you want animated poses from videos.

**Photo cat, no AI (new in 1.10.0).** Make the cat first (the pixel pickers are enough), open her page and choose **CUT OUT A PHOTO HERE**. Pick a photo (JPG, PNG or WebP; a HEIC photo from a phone must be saved as JPG first) or drop one on the page, paint over the cat with the soft brush, and press **MAGIC EDGES** to snap the paint to the colour edges around it. Watch the cut-out on a checkerboard, choose what the pose is for (sit, sleep, walk and so on), which way she faces and how tall she is on screen, and press **SAVE POSE**. It all happens on your PC with no AI model and no network, and only the finished cut-out is saved to her folder, not your photo. It is rough on whiskers and fluff: for the best cut-outs use the AI route. It works for cats you added, not for Molly and Ciggy.

### Cat files

A cat you added can be saved as one file and added again on this PC or another. Open her page and press **EXPORT CAT FILE** to save `<name>.deskycat` (Molly and Ciggy are not exported: they come with the app). The file holds her design and the photos she uses, and nothing else: no settings, no folder paths, and the photo details (such as camera and place tags) are stripped from the pictures. To add a cat from a file, press **IMPORT A CAT FILE...** on the Add a cat page, or drop the file on the app window. A file bigger than 25 MB is refused. The file is checked before anything is added, and a cat file never overwrites a cat: if the name is taken she gets a different folder name, and if six cats are already out she is added but starts hidden (the page tells you). Only add cat files from people you trust.

## Privacy

The app never touches the network on its own: no telemetry, no accounts, and no automatic updates check. The Check for updates button in Settings sends one request to GitHub, only when you click it, to read the latest release number. If a newer version is out, **Download and install** downloads that version's file for your system from the GitHub release, checks it against the SHA-256 checksum GitHub lists for it, and installs it: on Windows, macOS and with the AppImage DesktopPet then starts again on the new version; the .deb opens in your software installer. That happens only when you click it.

Everything else stays on your PC, in DesktopPet's data folder (`%APPDATA%\DesktopPet` on Windows, `~/Library/Application Support/DesktopPet` on macOS, `~/.config/DesktopPet` on Linux): your settings, your cats, and a small local log of warnings and errors in a `logs` folder (bounded in size, with your home folder and name replaced, and never sent anywhere). It feeds the diagnostics report you copy yourself. The cat diary keeps only counts, in a file on this PC, and turning it off deletes the file (see Behaviours). The photo booth draws only the cats, from the app's own picture of them, and never captures your screen or any window; a photo is written only where you save it, or to the clipboard when you press Copy. A cat file and the in-app cut-out use no network either.

Cutting a cat out of a photo with the AI route runs locally (the cut-out model is a one-time download of about 224 MB by the tools, not by the app). The one exception is that route itself: the assistant you choose reads your photos to pick poses, so they are seen by that AI service. Use only photos you are happy to share with it. Photos with people in them are best left out.

The full list, with what is stored and where, is in [docs/PRIVACY.md](docs/PRIVACY.md).

## Help

- [docs/TROUBLESHOOTING.md](docs/TROUBLESHOOTING.md): short answers (SmartScreen and Gatekeeper warnings, Wayland, no tray icon, CPU use, a cat that doesn't appear).
- [docs/PRIVACY.md](docs/PRIVACY.md): what is stored on your PC and the only things sent over the network.
- [CONTRIBUTING.md](CONTRIBUTING.md): run it from source, run the checks, submit a cat or a fix.
- [SECURITY.md](SECURITY.md): how to report a security problem privately.
- [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md): how we treat each other in issues and pull requests.
- Found a bug or have an idea? Open an [issue](https://github.com/varunbudati/DeskyPet/issues/new/choose) and pick a form.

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

The three check scripts start `python tools/serve.py` (a small static server for 127.0.0.1), so they need Python on PATH, and Chrome at its default install path or `CHROME=<path>` set (`PORT=<n>` changes the default port 8765).

The simulator and previews are plain pages; serve the repo root with `python tools/serve.py 8765` and open:

- `http://127.0.0.1:8765/tools/sim.html?look=pixel` runs the brain and overlay on a fake two-screen desktop (add `&steer=molly` to steer her with the keys; click the page first)
- `http://127.0.0.1:8765/tools/app-preview.html#/cats` shows the app window with a stubbed backend (`?clean` hides the test-only cats)
- `http://127.0.0.1:8765/tools/poses.html` shows every pixel pose

How the code fits together is in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md). To contribute, see [CONTRIBUTING.md](CONTRIBUTING.md).

## License

[MIT](LICENSE)
