"""Style-Bert-VITS2 local HTTP synthesis."""
from __future__ import annotations

from pathlib import PurePosixPath
from urllib.parse import urlsplit

import httpx

from tts.backend import BaseTTSBackend, TTSAudioChunk, TTSSynthesisRequest, TTSBackendError
from tts.backends.openai_compatible import _decode_wav
from tts.role_voice_assets import default_role_voice, role_voices
from tts.voice_personality import MOODS, choose_mood, normalize_profile, voice_delivery


class StyleBertVITS2Backend(BaseTTSBackend):
    backend_id = "style_bert_vits2"
    deployment = "remote"
    supports_voice_personality = True
    voice_model = "Style-Bert-VITS2"
    voice_language = "chinese"

    def __init__(self) -> None:
        from config import settings

        self._url = settings.STYLE_BERT_VITS2_URL.strip().rstrip("/")
        self._models: dict[str, tuple[str, frozenset[str]]] = {}
        self._client = httpx.Client(
            timeout=httpx.Timeout(max(5.0, settings.TTS_API_TIMEOUT_SECONDS), connect=3.0),
            trust_env=False,
        )

    @property
    def voices(self) -> dict[str, tuple[str, str]]:
        return role_voices()

    def default_voice(self, character_id: str) -> str:
        return default_role_voice(character_id)

    def load(self) -> None:
        if self._models:
            return
        parsed = urlsplit(self._url)
        if parsed.scheme != "http" or parsed.hostname not in {"127.0.0.1", "localhost", "::1"}:
            raise TTSBackendError("请填写本机 Style-Bert-VITS2 的 HTTP 服务地址。")
        try:
            response = self._client.get(f"{self._url}/models/info", timeout=3)
            response.raise_for_status()
            models = response.json()
        except (httpx.HTTPError, ValueError) as exc:
            raise TTSBackendError("无法读取本机 Style-Bert-VITS2 的模型列表。") from exc
        discovered = {
            PurePosixPath(str(model["config_path"]).replace("\\", "/")).parent.name:
                (next(iter(model["spk2id"])), frozenset(model["style2id"]))
            for model in models.values()
            if len(model["spk2id"]) == 1
        }
        missing = [label for scene, label in self.voices.values()
                   if scene not in discovered or "Neutral" not in discovered[scene][1]]
        if missing:
            raise TTSBackendError(f"缺少带 Neutral 风格的单说话人角色模型：{'、'.join(missing)}")
        self._models = discovered

    def synthesize(self, request: TTSSynthesisRequest) -> TTSAudioChunk:
        from llm.character_prompts import active_character_id

        self.load()
        voice = request.voice or self.default_voice(active_character_id())
        if voice not in self.voices:
            raise TTSBackendError("请选择已安装的角色音色。")
        scene, _ = self.voices[voice]
        profile = request.options.get("voice_profile") or normalize_profile({}, voice)
        emotion = request.options.get("speech_emotion", "")
        mood = choose_mood(emotion, profile)
        speed, pause = voice_delivery(profile, emotion)
        speaker, supported_styles = self._models[scene]
        styles = {style.casefold(): style for style in supported_styles}
        style = styles.get(mood, styles.get(MOODS[mood][0], "Neutral"))
        try:
            response = self._client.post(f"{self._url}/voice", params={
                "text": request.text, "model_name": scene, "speaker_name": speaker, "language": "ZH",
                "style": style, "style_weight": profile["intensity"] / 100,
                "length": 1 / speed, "split_interval": pause,
            })
            response.raise_for_status()
        except httpx.HTTPError as exc:
            raise TTSBackendError("Style-Bert-VITS2 合成失败，请检查该角色的中文模型。") from exc
        rate, audio = _decode_wav(response.content)
        return TTSAudioChunk(rate, audio, request.text)

    def close(self) -> None:
        self._client.close()


def probe() -> tuple[str, str]:
    backend = StyleBertVITS2Backend()
    try:
        backend.load()
    except (TTSBackendError, KeyError, TypeError, AttributeError) as exc:
        return "not_installed", str(exc)
    finally:
        backend.close()
    return "installed", "Style-Bert-VITS2 已加载六个角色模型。"
