"""Add a photo pose to a cat's folder.

Cuts the cat out of a photo locally (nothing is uploaded), saves the PNG to
<cat-dir>/photos/<pose>.png and registers it in <cat-dir>/cat.json.

    python make_cutout.py IMG_1234.HEIC sit --cat-dir "<userData>/cats/testy" --name Testy --height 110 --facing 0 --states sit,stand

<cat-dir> is the cat's own folder; its name is the cat's id (lowercase a-z, 0-9
and dashes, at most 24 characters). If it has no cat.json yet, one is created
(then --name is required); otherwise only its "photos" part is changed.

--facing: 1 if the cat faces right in the photo, -1 if left, 0 if it faces the camera.
--states: which behaviours should use this photo (walk, stand, sit, pet, loaf,
          sleep, jump, fall, climb, held, cuddle, stretch, bat, bellyroll).
"""
import argparse
import json
import re
from pathlib import Path

from PIL import Image, ImageOps

STATES = {"walk", "stand", "sit", "pet", "loaf", "sleep", "jump", "fall", "climb", "held", "cuddle", "stretch", "bat", "bellyroll"}
RESERVED_IDS = {"molly", "ciggy"}


def check_cat_dir(path: Path) -> Path:
    """The cat folder, after checking that its name is a usable cat id."""
    path = path.resolve()
    cat_id = path.name
    if not re.fullmatch(r"[a-z0-9]+(-[a-z0-9]+)*", cat_id) or len(cat_id) > 24:
        raise SystemExit(f"'{cat_id}' is not a valid cat id: use lowercase a-z, 0-9 and dashes, at most 24 characters. "
                         "The cat folder's name is the id; use the folder you were given.")
    if cat_id in RESERVED_IDS:
        raise SystemExit(f"'{cat_id}' is a built-in cat; choose another folder.")
    return path


def check_states(text: str) -> list:
    states = [s for s in text.split(",") if s]
    unknown = set(states) - STATES
    if unknown:
        raise SystemExit(f"Unknown states: {', '.join(sorted(unknown))}. Allowed: {', '.join(sorted(STATES))}")
    return states


def register_pose(cat_dir: Path, name, pose_name: str, pose: dict, states: list) -> Path:
    """Write photos.poses[pose_name] and photos.states into cat_dir/cat.json (created if missing)."""
    file = cat_dir / "cat.json"
    if file.exists():
        try:
            data = json.loads(file.read_text(encoding="utf-8-sig"))  # utf-8-sig: a BOM (Notepad) is fine
        except ValueError as e:
            raise SystemExit(f"{file} is not valid JSON ({e}); fix or delete it first.")
        if not isinstance(data, dict):
            raise SystemExit(f"{file} must hold a JSON object.")
    else:
        if not name:
            raise SystemExit(f"{file} does not exist yet: pass --name \"<the cat's name>\" to create it.")
        data = {"schemaVersion": 1, "name": name}
    photos = data.get("photos")
    if not isinstance(photos, dict):
        photos = {}
    if not isinstance(photos.get("poses"), dict):
        photos["poses"] = {}
    if not isinstance(photos.get("states"), dict):
        photos["states"] = {}
    photos["poses"][pose_name] = pose
    for s in states:
        photos["states"][s] = pose_name
    data["photos"] = photos
    file.write_text(json.dumps(data, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    return file


def open_photo(path: Path) -> Image.Image:
    if path.suffix.lower() in {".heic", ".heif"}:
        import pillow_heif
        pillow_heif.register_heif_opener()
    return ImageOps.exif_transpose(Image.open(path)).convert("RGB")


_session = None


def remove_background(img: Image.Image, clean: bool = False, brighten: float = 1.0) -> Image.Image:
    """The cat on a transparent background, same size as the input (not cropped)."""
    global _session
    from PIL import ImageChops, ImageEnhance, ImageFilter
    from rembg import new_session, remove
    if _session is None:
        _session = new_session("birefnet-general-lite")
    cut = remove(img, session=_session, post_process_mask=True)
    if clean:
        # Drop thin strands (a blind cord, a whisker of background): open the alpha mask.
        alpha = cut.getchannel("A")
        opened = alpha.filter(ImageFilter.MinFilter(7)).filter(ImageFilter.MaxFilter(7))
        cut.putalpha(ImageChops.darker(alpha, opened))
    if brighten != 1.0:
        alpha = cut.getchannel("A")
        cut = ImageEnhance.Brightness(cut.convert("RGB")).enhance(brighten).convert("RGBA")
        cut.putalpha(alpha)
    return cut


def cut_out(img: Image.Image, clean: bool = False, brighten: float = 1.0) -> Image.Image:
    img.thumbnail((1600, 1600))
    cut = remove_background(img, clean, brighten)
    bbox = cut.getchannel("A").point(lambda a: 255 if a > 24 else 0).getbbox()
    if not bbox:
        raise SystemExit("No cat found in that photo.")
    cut = cut.crop(bbox)
    cut.thumbnail((520, 520), Image.LANCZOS)
    return cut


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("photo", type=Path)
    ap.add_argument("pose", help="a short name for this photo, e.g. sit or stretch")
    ap.add_argument("--cat-dir", type=Path, required=True, help="the cat's folder; its name is the cat's id")
    ap.add_argument("--name", help="the cat's name; required when cat.json does not exist yet")
    ap.add_argument("--height", type=int, default=100, help="height on screen in px at size M")
    ap.add_argument("--facing", type=int, choices=[-1, 0, 1], default=0)
    ap.add_argument("--states", default="", help="comma-separated behaviours that should use this photo")
    ap.add_argument("--clean", action="store_true", help="remove thin strands caught with the cat (cords, fringes)")
    ap.add_argument("--brighten", type=float, default=1.0, help="brightness factor for a dark or backlit photo, e.g. 1.6")
    args = ap.parse_args()

    if not re.fullmatch(r"[a-z0-9_-]{1,32}", args.pose):
        raise SystemExit("Pose names use only a-z, 0-9, - and _, at most 32 characters (they become file names).")
    states = check_states(args.states)
    cat_dir = check_cat_dir(args.cat_dir)
    if not (cat_dir / "cat.json").exists() and not args.name:
        raise SystemExit(f"{cat_dir / 'cat.json'} does not exist yet: pass --name \"<the cat's name>\" to create it.")

    out = cat_dir / "photos" / f"{args.pose}.png"
    out.parent.mkdir(parents=True, exist_ok=True)
    cut_out(open_photo(args.photo), clean=args.clean, brighten=args.brighten).save(out)

    pose = {"file": f"photos/{args.pose}.png", "h": args.height, "facing": args.facing}
    file = register_pose(cat_dir, args.name, args.pose, pose, states)
    print(f"Saved {out} and updated {file}.")


if __name__ == "__main__":
    main()
