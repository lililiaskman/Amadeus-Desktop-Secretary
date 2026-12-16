"""Bounded, per-role delivery settings for expressive synthesis."""
from __future__ import annotations

import json
from pathlib import Path

from config.durable_io import write_text
from core.character_profiles import user_character_directory

MOODS = {
    "normal": ("日常", "自然闲聊，吐字轻松，少用播音腔", 0, 0, 75),
    "gentle": ("温柔", "声音柔和，句尾轻轻落下，留出回应空间", -1, -2, 105),
    "happy": ("开心", "轻快、有笑意，重音轻盈，语调有自然起伏", 2, 6, 55),
    "shy": ("害羞", "柔声而略显拘谨，开头轻顿，后半句自然接上", -2, 1, 135),
    "curious": ("疑惑", "语气探索，问题的词稍抬高，句尾保留疑问感", 0, 5, 95),
    "serious": ("认真", "清晰沉稳，重点落在动词和关键数字，逻辑段之间停顿", 0, -4, 115),
    "angry": ("生气", "有克制的张力，咬字坚定，保持正常音量", 1, -5, 80),
    "comfort": ("安慰", "放缓，保持温暖与稳定，停顿自然，避免夸张", -2, -3, 155),
}
EMO_TO_MOOD = {"normal": "normal", "smile": "happy", "happy": "happy", "shy": "shy",
    "blush": "shy", "thinking": "curious", "surprised": "curious", "serious_speaking": "serious",
    "angry": "angry", "sad": "comfort", "disappointed": "comfort", "gentle": "gentle",
    "comfort": "comfort", "curious": "curious", "serious": "serious"}

ROLE_STYLE = {
    "moonlit-secretary": "温柔细心，亲近时带一点安静的俏皮",
    "kurisu": "冷静清晰，略带机智的吐槽，关心时收敛",
    "rose-secretary": "从容优雅，语速平稳，重音克制",
    "astral-secretary": "清亮俏皮、活泼可爱，惊喜时语调跳跃，认真时仍然吐字清楚",
    "tide-secretary": "安定柔和，措辞清楚，留有思考空间",
    "amber-secretary": "干练热情，行动建议清晰有节奏",
}
DEFAULTS = {"warmth": 80, "liveliness": 65, "intensity": 60, "speed": 100,
    "mood": "normal", "style": "", "voice": ""}
PREVIEW_TEXT = "你回来啦，今天也辛苦了呀。要不要先歇一会儿？"


def normalize_profile(value: dict, character_id: str) -> dict:
    if not isinstance(value, dict) or value.keys() - DEFAULTS.keys():
        raise ValueError("语音人格参数无效。")
    result = DEFAULTS | {"style": ROLE_STYLE.get(character_id, "")} | value
    for field in ("warmth", "liveliness", "intensity", "speed"):
        lower, upper = (70, 135) if field == "speed" else (0, 100)
        number = result[field]
        if type(number) is not int or not lower <= number <= upper:
            raise ValueError("语音人格参数超出范围。")
    if not isinstance(result["mood"], str) or result["mood"] not in MOODS:
        raise ValueError("未知的默认语气。")
    for field, length in (("style", 240), ("voice", 80)):
        text = result[field]
        if not isinstance(text, str) or len(text) > length or any(ord(ch) < 32 for ch in text):
            raise ValueError("语音风格或音色名称不合法。")
        result[field] = text.strip()
    return result


def character_voice(character_id: str, *, root: Path | None = None, value: dict | None = None) -> dict:
    from llm.character_prompts import validate_character_id

    path = (root or user_character_directory()) / f"{validate_character_id(character_id)}.voice.json"
    if value is not None:
        result = normalize_profile(value, character_id)
        path.parent.mkdir(parents=True, exist_ok=True)
        write_text(path, json.dumps(result, ensure_ascii=False, indent=2) + "\n")
        return result
    try:
        return normalize_profile(json.loads(path.read_text(encoding="utf-8")), character_id)
    except FileNotFoundError:
        return normalize_profile({}, character_id)


def choose_mood(emotion: str, profile: dict) -> str:
    return profile["mood"] if emotion in {"", "normal"} else EMO_TO_MOOD.get(emotion, profile["mood"])


def voice_delivery(profile: dict, emotion: str) -> tuple[float, float]:
    _, _, pace, _, pause = MOODS[choose_mood(emotion, profile)]
    intensity = profile["intensity"] / 100
    speed = profile["speed"] / 100 + .04 * pace * intensity
    speed += (profile["liveliness"] - 65) * .0008 - (profile["warmth"] - 80) * .0005
    return max(.72, min(1.35, speed)), (.13 + (pause - 75) / 1000 * intensity)


def resolve_voice_profile(profile: dict, character_id: str, backend) -> dict:
    select_default = getattr(backend, "default_voice", None)
    choices = getattr(backend, "voices", {})
    if select_default is None or profile["voice"] in choices:
        return profile
    # A stored voice name belongs to the synthesizer that supplied it.
    return profile | {"voice": select_default(character_id)}


def chat_delivery_direction(character_id: str) -> str:
    profile = character_voice(character_id)
    return (
        "\n【角色声音偏好】\n"
        f"声音基调：{profile['style'] or '按角色原本的语气表达'}。"
        f"温柔程度 {profile['warmth']}%，活泼程度 {profile['liveliness']}%，"
        f"情绪表现强度 {profile['intensity']}%，默认语气为{MOODS[profile['mood']][0]}。"
        "根据对话场景选择与这些偏好相符的用词、自然停顿和语气标签。"
        "场景有明确情绪时仍可切换语气。"
        "这些设置只用于说话表现。\n"
    )


def style_direction(profile: dict, mood: str) -> str:
    return (
        f"角色声音基调：{profile['style']}。保持同一个说话人的音色。"
        f"此段用{MOODS[mood][0]}语气，{MOODS[mood][1]}。"
        f"温柔感 {profile['warmth']}%，活泼感 {profile['liveliness']}%，"
        f"情绪强度 {profile['intensity']}%，整体语速约为自然语速的 {profile['speed']}%。"
        "按语义和标点停顿，保留简体中文的自然重音，数字和夹杂的英文按语境读。"
    )
