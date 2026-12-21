# Using DesktopPet with the keyboard only

Most of DesktopPet can be reached without a mouse: the tray menu, the app window and steering a cat. Some things need the pointer, and they are listed under [What still needs a mouse](#what-still-needs-a-mouse). This page says how, and it says plainly where something has not been tried. A line marked "not yet tried on a real desktop" is written from how the operating system is documented to behave, not from a test on a real tray; if it is wrong on your desktop, the wording in this file is the thing to fix.

The cats' own keyboard control works from anywhere: you do not need the app window or the tray.

## Windows

- **Reach the tray icon.** Press Win+B to move focus to the notification area, use the arrow keys to find the DesktopPet cat (it may be in the overflow, the up-arrow menu), then Enter or Space to activate it, which shows the menu, as a right click does. Shift+F10 or the Menu key on the icon shows the menu too. Not yet tried on a real desktop.
- **Use the menu.** Up and Down move, Enter chooses, Right opens a submenu (Play, Quiet & away, Look & feel, More), Left closes it, Esc closes the menu. The first entry is **Open DesktopPet**, which opens the app window.
- **Without the tray.** Ctrl+Alt+K starts steering the cat nearest the pointer (see [Steering a cat](#steering-a-cat)). Ctrl+Alt+H hides the cats and brings them back. If another program already uses a shortcut, DesktopPet logs it and the tray is the way.

## macOS

- **Reach the tray icon.** The icon lives in the menu bar. Turn on keyboard navigation in System Settings > Keyboard, then press Ctrl+F8 (Fn+Ctrl+F8 on a keyboard whose top row is media keys) to move focus to the status icons, use the arrow keys to find the cat, and press Space or Enter to open the menu. With VoiceOver on, its menu bar commands reach it too. Not yet tried on a real desktop.
- **Use the menu.** Up and Down move, Enter chooses, Right opens a submenu, Esc closes it.
- **Without the tray.** Cmd+Option+K starts steering the cat nearest the pointer; Ctrl+Alt+H hides the cats and brings them back (the Control and Option keys, not Command).

## Linux

- **Reach the tray icon.** It depends on the panel. Some panels let you focus the tray with a keyboard shortcut and some do not, and on a desktop with no tray (stock GNOME without the AppIndicator extension) there is no icon at all. On a panel with no keyboard way to the tray, the icon may be unreachable from the keyboard. Not yet tried on a real desktop.
- **Without the tray.** On X11, Ctrl+Alt+K starts steering and Ctrl+Alt+H hides the cats and brings them back; neither needs the tray. Launching DesktopPet again from the application menu opens its window.
- **Wayland.** Steering is not available (Wayland keeps the keyboard and the pointer private), and the cats cannot be petted or picked up. The app window, its pages and the tray work as above where the panel shows the tray.

## The app window

On Windows, click the tray icon (on macOS and Linux a click shows the menu); or choose **Open DesktopPet** in its menu, or launch DesktopPet again.

- **Tab and Shift+Tab** move through the links and controls in reading order: the brand link, CATS, SETTINGS, then the page. Every control has a name a screen reader reads, and each page has one heading. The page's name is announced when you move to another page.
- **Space** switches a switch and ticks a check box; **Enter** presses a button or follows a link. A group of choices drawn as a row of buttons (look, size, activity) is a radio group: Tab reaches the group once and the arrow keys move inside it.
- **The Add page's tabs** (how to make your cat) are one tab stop; Left, Right, Home and End move between them.
- **Esc** closes the question that asks you to confirm removing a cat. The other questions (reset settings, restore a backup) are answered with their buttons.
- **Adding a cat.** The cut-out page paints the cat out of a photo from the keyboard too: Tab to the photo, press **Space** (or **Enter**) to lower the pen, move it with the **arrow keys** (**Shift** with an arrow moves it four times as far), and press Space again to lift it. **Esc** lifts the pen as well, and so does leaving the photo with Tab. Each lowered pen is one step for UNDO. The brush size and PAINT or ERASE are the controls beside the photo. Everything else about adding a cat (the pixel pickers, adopting one of the four ready-made cats, adding a cat file, the guided prompt for photo poses) works from the keyboard.
- **Reduce motion.** The app follows the system's reduced-motion setting, and has its own **Reduce motion** choice in Settings (Auto follows the system, On, Off); the cats stop their play under either.

What was checked: the app window's checks (`bash tools/run-app-checks.sh`, run on every release in headless Chrome) cover the names on controls and the radio groups. `tools/a11y-audit.mjs` walks the focus order and the focus marks with Tab alone, but it was last run before 1.11.0, so the Falling snow choices have not been through it. It was not run with a screen reader on a real desktop, and nothing in this section was checked on macOS or Linux. Not yet tried on a real desktop.

## What still needs a mouse

- Petting a cat and picking one up (the welcome's first two steps can be skipped with NEXT).
- Pinning a perch (**Play > Pin a perch...**) and placing the cat bed (**Look & feel > Place the cat bed...**): each ends with a click on the desktop. **Esc** cancels the bed, and the tray's **Cancel perch placement** or **Cancel bed placement** entry cancels either.
- The laser pointer, which follows the pointer.
- On some Linux panels, the tray icon itself cannot be reached from the keyboard.

## Steering a cat

Press **Ctrl+Alt+K** (Cmd+Option+K on a Mac), or choose Steer a cat in the tray, to drive the cat nearest the pointer. The tray picks by name instead. While you steer, these keys do not reach other programs, with or without Shift:

| Key | What the cat does |
|---|---|
| Left, Right | walks that way (hold Shift to run) |
| Up | jumps, or climbs where she can |
| Down | hops down |
| Space | pounces |
| S | sits |
| L | loafs |
| Z | sleeps |
| Escape | stops steering |

Pressing the hotkey again stops steering too, and so does a minute without input (moving the pointer counts as input). She can cross to a neighbouring screen: hold the arrow at the edge. Or let her follow your mouse instead of the keys.
