import io
import wave
from pathlib import Path

import httpx
import pytest

from tts.backend import TTSSynthesisRequest
from tts.backends.gpt_sovits import GPTSoVITSBackend
from tts.backends.mimo import MiMoTTSBackend
from tts.backends.style_bert_vits import StyleBertVITS2Backend
from tts.semantic_stability import SemanticGenerationError
from tts.voice_personality import MOODS, PREVIEW_TEXT, character_voice, normalize_profile, resolve_voice_profile


def test_role_sliders_persist_independently(tmp_path):
    role = "moonlit-secretary"
    defaults = character_voice(role, root=tmp_path)
    assert [defaults[key] for key in ("warmth", "liveliness", "intensity")] == [80, 65, 60]
    custom = defaults | {"warmth": 96, "speed": 87, "mood": "comfort"}
    character_voice(role, root=tmp_path, value=custom)
    assert character_voice(role, root=tmp_path) == custom
    assert character_voice("kurisu", root=tmp_path)["warmth"] == 80
    with pytest.raises(ValueError):
        character_voice(role, root=tmp_path, value={"warmth": 101})
    assert character_voice(role, root=tmp_path) == custom


def test_role_voice_preferences_are_in_the_next_chinese_reply_prompt(tmp_path, monkeypatch):
    from config import settings
    from llm import character_prompts, prompts

    role = character_prompts.load_fresh("kurisu", directory=tmp_path)
    monkeypatch.setattr(settings, "CHARACTER_DIR", str(tmp_path))
    monkeypatch.setattr(character_prompts, "_ACTIVE_CHARACTER", role)
    monkeypatch.setattr("server.assistant_language.current_assistant_language", lambda: "chinese")
    control = prompts.get_structured_control_prompt()
    before = prompts.get_system_prompt("base")
    character_voice(role.character_id, root=tmp_path, value={
        "style": "遇到好消息时轻快地笑一下", "warmth": 92, "liveliness": 85, "intensity": 50, "mood": "gentle",
    })
    after = prompts.get_system_prompt("base")
    assert "遇到好消息时轻快地笑一下" not in before
    assert "遇到好消息时轻快地笑一下" in after
    assert "活泼程度 85%" in after and "默认语气为温柔" in after
    assert "[EMO <语气>]" in after
    assert prompts.get_structured_control_prompt() == control


def test_mimo_controls_expression_without_changing_spoken_text_or_voice():
    backend = MiMoTTSBackend(base_url="https://example.invalid/v1", model="mimo-v2.5-tts", voice="冰糖")
    profile = normalize_profile({"voice": "茉莉"}, "moonlit-secretary")
    requests = [
        backend._payload(TTSSynthesisRequest(
            PREVIEW_TEXT, language="zh", voice=profile["voice"],
            options={"voice_profile": profile, "speech_emotion": mood},
        ), stream=True)
        for mood in MOODS
    ]
    assert len({request["messages"][0]["content"] for request in requests}) == 8
    assert all(request["messages"][1] == {"role": "assistant", "content": PREVIEW_TEXT} for request in requests)
    assert all(request["audio"] == {"format": "pcm16", "voice": "茉莉"} for request in requests)


def test_reference_timbre_is_independent_of_mood_and_can_be_overridden(monkeypatch):
    from config import settings

    monkeypatch.setattr(settings, "TTS_VOICE_PROFILE", "mandarin_roles_v2")
    engine = GPTSoVITSBackend()
    for role in engine.voices:
        for mood in MOODS:
            profile = normalize_profile({"mood": mood}, role)
            resolved = resolve_voice_profile(profile, role, engine)
            assert resolved["voice"] == role
            assert profile["voice"] == ""
    moonlit = normalize_profile({"voice": "tide-secretary"}, "moonlit-secretary")
    assert resolve_voice_profile(moonlit, "moonlit-secretary", engine) == moonlit
    windows = normalize_profile({"voice": "Microsoft Huihui Desktop"}, "moonlit-secretary")
    assert resolve_voice_profile(windows, "moonlit-secretary", engine)["voice"] == "moonlit-secretary"


def test_gpt_sovits_pins_mandarin_voice_to_role_without_speaking_controls(monkeypatch):
    from config import settings
    from tts import role_voice_assets
    from tts.role_voice_assets import REFERENCE_TEXT

    monkeypatch.setattr(settings, "TTS_VOICE_PROFILE", "mandarin_roles_v2")
    monkeypatch.setattr(role_voice_assets, "delivery_reference", lambda emotion: Path(f"{emotion}.wav"))
    backend = GPTSoVITSBackend()
    references = set()
    for role in backend.voices:
        requests = [
            backend._role_request(TTSSynthesisRequest(PREVIEW_TEXT, voice=role, options={
                "voice_profile": normalize_profile({}, role), "speech_emotion": mood,
            }))
            for mood in ("happy", "comfort")
        ]
        happy, comfort = requests
        assert happy.reference_audio == comfort.reference_audio
        assert happy.options["semantic_reference"] != comfort.options["semantic_reference"]
        references.add(happy.reference_audio)
        assert happy.speed > comfort.speed
        for request in requests:
            assert request.text == PREVIEW_TEXT
            assert request.reference_text == REFERENCE_TEXT
            assert request.options["text_language"] == "中英混合"
            assert "speech_emotion" not in request.options and "voice_profile" not in request.options
    assert len(references) == 6


def test_mandarin_recovery_buffers_and_preserves_the_entire_sentence(monkeypatch):
    import numpy as np
    from config import settings
    from tts.backend import TTSAudioChunk
    from tts import role_voice_assets

    monkeypatch.setattr(settings, "TTS_VOICE_PROFILE", "mandarin_roles_v2")
    monkeypatch.setattr(role_voice_assets, "delivery_reference", lambda mood: Path(f"{mood}.wav"))
    backend = GPTSoVITSBackend()
    calls = []

    def generate(request):
        calls.append(request)
        if len(calls) == 1:
            raise SemanticGenerationError("collapsed")
        return TTSAudioChunk(32000, np.ones(12, dtype=np.float32), request.text)

    monkeypatch.setattr(backend, "_synthesize_buffered", generate)
    chunks = list(backend.synthesize_stream(TTSSynthesisRequest(
        PREVIEW_TEXT, voice="astral-secretary", options={"speech_emotion": "happy"},
    )))
    assert len(chunks) == 1 and chunks[0].text == PREVIEW_TEXT
    assert len(calls) == 2 and calls[0].reference_audio == calls[1].reference_audio
    assert all(call.text == PREVIEW_TEXT for call in calls)
    assert "semantic_reference" in calls[0].options and "semantic_reference" not in calls[1].options


def test_style_bert_uses_model_speaker_and_available_style_without_rewriting_text():
    backend = StyleBertVITS2Backend()
    wav = io.BytesIO()
    with wave.open(wav, "wb") as writer:
        writer.setparams((1, 2, 24000, 0, "NONE", "not compressed"))
        writer.writeframes(b"\x01\x00" * 1200)
    models = {
        str(index): {"config_path": f"model_assets/{scene}/config.json",
                     "spk2id": {scene: 1}, "style2id": {"Neutral": 0, "Happy": 1}}
        for index, (scene, _) in enumerate(backend.voices.values())
    }
    calls = []

    def transport(request):
        if request.method == "GET":
            return httpx.Response(200, json=models)
        calls.append(dict(request.url.params))
        return httpx.Response(200, content=wav.getvalue())

    backend.close()
    with httpx.Client(transport=httpx.MockTransport(transport)) as backend._client:
        for mood in ("happy", "comfort"):
            audio = backend.synthesize(TTSSynthesisRequest(
                PREVIEW_TEXT, voice="moonlit-secretary", options={"speech_emotion": mood},
            ))
            assert audio.sample_rate == 24000 and audio.text == PREVIEW_TEXT
    assert [call["style"] for call in calls] == ["Happy", "Neutral"]
    assert all(call["model_name"] == call["speaker_name"] == "moonlit" for call in calls)
    assert all(call["text"] == PREVIEW_TEXT and call["language"] == "ZH" for call in calls)

def test_echo_reference_without_resampler_does_not_swallow_speaker_audio(monkeypatch):
    import io
    import numpy as np
    from tts import aec_realtime as aec
    from tts.playback import StreamPlayer

    processor = aec.RealtimeAECProcessor()
    processor.enabled = True
    def missing(audio, rate):
        raise ImportError("scipy unavailable")
    monkeypatch.setattr(aec, "_resample", missing)
    player = StreamPlayer(None)
    player.stream = io.BytesIO()
    player.is_playing = True
    audio = np.linspace(-.1, .1, 3200, dtype=np.float32)
    player._write_audio_sync(audio, sample_rate=32000, mouth_envelope=False,
        before_window=lambda frame: processor.push_reference(frame, 32000))
    assert player.stream.getvalue() == audio.tobytes()
    assert not processor.enabled
