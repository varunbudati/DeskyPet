# Troubleshooting

Short answers, one problem each. If yours isn't here, open an issue and use the bug report form.

DesktopPet's data folder, used below, is `%APPDATA%\DesktopPet` on Windows, `~/Library/Application Support/DesktopPet` on macOS and `~/.config/DesktopPet` on Linux.

## Windows says "Windows protected your PC"

The installer isn't code-signed, so SmartScreen warns about it. Choose **More info**, then **Run anyway**. It installs for your user only and needs no admin rights.

## macOS won't open it, or says it is "damaged"

The app isn't signed with an Apple developer certificate, so Gatekeeper blocks the first launch.

1. Open DesktopPet from Applications and dismiss the warning.
2. Open **System Settings > Privacy & Security**, find the message about DesktopPet and choose **Open Anyway** (the button shows for about an hour after the blocked launch).
3. If it says the app "is damaged and can't be opened", run `xattr -dr com.apple.quarantine /Applications/DesktopPet.app` in Terminal and open it again.

If you can't find the menu bar icon (a full menu bar, or the notch, can hide it), open DesktopPet again from Applications and its window appears.

## Linux: what works on Wayland

DesktopPet asks the desktop for the windows and the pointer, and Wayland doesn't give those to other apps. On a Wayland session the cats still appear and walk along the bottoms of your screens, but they can't climb onto windows, come over to the pointer, ride along with a window, be petted or picked up, or hide for a full-screen app, and steering a cat isn't available (its tray entry is greyed out). Giving them a treat still works. (The app runs through XWayland when it's there, so the see-through windows can sit on top.)

For everything, log out and pick the **Xorg** session on the login screen (on Ubuntu: "Ubuntu on Xorg"). `echo $XDG_SESSION_TYPE` tells you which session you're in.

## Linux: no cats, or a message that they are hidden

On X11 the cats are drawn in see-through windows, which need a compositor. If none is running, DesktopPet hides the cats and says so. Turn on compositing in your desktop's settings (in Xfce: Window Manager Tweaks, then Compositor), or start one such as `picom`. The cats return as soon as it runs.

## Linux: no tray icon

Stock GNOME doesn't show app indicators without the AppIndicator extension. Launch DesktopPet again from your app menu to open its window instead.

## Linux: the AppImage won't start

AppImages need FUSE 2: `sudo apt install libfuse2t64` on Ubuntu 24.04, `libfuse2` on 22.04.

## I can't find the tray icon

On Windows it may be inside the little arrow next to the clock: drag it out to keep it in view. On macOS it is a cat head in the menu bar at the top right. On Linux see the entry above. Opening DesktopPet again from the Start menu, Applications or your app menu opens its window, which has most of the same controls.

## The welcome didn't open, or I want to see it again

The welcome opens by itself once, the first time DesktopPet runs on a PC with no earlier settings or cats. Updating from an earlier version never opens it. To see it again, open the app window, go to Settings and press **SHOW THE WELCOME AGAIN** in the Help and backup box at the bottom.

## The cats don't show on my second monitor

- Right-click the tray icon > **More > Screens**: make sure it says **All screens (roam freely)**, not **Only** one screen.
- Plug-in and unplug are noticed while the app runs, but if a screen still gets no cats, quit DesktopPet from the tray and start it again.
- On Linux X11 the compositor rule above applies to every screen.

## The cats hide while I watch a video or play a game

That's on purpose. When a window covers a whole screen, the cats on that screen hide, and they come back when it closes. It works per screen, so a video on one screen leaves the other screen's cats alone. It needs the app to see your windows, so it doesn't happen on a Wayland session (see above). On macOS, full-screen apps get a space of their own, which the cats stay out of.

On Windows, while a presentation or a full-screen game is running, all the cats step out and the tray says so, with **Show them anyway** if you want them back. To turn that off, untick **Hide in presentations** under **Quiet & away** in the tray, or in Settings.

To hide the cats everywhere yourself: right-click the tray icon > **Pause (hide cats)**, or **Quiet & away > Hide for 15 minutes** (also an hour, until tomorrow, or until you bring them back).

## Ctrl+Alt+H doesn't hide the cats

Ctrl+Alt+H hides the cats until you bring them back, and brings them back when you press it again. If another app already uses that shortcut, DesktopPet can't have it: use the tray instead (**Quiet & away > Hide until I bring them back**, then **Bring the cats back**). When the shortcut works, the tray shows it next to **Bring the cats back**. Hiding is not remembered: if you quit and start DesktopPet again, the cats are back.

## I can't steer a cat

Press **Ctrl+Alt+K** (**Cmd+Option+K** on a Mac) to steer the cat nearest the pointer, or use the tray: **Play > Steer a cat** and pick a cat by name.

- If another app already uses the shortcut, DesktopPet can't have it: use the tray. (The app logs this once; see "Getting more detail for a bug report" below.)
- On a Linux Wayland session steering isn't available, because Wayland keeps the pointer and other apps' keys private. Pick the Xorg session.
- The tray entry is greyed out while the cats are paused, hidden or stepped out for a presentation, while the laser pointer is on, or when no cat is out.
- While you steer, the arrow keys, Space, S, L, Z and Esc don't reach other apps, with or without Shift. Press **Esc** or the shortcut again to stop. She also goes back to her own life after a minute with no key and no pointer movement. DesktopPet holds those keys only while a cat is being steered.

## The treat didn't come out

**Play > Give them a treat** in the tray (and the button in the welcome) puts a biscuit on the floor of the screen with the most cats. It isn't available while:

- the cats are paused, hidden or stepped out for a presentation (bring them back first);
- it is quiet time or a focus session;
- the laser pointer is on (turn it off first; the laser can't be started while a treat is out either);
- no cat is out, or a treat is already out;
- you are holding a cat (put her down first).

Cats that are asleep, curled up or cuddling stay asleep. If nobody gets to the biscuit it goes away after about 45 seconds. The welcome tells you which of these it was.

## It uses too much CPU

In order of effect:

1. Switch **Look** (right-click the tray icon, or the app's Settings) to **Pixel art**. In our measurements (6 large cats, see [ARCHITECTURE.md](ARCHITECTURE.md)) the 3D look used more CPU than pixel art at every smoothness setting. The photo look hasn't been measured.
2. In the 3D look, lower **3D smoothness** in Settings: 12 frames a second cost a little more than the pixel look, and 60 cost the most. Cats at rest are redrawn only about 4 times a second in the pixel and 3D looks.
3. Use a smaller **Size** and fewer cats (up to six can be out; untick the ones you don't want in the tray menu).
4. Use **Pause (hide cats)** when you need every bit of the machine. The cats also stop by themselves when the PC sleeps or the screen is locked (Windows and macOS), and run at a lower frame rate on battery.
5. In winter, falling snow is a CPU cost of its own (it is on by default, and a bit more during Let it snow): set **Graphics** to **Light** first (Settings, or Look & feel in the tray; Light is the default and costs the least: measured at +7.4% total CPU over no snow in the Pixel look and -2.7% (within noise) in the Photo look, and +10.7% for a two-minute Let it snow in the Pixel look; Balanced measured +27.1% and Smooth +28.3% in the Pixel look, and +9.0% and +11.4% in the Photo look. The Photo figures are noisy (its no-snow baseline varied by 35% between rounds); see the table in the README), then set **Falling snow** to **Showers** or **Off** (Settings, or Look & feel in the tray).

If 3D can't run on your graphics setup, the cats draw as pixel art by themselves.

## Reset my settings

In the app window, go to Settings and press **RESET SETTINGS** in the Help and backup box. It puts the settings back to their defaults and keeps your cats. Or, to start from nothing: quit DesktopPet from the tray, delete `settings.json` in the data folder, and start it again. Your cats are not in that file: they stay in the `cats` folder, which you can leave alone.

To remove one cat you added, use its page in the app window.

## I added a cat and she doesn't appear

Press **RELOAD CATS** on the Cats page or the Add a cat page (the Photo cat with AI tab). For a photo cat, run `npm run validate-cat -- <her folder>` (from the source repository) or `node validate_cat.mjs <her folder>` (from the kit folder in the data folder); it prints what is wrong. Up to six cats are shown at once, so a seventh starts hidden: hide another cat, then tick her in the tray menu.

## A cat file was refused, or she was added but is not out

A `.deskycat` file is checked before anything is added. When it fails, nothing is added and the page says "Couldn't add that cat:" and the reason. Common reasons:

- "This isn't a DesktopPet cat file." The file is not a cat file, or it is damaged.
- "That file is bigger than 25 MB." The limit applies to the file itself.
- "This cat file was made by a newer DesktopPet. Update DesktopPet and try again."
- A message about a picture, for example a file that is not the kind of picture its name says.

A cat file never replaces a cat: if a cat with that name is already there, the new one gets a different folder name and both stay. If six cats are already out, the new cat is added but starts hidden, and her page says so: hide one on the Cats page, then show her.

Molly and Ciggy can't be exported, because they come with the app. To move your own cats and settings to another PC in one go, use **BACK UP** and **RESTORE** in Settings instead.

## The cut-out page says it can't open my picture

"This picture can't be opened here. Save it as a JPG or PNG first." The cut-out accepts JPG, PNG and WebP. A HEIC photo from a phone needs saving as JPG first (the phone's share or export option does this). A very large photo is fine: the page works on a smaller copy of it.

If the pose saved but the cat looks the same, switch **Look** to **Real photos**: a photo pose is drawn only in that look, and only for the behaviours you ticked for it. A cat can have up to 60 photo poses, and each behaviour up to 16.

## A restore went wrong

Restore is all-or-nothing: if anything in the file is wrong, nothing changes. The cats it replaces are kept once in the `restore-undo` folder in the data folder, so you can copy one back into `cats` by hand.

## Uninstall DesktopPet

Before you remove it, you can switch off **Start with Windows** (**Start at login** on macOS and Linux) in the tray menu under **More**, so nothing is left in the login list. Then quit DesktopPet from the tray and remove it:

- **Windows:** Settings > Apps > Installed apps, find DesktopPet, then **Uninstall**. The uninstaller keeps your settings and cats in `%APPDATA%\DesktopPet`; delete that folder if you want them gone too. **Portable zip:** quit DesktopPet and delete the folder you extracted it to; your settings and cats stay in `%APPDATA%\DesktopPet` as above. If Start with Windows is on, the copy you ran last is the one Windows starts: turn it off in the zip copy before deleting its folder, or start the installed app once afterwards.
- **macOS:** quit DesktopPet, then drag it from Applications to the Trash. Your settings and cats stay in `~/Library/Application Support/DesktopPet`; delete that folder to remove them.
- **Linux, .deb:** find the package name with `dpkg -l | grep -i -e desktoppet -e desktop-pet`, then `sudo apt remove <that name>`. **AppImage:** delete the `.AppImage` file. Either way your settings and cats stay in `~/.config/DesktopPet` (under `$XDG_CONFIG_HOME` if you set it); delete that folder to remove them.

If DesktopPet still starts at login after you removed it (or you forgot to switch the setting off):

- **Windows:** Settings > Apps > Startup (or Task Manager > Startup apps), then switch off or remove the DesktopPet entry.
- **macOS:** System Settings > General > Login Items, select DesktopPet, then press the minus button.
- **Linux:** delete `~/.config/autostart/desktoppet.desktop` (`$XDG_CONFIG_HOME/autostart/desktoppet.desktop` if you set `XDG_CONFIG_HOME`). DesktopPet writes this one file when Start at login is on, and nothing else.

## Getting more detail for a bug report

In the app window, go to Settings, then the Help and backup box, and press **SHOW DIAGNOSTICS**, then **COPY**. It shows the version, your system, your settings and the last few warnings, with your home folder, your user name and your cats' names replaced. Read it before you paste it into an issue.

For more, start DesktopPet from a terminal with the environment variable `DP_DEBUG=1`. It then prints each cat's position every 2 seconds and a line each time the windows it sees change. Paste a few lines into your issue, minus anything you'd rather not share. The app's own log of warnings and errors is the `desktoppet.log` file in the `logs` folder of the data folder.
