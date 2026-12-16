"""Original Mandarin recordings shared by the desktop characters."""
from functools import lru_cache
import json
from pathlib import Path

THEMES = Path(__file__).resolve().parents[1] / "assets" / "themes"
MANDARIN_PROFILE = "mandarin_roles_v2"
REFERENCE_TEXT = "晚上好。你回来啦。今天也辛苦了。要不要先喝口水，再慢慢告诉我发生了什么？"


@lru_cache(maxsize=1)
def role_voices() -> dict[str, tuple[str, str]]:
    return {
        row["role"]: (row["scene"], row["name"].split(" · ")[0])
        for row in json.loads((THEMES / "secretary.json").read_text(encoding="utf-8"))
    }


def role_reference(scene: str) -> Path:
    return THEMES / scene / "voice-reference.wav"


def delivery_reference(mood: str) -> Path | None:
    style = "comfort" if mood == "gentle" else mood
    path = THEMES / "voice-delivery" / f"{style}.wav"
    return path if path.is_file() else None


def default_role_voice(character_id: str) -> str:
    return character_id if character_id in role_voices() else "moonlit-secretary"
