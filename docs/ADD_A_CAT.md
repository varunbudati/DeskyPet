# Add a photo cat to DesktopPet

This guide is for an AI coding assistant (Claude Code, Codex, Cursor and similar) that a person has pointed at their cat photos. Follow it step by step and do not guess: every command, file name and allowed value you need is below. A curious person can follow it by hand too.

The result is a folder with a `cat.json` and some transparent PNG cut-outs. DesktopPet reads that folder and shows the cat on the desktop, in three looks: a pixel look and a 3D look (both drawn from the `pixel` design) and a photo look (the cut-out photos). A cat without photos is shown in the pixel and 3D looks, and as pixel art in the photo look.

**Two other ways, for people.** This guide is the route that uses an AI assistant.

- **No AI assistant: the cut-out in the app.** Make the cat first (the Add a cat page, Pixel cat), open her page and press **CUT OUT A PHOTO HERE**. Choose a photo (JPG, PNG or WebP; save a HEIC photo as JPG first), paint over the cat with the soft brush, press **MAGIC EDGES** to snap the paint to the colour edges, and check the cut-out on the checkerboard. Then choose what the pose is for (sit, sleep, loaf, walk, stretch, bat, pet, fall, climb, held or bellyroll), which way she faces and her height on screen, and press **SAVE POSE**. It adds one pose at a time to her `photos` folder and `cat.json`, so you can come back for more. It needs no assistant, no model and no network, and nothing leaves your PC. It is rough on whiskers and fluff: the steps below cut out better.
- **Moving or sharing a cat: cat files.** **EXPORT CAT FILE** on a cat's page saves her design and the photos she uses as one `<name>.deskycat` file (the starter cats can't be exported). On another PC, or after a fresh install, press **IMPORT A CAT FILE...** on the Add a cat page (or drop the file on the app window) to add her again. The file is checked before she is added, and the photo details are stripped from her pictures when it is saved and again when it is read. It is the way to share a cat you made with this guide; to move everything at once, use **BACK UP** and **RESTORE** in Settings.

## Where things are

- **The kit folder** is the folder that contains this guide. It also holds `make_cutout.py`, `make_walk.py`, `requirements.txt`, `validate_cat.mjs` and `catdef.mjs`. Work from it: `cd` into it first. (In the source repository the same files live in `tools/` and `docs/`; the commands below work there too.)
- **The cat folder** is given in the user's prompt, as `<userData>\cats\<id>`. The cat's **id is that folder's name**. Use the folder exactly as given.
- **The photos folder** is also given in the user's prompt. Only read from it.
- **The cat's name** is given in the user's prompt.

Rules:

- Never write outside the cat folder, except the `.venv` folder in the kit folder (step 1). Do not edit the kit files, other cats, or DesktopPet's settings.
- Never delete or move the user's original photos or videos.
- Privacy: the cut-outs are made on this PC. But you read the photos to choose the poses, so they are seen by whichever AI service you run on. Say so to the user in one line before you start. Do not upload photos anywhere else.

Below, `<kit>` is the kit folder, `<cat>` is the cat folder, `<id>` its name, `<Name>` the cat's name, `<photos>` the photos folder. The commands are written for Windows. On Linux or macOS use `python3` where they say `python`, `.venv/bin/python` where they say `.venv\Scripts\python.exe`, and `/` in paths.

## Step 1. Set up Python in the kit folder

You need Python 3.11 or newer (`python --version`; 3.12 is known to work). The cut-out package, rembg, requires 3.11 or newer. If it is missing, tell the user to install it (`winget install Python.Python.3.12`; on macOS `brew install python@3.12` or the installer from python.org; on Linux the distribution's packages, such as `sudo apt install python3 python3-venv`) and stop.

```
cd <kit>
python -m venv .venv
.venv\Scripts\python.exe -m pip install -r requirements.txt
```

Use `.venv\Scripts\python.exe` for every Python command below (no activation needed). The install takes a few minutes. The first time a cut-out runs, it downloads the cut-out model once (about 224 MB); after that everything is offline.

- HEIC and HEIF photos (iPhone) work out of the box.
- ffmpeg is needed **only for videos**. Check `ffmpeg -version`. If it is missing and the user has videos worth using, install it with `winget install Gyan.FFmpeg` (it may need a new terminal to be on PATH; on macOS `brew install ffmpeg`; on Linux `sudo apt install ffmpeg` or the distribution's equivalent), or pass `--ffmpeg <full path to ffmpeg.exe>` to `make_walk.py`. If you cannot get ffmpeg, skip the videos and say so.

## Step 2. Screen the photos

Look at the photos (and, for videos, a few frames). Pick **one best photo per pose**, and skip the rest.

A good photo: the **whole cat is in frame** (nothing cut off), **sharp**, evenly lit, and **nothing else in front of the cat**. Only the cat should be in the shot: no people, hands or other pets. A photo with a person or another animal in frame cut-outs badly, and it is the user's privacy as well: **ask the user before using any photo that shows a person**, and never use one without a yes. Skip blurry, dark, heavily cropped or far-away photos. Aim for 3 to 11 poses; a cat with only a `sit` photo still works.

The poses (use these names for the pose and in `--states`; the same names are the states):

| State | What the cat is doing | A good photo |
|---|---|---|
| `sit` | resting upright, the default | sitting upright, facing the camera or side-on. **Most important**: any state without its own photo borrows this one |
| `stand` | standing still | standing, side-on (falls back to `sit` if missing) |
| `walk` | walking along the screen | walking side-on, mid-stride (a video loop is better, step 3) |
| `sleep` | asleep, with little z's | curled up or lying with the head down |
| `loaf` | tucked up, paws under | the "loaf" or lying with paws tucked |
| `pet` | being stroked | lying relaxed, or any happy lying pose |
| `stretch` | a long stretch | the front-down or full body stretch |
| `bat` | batting at the pointer | a paw raised or reaching |
| `fall` | falling | an awkward flailing pose, e.g. belly up |
| `climb` | climbing a window edge | stretched up the side of something, or reaching up |
| `held` | picked up by the pointer | any upright pose; dangles from the back |
| `bellyroll` | rolling on its back | on the back, belly up (a short video loop is better) |
| `jump` | jumping between surfaces | a mid-leap or stretched pose (falls back to `sit`) |
| `cuddle` | two cats cuddling | a cosy lying pose (falls back to `sit`) |

Any state you do not give a photo to shows the `sit` photo. You do not need all of them. One pose can serve several states (`--states sit,stand,held`). A state can also have **several poses**: with a few different photos of the cat sitting, the app picks one of them each time the cat starts to sit, so it looks less repetitive. At most 16 poses per state; extra ones are ignored. Give each photo its own pose name (`sit`, `sit2`, `sit3`). Use `--states` for the first photo of a state (it replaces whatever that behaviour had), and `--add-to-states` for each further photo, which adds it to the state's list instead of replacing the photo. In `cat.json` a state is then a list: `"sit": ["sit", "sit2", "sit3"]` (a single pose can still be written as a plain name).

## Step 3. Cut them out

For each chosen photo, run from `<kit>`:

```
.venv\Scripts\python.exe make_cutout.py "<photos>\IMG_1.HEIC" sit --cat-dir "<cat>" --name "<Name>" --height 110 --facing 0 --states sit,stand,held
```

The first run creates `<cat>\cat.json` (this is why `--name` is required then); later runs change only its `photos` part. It writes `<cat>\photos\<pose>.png`. The arguments:

- `<pose>` (second argument): a short name, only `a-z`, `0-9`, `-`, `_`, at most 32 characters. Using the state's name is simplest; a second photo for the same state gets its own name (`sit2`).
- `--cat-dir`: the cat folder, exactly as the user gave it. The tool refuses a folder whose name is not a valid id.
- `--name`: the cat's name; only needed on the first run, harmless after.
- `--height`: how tall the cat appears on screen in pixels at the default size (M). Rough values: **100 to 120 sitting or standing, 90 to 100 walking, 60 to 80 lying, curled or loafing, 60 to 70 stretching.** A pose that is wide and low needs a smaller number than a tall one. Keep the cat's apparent size similar across poses. Default 100; it must be 16 to 600 (the tools refuse a value outside that, and DesktopPet would skip such a pose).
- `--facing`: which way the cat faces **in the photo**: `1` right, `-1` left, `0` towards the camera (or no clear direction). Judge it from the image, not from the file name. The app flips the picture as the cat turns.
- `--states`: comma-separated states (from the table) that should use this photo. Allowed: `walk, stand, sit, pet, loaf, sleep, jump, fall, climb, held, cuddle, stretch, bat, bellyroll`.
- `--add-to-states`: comma-separated states (same names) that get this photo as one more choice, next to the photos they already have. Example, a second sitting photo:

  ```
  .venv\Scripts\python.exe make_cutout.py "<photos>\IMG_2.HEIC" sit2 --cat-dir "<cat>" --height 110 --facing 0 --add-to-states sit
  ```
- `--clean`: use when a thin strand of something is caught with the cat (a blind cord, a fringe, whiskers of background).
- `--brighten 1.6`: for a dark or backlit photo (1.3 to 1.8).

Then open each PNG in `<cat>\photos\` to look at it. It should show the whole cat on a transparent background (it looks like a checkerboard or a plain colour in a viewer). If it is missing a leg, includes the background or another animal, redo it with `--clean`, a different photo, or drop the pose.

**Videos (optional but nice):** a short loop looks much better for `walk` and `bellyroll`. Find a stretch of 1 to 3 seconds where the cat moves side-on with the whole body in view (look at frames with ffmpeg, e.g. `ffmpeg -i clip.mov -vf fps=2 frames_%02d.png` into a scratch folder outside the cat folder). Then:

```
.venv\Scripts\python.exe make_walk.py "<photos>\VID_1.MOV" walk --cat-dir "<cat>" --start 3.2 --end 4.6 --fps 8 --height 96 --facing 1 --states walk --pingpong
```

If this is the first tool you run for a new cat (no `<cat>\cat.json` yet), add `--name "<Name>"` as in step 3: without it the tool stops with "does not exist yet".

`--start` and `--end` are seconds into the video; `--fps` (default 12; it must be 0.1 to 60) is both how many frames are taken per second and the playback speed, so 6 to 12 is plenty; `--pingpong` plays forward then backward, which loops seamlessly for back-and-forth motion (use it unless the stretch is already one full stride that loops by itself). `--facing` is the direction the cat moves in the clip. The other options (`--height`, `--clean`, `--brighten`, `--max-side`, `--ffmpeg`) are as above. It prints one line per frame while cutting out, and writes `<cat>\photos\<pose>\NN.png`. The run takes a few seconds per frame. Keep clips short.

Make sure at least the `sit` state ends up with a pose.

## Step 4. Write the pixel design

The same `cat.json` needs a `pixel` object describing the coat, for the pixel look (and the cat's picture in the app). Open `<cat>\cat.json` and add (or fill) `"pixel"` next to `"photos"`, matching the coat in the photos. Keep every other key and the file valid JSON. Edit it with a JSON-aware script or an exact edit (for example load the file, add the `pixel` key, write it back with a trailing newline); do not rewrite or reorder `photos`.

**Adding photos to a cat that already exists** (the prompt names a folder that already has a `cat.json` with a `pixel` design): keep its `pixel` exactly as it is, unless the user asks you to change it. The user may have designed it in the app.

```json
"pixel": {
  "pattern": "tabby", "stripes": true,
  "coat": "#d98a3d", "stripe": "#8f4a1b", "light": "#f4d9a8", "patches": null,
  "white": "chest", "eyes": "#6fb04f", "collar": null,
  "tag": "#d3d7df", "nose": "#d0928a", "earIn": "#d9a597", "fur": "short"
}
```

Fields (anything missing or invalid falls back to a default tabby value):

| Field | Allowed values |
|---|---|
| `pattern` | `solid`, `tabby`, `calico`, `tortie`, `tuxedo`, `pointed` |
| `stripes` | `true` or `false` (true for tabby only) |
| `coat` | the main fur colour, `#rrggbb` |
| `stripe` | the stripe or darker marking colour, `#rrggbb` |
| `light` | the muzzle and belly colour (the body colour of a `pointed` cat), `#rrggbb` |
| `patches` | the second patch colour for `calico` and `tortie`, else `null` |
| `white` | `none`, `chest`, `socks`, `chestSocks`. A `tuxedo` is always drawn with `chestSocks`, a `tortie` or a `pointed` cat with `none` |
| `eyes`, `tag`, `nose`, `earIn` | `#rrggbb` (eyes, collar tag, nose, inner ear) |
| `collar` | `#rrggbb`, or `null` for no collar |
| `fur` | `short` or `fluffy` |

All colours are six-digit hex like `#8a6a45`. For the common coats use the app's own values, which already look right together:

| Coat word | `coat` | `stripe` | `light` | `patches` (calico/tortie) |
|---|---|---|---|---|
| orange (ginger, red) | `#d98a3d` | `#8f4a1b` | `#f4d9a8` | `#3a2a1c` |
| brown | `#8a6a45` | `#3a2a1c` | `#dccaa6` | `#d98c3b` |
| grey (gray, blue) | `#8d929b` | `#4a4e57` | `#d4d7dc` | `#d98c3b` |
| black | `#2b2b30` | `#121214` | `#6a6a72` | `#d98c3b` |
| white | `#f1eee8` | `#c9c4ba` | `#ffffff` | `#d98c3b` |
| cream | `#ead7ac` | `#b89a64` | `#f8eed6` | `#d98c3b` |
| silver | `#b8bcc4` | `#6c7079` | `#e6e8ec` | `#d98c3b` |
| calico, no colour named | `#2b2b30` | `#121214` | `#f6f1e7` | `#d98c3b` |
| siamese (pointed), no colour named | `#4a3a30` | `#2a1f1a` | `#f1e6d0` | not used |

Eye words: green `#6fb04f`, yellow `#d6cc4b`, gold `#d8a63a`, amber `#cf8f2e`, copper `#b8652e`, blue `#4f8fd6`. Collar words: red `#cc2a30`, blue `#2f7de1`, green `#3f9e4d`, purple `#7c3fa9`, pink `#e56fa6`, yellow `#ecc94a`, orange `#e8873a`, black `#26262b`, white `#f0f0f0`, teal `#2ba3a3`. If the cat wears no collar, `"collar": null`. Pick the closest from the photos; use custom hex colours for anything else.

A shortcut in the source repository (not in the kit): the app's own "describe your cat" turns a sentence into this object. Run from the repository root:

```
node -e "import('./src/renderer/logic/describe.mjs').then(m => console.log(JSON.stringify(m.describeToDesign('orange tabby, white chest, green eyes'), null, 2)))"
```

It understands coat colours (orange, brown, grey, black, white, cream, silver), patterns (tabby, solid, calico, tortie, tuxedo, siamese), `white chest/socks/mittens/bib` (also `<colour> and white`, which gives a white chest and socks; belly, tummy, face, muzzle and blaze count as chest; paws, feet, toes and boots as socks), seal/blue/lilac/chocolate point (as siamese, `pointed`), `<colour> eyes`, `<colour> collar` or `no collar`, and `fluffy` or `short haired`.

Optional: `"traits"` (`personality`: one of six values, how she carries herself: `balanced` (the default, and what an unknown value becomes), `lazy` (naps a lot, short slow walks), `zoomies` (bursts of running, jumps and roams more), `shy` (keeps her distance from the cursor and the other cat, perches high), `clingy` (follows the other cat and the cursor, cuddles often) or `curious` (inspects ledges, explores other screens). Only set it if the user says what the cat is like; Molly is `curious` and Ciggy is `clingy`; `likesHeights`, `inspectsEdges`: true or false; `rollChance`: 0 to 1; `rollSeconds`: 0.5 to 10). Leave it out unless the user asked. The user can also fine-tune the design later on the cat's page in DesktopPet.

## Step 5. Validate

From the kit folder:

```
node validate_cat.mjs "<cat>"
```

(In the source repository: `npm run validate-cat -- "<cat>"`.) It prints one line per problem (`ERROR ...` or `WARN ...`), then `OK <id>: N poses, M states` or `FAILED <id>: K problems`; the exit code is 0 only when there are no errors. Fix every `ERROR` by correcting the file or re-running step 3, then validate again until it says `OK`. Treat a `WARN` as a prompt to check: a missing `pixel` or `sit` state is worth fixing.

The validator needs Node.js. If `node --version` fails, skip this step (do not install Node just for it) and tell the user so: when they press RELOAD CATS, DesktopPet checks the folder itself and shows any problem as a warning card on its Cats page.

## Step 6. Show the user, then hand over

Show the user the result: list each cut-out file by full path (`<cat>\photos\...`), say which states use which poses, show the `pixel` design in words (for example "orange tabby, white chest, green eyes, no collar"), and if you can display images, show the cut-outs. Mention anything you skipped and why (a photo with a person, a blurry pose, no ffmpeg).

Then tell the user: **press RELOAD CATS in DesktopPet (the Add a cat page) and the cat will appear.** Do not start or stop DesktopPet yourself, and do not touch anything else.

## If something goes wrong

- `No cat found in that photo`: the cut-out found nothing. Use a closer, clearer photo.
- `... is not a valid cat id`: you passed the wrong folder. Use exactly the folder from the prompt (lowercase letters, digits and dashes).
- `does not exist yet: pass --name`: the first command for a cat needs `--name "<Name>"`.
- A pose looks wrong in a viewer: redo it with another photo, `--clean` or `--brighten`.
- Redoing a pose is safe: running the tool again for the same pose name replaces it. That includes switching a pose between a photo (`make_cutout.py`) and a video loop (`make_walk.py`): the old kind's files (`photos\<pose>.png`, or the frames in `photos\<pose>\`) are removed, so nothing stale is left behind. A redo keeps the states the pose already has, so give no `--states` or `--add-to-states` when redoing. `--states` REPLACES whatever photo or photos a behaviour had, so never use it to redo a photo that is one of several in a list; it would wipe the others.
