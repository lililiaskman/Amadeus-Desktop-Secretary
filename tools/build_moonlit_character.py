"""Export the Moonlit pose artwork as an Amadeus SpriteForge character pack.

Usage: python tools/build_moonlit_character.py --encoder C:/tools/basisu.exe --output <new-directory>
The authoring environment needs Pillow, NumPy, OpenCV and the Basis Universal encoder.
"""

from __future__ import annotations

import argparse
from concurrent.futures import ThreadPoolExecutor
import json
from math import pi
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory

import cv2
import numpy as np
from PIL import Image


THEME = Path(__file__).resolve().parents[1] / "assets" / "themes" / "moonlit"
WIDTH, HEIGHT = 768, 640
FRAME_INTERVAL_MS = 17
ROWS, COLS = np.mgrid[:HEIGHT, :WIDTH].astype(np.float32)

# Each motion specifies the duration, timing and displacement of the head.
# Gesture poses add a localized hand track from the source art's anchor.
MOTIONS = {
    "idle": ("neutral", 36, 92, 1, 2, 0),
    "wave": ("wave", 24, 80, 4, 2, 27),
    "stretch": ("stretch", 26, 88, 2, 6, 0),
    "hair_tuck": ("hair", 20, 90, 4, 3, 8),
    "nod": ("neutral", 20, 82, 0, 15, 0),
    "look_around": ("neutral", 28, 80, 19, 5, 0),
    "think_pose": ("thinking", 24, 88, 6, 4, 6),
    "smile": ("smile", 25, 76, 3, 8, 8),
    "shy": ("shy", 24, 88, 7, 7, 5),
    "surprise": ("surprise", 22, 76, 0, 12, 9),
    "angry": ("angry", 24, 84, 12, 2, 0),
    "sad": ("sad", 24, 95, 1, 9, 0),
    "explain_pose": ("explain", 28, 78, 5, 4, 16),
    "heart": ("heart", 23, 85, 2, 4, 10),
    "victory": ("victory", 23, 80, 6, 4, 13),
    "moon_gaze": ("moon_gaze", 26, 92, 6, 5, 0),
    "speaking_short": ("neutral", 16, 75, 2, 3, 0),
    "speaking_med": ("explain", 22, 75, 4, 4, 14),
}

AMBIENT = {
    "idle": 50,
    "wave": 7,
    "stretch": 6,
    "hair_tuck": 8,
    "nod": 7,
    "look_around": 8,
    "heart": 3,
    "victory": 3,
    "moon_gaze": 8,
}
EMOTION_ENTRIES = {
    "smile": ("trans_smile", "smile_speaking"),
    "shy": ("shy_trans", "shy_speaking1"),
    "surprise": ("surprise_trans", "surprise_speaking"),
    "angry": ("angry_trans", "angry_speaking"),
    "sad": ("sad_trans", "sad_speaking"),
}


def envelope(x: float, y: float, rx: float, ry: float) -> np.ndarray:
    distance = ((COLS - x) / rx) ** 2 + ((ROWS - y) / ry) ** 2
    return np.maximum(0, 1 - distance) ** 2


def prepare_pose(name: str, spec: dict) -> tuple[np.ndarray, dict]:
    path = THEME / "portrait.png" if name == "neutral" else THEME / "poses" / f"{name}.png"
    with Image.open(path) as source:
        pixels = np.array(source.convert("RGBA"), dtype=np.float32)
        source_width, source_height = source.size

    pixels[:, :, :3] *= pixels[:, :, 3:] / 255
    factor = WIDTH / (source_width + 56) * spec.get("scale", 1)
    eye_x, eye_y = spec["eyes"]
    offset_x = WIDTH / 2 - source_width * eye_x * factor
    offset_y = spec.get("eye_height", 141) - source_height * eye_y * factor
    alignment = np.array([[factor, 0, offset_x], [0, factor, offset_y]])
    canvas = cv2.warpAffine(pixels, alignment, (WIDTH, HEIGHT), flags=cv2.INTER_CUBIC)
    anchors = {
        part: (offset_x + spec[part][0] * source_width * factor,
               offset_y + spec[part][1] * source_height * factor)
        for part in ("eyes", "mouth", "hand") if part in spec
    }
    return canvas, anchors


def animate(
    canvas: np.ndarray, anchors: dict, name: str, frame: int, total: int,
    head_x: int, head_y: int, hand: int, talking: bool,
) -> np.ndarray:
    phase = 2 * pi * frame / total
    upper_body = np.maximum(0, 1 - (ROWS / HEIGHT) ** 2)
    eye_x, eye_y = anchors["eyes"]
    head = envelope(eye_x, eye_y + 35, 245, 335)
    hair = ((COLS - WIDTH / 2) / (WIDTH / 2)) ** 2
    shift_x = upper_body * (1.6 * np.sin(phase) + 5.6 * np.sin(phase - ROWS * 0.012) * hair)
    shift_y = 2.3 * np.sin(phase) * upper_body
    head_beat = np.sin(phase) if name in {"look_around", "angry", "moon_gaze"} else 0.5 - 0.5 * np.cos(phase)
    shift_x += head_x * head * head_beat
    shift_y += head_y * head * (np.sin(phase * 2) if name == "smile" else head_beat)

    if hand and "hand" in anchors:
        hand_x, hand_y = anchors["hand"]
        hand_mask = envelope(hand_x, hand_y + 22, 136, 154)
        beat = np.sin(phase * (2 if name == "wave" else 1))
        shift_x += hand * hand_mask * beat
        shift_y += abs(hand) * hand_mask * beat * (0.32 if name == "wave" else 0.54)
    if name == "stretch":
        lift = np.maximum(0, (eye_y - ROWS) / 180)
        shift_y += 16 * lift * (0.5 - 0.5 * np.cos(phase))

    if name in {"idle", "nod", "look_around", "speaking_short"}:
        blink = max(0, 1 - abs(frame / total - 0.73) * 15) * 3.8
        for side in (-1, 1):
            shift_y += (ROWS - eye_y) * blink * envelope(eye_x + side * 31, eye_y, 24, 16)

    mouth = 0.0
    if talking:
        mouth_x, mouth_y = anchors["mouth"]
        mouth = abs(np.sin(phase * 2)) ** 1.5
        shift_y -= (ROWS - mouth_y) * mouth * 0.68 * envelope(mouth_x, mouth_y, 19, 14)

    sample_x = (COLS + shift_x).astype(np.float32)
    sample_y = (ROWS + shift_y).astype(np.float32)
    pixels = cv2.remap(canvas, sample_x, sample_y, cv2.INTER_CUBIC)
    if mouth > 0.26:
        x = round(mouth_x - shift_x[round(mouth_y), round(mouth_x)])
        y = round(mouth_y - shift_y[round(mouth_y), round(mouth_x)] + 1)
        opening = np.zeros((HEIGHT, WIDTH), dtype=np.uint8)
        cv2.ellipse(opening, (x, y), (max(3, round(6 * mouth)), max(1, round(3 * mouth))),
                    0, 0, 360, 211, -1, cv2.LINE_AA)
        alpha = opening[:, :, None].astype(np.float32) / 255
        pixels[:, :, :3] = pixels[:, :, :3] * (1 - alpha) + np.array([89, 38, 52]) * alpha
    return pixels


def frame_png(path: Path, pixels: np.ndarray) -> None:
    opaque = pixels[:, :, 3] > 1
    pixels[:, :, :3][opaque] *= 255 / pixels[:, :, 3:][opaque]
    pixels[~opaque] = 0
    Image.fromarray(np.rint(pixels).clip(0, 255).astype(np.uint8)).save(path, compress_level=2)


def write_clip(stage: Path, poses: dict, label: str, spec: tuple, *, talking: bool = False) -> dict:
    pose, count, interval, head_x, head_y, hand = spec
    count = round(count * interval / FRAME_INTERVAL_MS)
    canvas, anchors = poses[pose]
    neutral, _ = poses["neutral"]
    frames = []
    one_shot = not talking and label != "idle"
    for index in range(count):
        pixels = animate(canvas, anchors, pose if pose == "stretch" else label,
                         index, count, head_x, head_y, hand, talking)
        if one_shot:
            transition_frames = round(260 / FRAME_INTERVAL_MS)
            edge = min(1, index / transition_frames, (count - 1 - index) / transition_frames)
            opacity = edge * edge * (3 - 2 * edge)
            pixels = neutral * (1 - opacity) + pixels * opacity
        name = f"{label}-{index:03d}"
        frame_png(stage / f"{name}.png", pixels)
        frames.append(f"textures/{name}.ktx2")
    return {"phase": "loop", "frameIntervalMs": FRAME_INTERVAL_MS, "loopMode": "loop", "frames": frames}


def save_json(output: Path, name: str, data: dict) -> None:
    (output / name).write_text(json.dumps(data, indent=2) + "\n", encoding="utf-8")


def build(encoder: Path, output: Path, stage: Path) -> None:
    poses = {
        name: prepare_pose(name, spec)
        for name, spec in json.loads((THEME / "poses.json").read_text(encoding="utf-8")).items()
    }
    clips = {
        label: write_clip(stage, poses, label, spec, talking=label.startswith("speaking_"))
        for label, spec in MOTIONS.items()
    }
    edges = [("idle", label, AMBIENT.get(label, 0)) for label in clips]
    edges += [(label, "idle", 1) for label in clips if label != "idle" and not label.startswith("speaking_")]
    edges += [("speaking_short", "speaking_short", 3), ("speaking_short", "speaking_med", 1),
              ("speaking_med", "speaking_med", 2), ("speaking_med", "speaking_short", 1)]

    for label, (entry, loop) in EMOTION_ENTRIES.items():
        pose, _, interval, head_x, head_y, hand = MOTIONS[label]
        # Use the emotion's own artwork during both the speech entry and loop.
        clips[loop] = write_clip(stage, poses, loop, (pose, 14, interval, head_x, head_y, hand), talking=True)
        clips[entry] = {**clips[label], "frames": clips[label]["frames"][:round(500 / FRAME_INTERVAL_MS)]}
        edges.extend([("idle", entry, 0), (entry, loop, 1), (loop, loop, 1),
                      (label, entry, 0)])

    clips["thinking_trans"] = {**clips["think_pose"], "frames": clips["think_pose"]["frames"][:round(1510 / FRAME_INTERVAL_MS)]}
    clips["thinking_speaking1"] = write_clip(
        stage, poses, "thinking_speaking1", ("thinking", 16, 82, 4, 3, 4), talking=True)
    clips["speaking_trans"] = {**clips["explain_pose"], "frames": clips["explain_pose"]["frames"][:round(590 / FRAME_INTERVAL_MS)]}
    clips["speaking_loop1"] = clips["speaking_med"]
    edges.extend([("idle", "thinking_trans", 0), ("thinking_trans", "thinking_speaking1", 1),
                  ("thinking_speaking1", "thinking_speaking1", 1), ("idle", "speaking_trans", 0),
                  ("speaking_trans", "speaking_loop1", 1), ("speaking_loop1", "speaking_loop1", 1)])

    textures = output / "textures"
    textures.mkdir(parents=True)
    sources = sorted(stage.glob("*.png"))

    def encode(batch: list[Path]) -> None:
        command = [str(encoder), "-ktx2", "-uastc", "-uastc_level", "1", "-ktx2_zstandard_level", "9",
                   "-parallel", "-max_threads", "3", "-output_path", str(textures)]
        for source in batch:
            command.extend(["-file", str(source)])
        result = subprocess.run(command, capture_output=True, text=True, check=False)
        if result.returncode:
            raise RuntimeError(f"Basis Universal encoding failed: {result.stdout[-2000:]} {result.stderr}")

    with ThreadPoolExecutor(max_workers=3) as pool:
        for _ in pool.map(encode, (sources[i:i + 28] for i in range(0, len(sources), 28))):
            pass

    files = list(textures.glob("*.ktx2"))
    if len(files) != len(sources):
        raise RuntimeError("Basis Universal produced an incomplete texture set")
    save_json(output, "runtime_manifest.json", {
        "format": "amadeus.spriteforge.character-pack.v1", "id": "moonlit",
        "displayName": "Moonlit", "version": "1.3.0", "textureFormat": "ktx2",
        "graph": "graph_config.json", "mouthConfig": "spriteforge_mouth_config.json",
        "clips": clips, "mouthOverlays": {}, "clipCount": len(clips),
        "frameCount": sum(len(clip["frames"]) for clip in clips.values()),
        "textureCount": len(files), "textureBytes": sum(file.stat().st_size for file in files),
    })
    save_json(output, "graph_config.json", {
        "nodes": [{"id": name, "label": name, **({"isRoot": True} if name == "idle" else {})}
                  for name in clips],
        "edges": [{"id": f"{source}_to_{target}", "from": source, "to": target, "prob": weight}
                  for source, target, weight in edges],
    })
    save_json(output, "spriteforge_mouth_config.json",
              {"canvas_size": [WIDTH, HEIGHT], "expressions": {}, "profiles": {}})
    print(f"Exported {len(clips)} clips and {len(files)} textures to {output}")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--encoder", required=True, type=Path, help="Path to the Basis Universal encoder")
    parser.add_argument("--output", required=True, type=Path, help="New directory for the runtime pack")
    args = parser.parse_args()
    if args.output.exists():
        parser.error("the output directory already exists")
    with TemporaryDirectory(prefix="amadeus-moonlit-") as directory:
        build(args.encoder.resolve(strict=True), args.output.resolve(), Path(directory))


if __name__ == "__main__":
    main()
