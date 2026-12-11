"""Turn a short video of a cat into an animated photo pose (for example a walk cycle).

Cuts the cat out of every frame locally (nothing is uploaded), lines the frames
up on the feet and body so the loop doesn't jitter, saves them to
<cat-dir>/photos/<pose>/NN.png and registers them in <cat-dir>/cat.json.

    python make_walk.py IMG_1234.MOV walk --cat-dir "<userData>/cats/testy" --start 12.4 --end 13.5 --fps 12 --height 96 --facing 1 --states walk

<cat-dir> is the cat's own folder; its name is the cat's id. If it has no
cat.json yet, one is created (then --name is required).

Pick a stretch where the cat walks side-on, whole body in frame, ideally one or
two full strides so the loop closes. --fps sets both how often frames are taken
and how fast they play back. --facing is the way the cat moves in the clip
(1 = right). --states replaces whatever photo a behaviour had;
--add-to-states adds this animation to the behaviour's list instead (the app
picks one each time). Neither is needed when redoing a pose that is already
wired. Needs ffmpeg on PATH (or pass --ffmpeg).
"""
import argparse
import re
import subprocess
import sys
import tempfile
from pathlib import Path

from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parent))
from make_cutout import FPS_RANGE, check_cat_dir, check_height, check_states, register_pose, remove_background  # noqa: E402


# Mirrors FORBIDDEN_NAMES in src/renderer/logic/catdef.mjs.
RESERVED_POSE_NAMES = {"__proto__", "constructor", "prototype"}


def extract_frames(video: Path, start: float, end: float, fps: float, ffmpeg: str, out: Path) -> list:
    subprocess.run([ffmpeg, "-v", "error", "-ss", f"{start:.3f}", "-to", f"{end:.3f}", "-i", str(video),
                    "-vf", f"fps={fps}", str(out / "f_%03d.png")], check=True)
    frames = sorted(out.glob("f_*.png"))
    if len(frames) < 2:
        raise SystemExit("That stretch of video gave fewer than 2 frames; widen --start/--end.")
    return frames


def main_cat_only(cut: Image.Image) -> Image.Image:
    """Keep the biggest connected blob (the cat being filmed); drop a second cat or stray bits."""
    import numpy as np
    from scipy import ndimage
    alpha = np.array(cut.getchannel("A"))
    labels, n = ndimage.label(alpha > 24)
    if n <= 1:
        return cut
    sizes = ndimage.sum(np.ones_like(alpha), labels, index=range(1, n + 1))
    keep = labels == (int(np.argmax(sizes)) + 1)
    keep = ndimage.binary_dilation(keep, iterations=2)   # keep the soft fur edge
    cut.putalpha(Image.fromarray(np.where(keep, alpha, 0).astype(np.uint8)))
    return cut


def anchors(cut: Image.Image):
    """Bounding box, horizontal centre of mass and bottom of the cat in one frame."""
    alpha = cut.getchannel("A")
    box = alpha.point(lambda a: 255 if a > 24 else 0).getbbox()
    if not box:
        return None
    w, h = alpha.size
    cols = [0] * w
    data = alpha.load()
    for y in range(box[1], box[3], 2):
        for x in range(box[0], box[2], 2):
            cols[x] += data[x, y]
    total = sum(cols) or 1
    cx = sum(x * v for x, v in enumerate(cols)) / total
    return box, cx


def align(cuts: list, max_side: int) -> list:
    """Put every frame on one canvas: centres of mass on one vertical line, feet on one floor line."""
    parts = []
    for cut in cuts:
        a = anchors(cut)
        if not a:
            raise SystemExit("A frame had no cat in it; choose a different stretch.")
        (x0, y0, x1, y1), cx = a
        parts.append((cut.crop((x0, y0, x1, y1)), cx - x0, y1 - y0))
    left = max(p[1] for p in parts)
    right = max(p[0].width - p[1] for p in parts)
    height = max(p[2] for p in parts)
    width = int(left + right) + 1
    scale = min(1.0, max_side / max(width, height))
    out = []
    for img, cxo, h in parts:
        canvas = Image.new("RGBA", (width, height), (0, 0, 0, 0))
        canvas.paste(img, (int(round(left - cxo)), height - h), img)
        if scale < 1:
            canvas = canvas.resize((max(1, int(width * scale)), max(1, int(height * scale))), Image.LANCZOS)
        out.append(canvas)
    return out


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("video", type=Path)
    ap.add_argument("pose", help="a short name for this animation, e.g. walk")
    ap.add_argument("--cat-dir", type=Path, required=True, help="the cat's folder; its name is the cat's id")
    ap.add_argument("--name", help="the cat's name; required when cat.json does not exist yet")
    ap.add_argument("--start", type=float, required=True, help="seconds into the video")
    ap.add_argument("--end", type=float, required=True, help="seconds into the video")
    ap.add_argument("--fps", type=float, default=12, help="frames taken per second, and playback speed")
    ap.add_argument("--height", type=int, default=96, help="height on screen in px at size M")
    ap.add_argument("--facing", type=int, choices=[-1, 0, 1], default=1)
    ap.add_argument("--states", default="", help="comma-separated behaviours that should use this animation (replaces their photo)")
    ap.add_argument("--add-to-states", default="", help="comma-separated behaviours that get this animation as one more choice (the app picks one each time)")
    ap.add_argument("--clean", action="store_true", help="remove thin strands caught with the cat")
    ap.add_argument("--brighten", type=float, default=1.0, help="brightness factor for a dark clip")
    ap.add_argument("--pingpong", action="store_true", help="play forward then backward: seamless for back-and-forth motion")
    ap.add_argument("--max-side", type=int, default=360, help="largest frame side in px (frames are small on screen)")
    ap.add_argument("--ffmpeg", default="ffmpeg")
    args = ap.parse_args()

    if not re.fullmatch(r"[a-z0-9_-]{1,32}", args.pose):
        raise SystemExit("Pose names use only a-z, 0-9, - and _, at most 32 characters (they become folder names).")
    if args.pose in RESERVED_POSE_NAMES:
        raise SystemExit(f"Pose name '{args.pose}' is reserved: choose another name.")
    if args.end <= args.start:
        raise SystemExit("--end must be after --start.")
    if not FPS_RANGE[0] <= args.fps <= FPS_RANGE[1]:
        raise SystemExit(f"--fps {args.fps} is out of range: use {FPS_RANGE[0]} to {FPS_RANGE[1]} frames per second.")
    check_height(args.height)
    states = check_states(args.states)
    add_states = check_states(args.add_to_states)
    cat_dir = check_cat_dir(args.cat_dir)
    if not (cat_dir / "cat.json").exists() and not args.name:
        raise SystemExit(f"{cat_dir / 'cat.json'} does not exist yet: pass --name \"<the cat's name>\" to create it.")

    with tempfile.TemporaryDirectory() as tmp:
        frames = extract_frames(args.video, args.start, args.end, args.fps, args.ffmpeg, Path(tmp))
        cuts = []
        for i, f in enumerate(frames, 1):
            img = Image.open(f).convert("RGB")
            img.thumbnail((1024, 1024))
            cuts.append(main_cat_only(remove_background(img, args.clean, args.brighten)))
            print(f"  cut out frame {i}/{len(frames)}", flush=True)
    aligned = align(cuts, args.max_side)

    folder = cat_dir / "photos" / args.pose
    folder.mkdir(parents=True, exist_ok=True)
    for old in folder.glob("*.png"):
        old.unlink()
    names = []
    for i, img in enumerate(aligned):
        img.save(folder / f"{i:02d}.png")
        names.append(f"photos/{args.pose}/{i:02d}.png")

    sequence = names + names[-2:0:-1] if args.pingpong and len(names) > 2 else names
    pose = {"file": names[0], "h": args.height, "facing": args.facing, "fps": int(args.fps) if args.fps == int(args.fps) else args.fps, "frames": sequence}
    file = register_pose(cat_dir, args.name, args.pose, pose, states, add_states)
    print(f"Saved {len(names)} frames to {folder} and updated {file}.")


if __name__ == "__main__":
    main()
