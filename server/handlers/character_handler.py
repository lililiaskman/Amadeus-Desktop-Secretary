"""Character catalog and user-owned Chinese role prompt editing."""
from __future__ import annotations

import asyncio
import base64
import io
import wave
from typing import Any

from core.character_profiles import CharacterStore
from llm.character_prompts import (
    MAX_CHARACTER_NAME_CHARS, MAX_CHARACTER_PERSONA_CHARS, active_ui_identity,
)
from server.protocol import Method
from server.ws_handler import RequestHandler


class CharacterHandler(RequestHandler):
    methods = [Method.CHARACTER_LIST, Method.CHARACTER_ACTIVE, Method.CHARACTER_CREATE,
        Method.CHARACTER_UPDATE, Method.CHARACTER_VALIDATE, Method.CHARACTER_PROMPT,
        Method.CHARACTER_VOICE]

    def __init__(self, store: CharacterStore | None = None) -> None:
        self.store = store if store is not None else CharacterStore()
        self._voice_preview = asyncio.Lock()

    async def _voice(self, params: dict[str, Any]) -> dict[str, Any]:
        from tts.backend import TTSSynthesisRequest
        from tts.pipeline import voice_personality_available, voice_preview_backend
        from tts.voice_personality import MOODS, PREVIEW_TEXT, character_voice, normalize_profile, resolve_voice_profile

        character_id = params.get("character_id")
        record = self.store.validate(character_id)
        if not record["valid"]:
            return {"error": "无法为未安装或无效的角色设置语音。"}
        backend = voice_preview_backend()
        mode = params.get("action", "read")
        if mode == "preview":
            profile = normalize_profile(params.get("profile", {}), character_id)
            if backend is None:
                return {"error": "没有可用的试听后端。"}
            profile = resolve_voice_profile(profile, character_id, backend)
            async with self._voice_preview:
                chunk = await asyncio.to_thread(backend.synthesize, TTSSynthesisRequest(
                    text=PREVIEW_TEXT, language="zh", voice=profile["voice"],
                    options={"voice_profile": profile, "how_to_cut": "按中文句号。切"},
                ))
            wav = io.BytesIO()
            with wave.open(wav, "wb") as writer:
                writer.setparams((1, 2, chunk.sample_rate, 0, "NONE", "not compressed"))
                writer.writeframes((chunk.audio.clip(-1, 1) * 32767).astype("<i2").tobytes())
            return {"audio": base64.b64encode(wav.getvalue()).decode("ascii")}
        if mode not in {"read", "save"}:
            raise ValueError("未知的语音设置操作。")
        value = normalize_profile(params.get("profile"), character_id) if mode == "save" else None
        choices = getattr(backend, "voices", {})
        if value and choices and value["voice"] and value["voice"] not in choices:
            raise ValueError("请选择这个合成后端提供的音色。")
        profile = character_voice(character_id, root=self.store.directory, value=value)
        return {
            "profile": profile,
            "defaults": normalize_profile({}, character_id),
            "moods": {key: spec[0] for key, spec in MOODS.items()},
            "reading": voice_personality_available(),
            "preview_model": backend.voice_model if backend else "",
            "preview_backend": backend.backend_id if backend else "",
            "voice_choices": {key: label for key, (_, label) in choices.items()},
            "default_voice": getattr(backend, "default_voice", lambda _role: "")(character_id),
        }

    async def handle(self, method: str, params: dict[str, Any]) -> dict[str, Any] | None:
        if method == Method.CHARACTER_LIST:
            return {"characters": self.store.list(), "active": active_ui_identity(),
                "limits": {"name_max_chars": MAX_CHARACTER_NAME_CHARS,
                    "persona_max_chars": MAX_CHARACTER_PERSONA_CHARS}}
        if method == Method.CHARACTER_ACTIVE:
            return active_ui_identity()
        if method == Method.CHARACTER_PROMPT:
            update = {"value": params["prompt"]} if "prompt" in params else {}
            return self.store.prompt(params.get("character_id"), scope=params.get("scope", "chat"), **update)
        if method == Method.CHARACTER_VOICE:
            return await self._voice(params)
        if method == Method.CHARACTER_CREATE:
            return {"character": self.store.create(name=params.get("name"), persona=params.get("persona", ""))}
        if method == Method.CHARACTER_UPDATE:
            return {"character": self.store.update(params.get("character_id"),
                name=params.get("name"), persona=params.get("persona", ""))}
        if method == Method.CHARACTER_VALIDATE:
            return {"character": self.store.validate(params.get("character_id"))}
        return None
