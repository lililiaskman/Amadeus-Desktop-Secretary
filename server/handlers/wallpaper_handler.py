"""Handler for wallpaper mode.

Wallpaper owns its scene graph and character resource bootstrap. The chat
render iframe and wallpaper only share realtime signals such as speaking,
mouth amplitude, SpriteForge intents, and semantic wallpaper activities.
"""

from __future__ import annotations

import asyncio
import copy
import json
import logging
from typing import TYPE_CHECKING, Any
from collections.abc import Callable
from pathlib import Path

from config.settings import WAKE_AUTO_START_WITH_WALLPAPER, WAKE_ENABLED
from server.canvas_presentation import project_canvas_presentation
from server.event_bus import bus
from server.protocol import Method
from server.ws_handler import RequestHandler

if TYPE_CHECKING:
    from render.character_pack import CharacterPack

logger = logging.getLogger(__name__)


def _desktop_appearances() -> list[dict[str, Any]]:
    from config.asset_paths import MOONLIT_ROOT

    return json.loads((MOONLIT_ROOT.parent / "secretary.json").read_text(encoding="utf-8"))


def _installed_desktop_pack(role: str) -> Path | None:
    from config.asset_paths import SPRITEFORGE_RUNTIME_MANIFEST, SPRITEFORGE_RUNTIME_ROOT

    root = SPRITEFORGE_RUNTIME_ROOT.with_name(role)
    return root if (root / SPRITEFORGE_RUNTIME_MANIFEST.name).is_file() else None


class WallpaperHandler(RequestHandler):
    methods = [
        Method.WALLPAPER_START,
        Method.WALLPAPER_STOP,
        Method.WALLPAPER_ACTIVITY,
        Method.WALLPAPER_CANVAS,
        Method.WALLPAPER_APPEARANCE,
    ]

    def __init__(self) -> None:
        self._wallpaper_host = None
        self._project_root: Path | None = None
        self._render_bridge = None
        self._wallpaper_animator = None
        self._visual_store = None
        self._character_status = None
        self._character_closed = None
        self._subscribed = False
        self._wake_start_fn: Callable[[], Any] | None = None
        self._wake_stop_fn: Callable[[], Any] | None = None
        self._canvas_action_fn: Callable[[dict[str, Any]], Any] | None = None
        self._chat_send_fn: Callable[[str, str, dict | None, bool], Any] | None = None
        self._chat_control_fn: Callable[[dict], Any] | None = None
        self._ensure_chat_session_fn: Callable[[], Any] | None = None
        self._canvas_projector: Callable[[dict[str, Any]], dict[str, Any]] | None = None
        self._attention_snapshot: Callable[[], list[dict[str, Any]]] | None = None
        self._current_activity: Callable[[], str] | None = None
        self._current_presentation: Callable[[], Any] | None = None
        self._last_canvas_payload: dict[str, Any] | None = None
        self.is_chat_busy: Callable[[], bool] = lambda: False
        self._cached_packs: dict[Path, CharacterPack] = {}
        self._appearance_lock = asyncio.Lock()
        self._dialog_turn = ""
        self._dialog_phase = "idle"

    def configure(
        self,
        project_root: Path,
        render_bridge=None,
        wake_start_fn: Callable[[], Any] | None = None,
        wake_stop_fn: Callable[[], Any] | None = None,
        canvas_action_fn: Callable[[dict[str, Any]], Any] | None = None,
        chat_send_fn: Callable[[str, str, dict | None, bool], Any] | None = None,
        ensure_chat_session_fn: Callable[[], Any] | None = None,
        chat_control_fn: Callable[[dict], Any] | None = None,
        canvas_projector: Callable[[dict[str, Any]], dict[str, Any]] | None = None,
        attention_snapshot: Callable[[], list[dict[str, Any]]] | None = None,
        current_activity: Callable[[], str] | None = None,
        current_presentation: Callable[[], Any] | None = None,
        visual_store=None,
        character_status=None,
        character_closed=None,
    ) -> None:
        self._project_root = project_root
        self._render_bridge = render_bridge
        self._wake_start_fn = wake_start_fn
        self._wake_stop_fn = wake_stop_fn
        self._canvas_action_fn = canvas_action_fn
        self._chat_control_fn = chat_control_fn
        self._chat_send_fn = chat_send_fn
        self._ensure_chat_session_fn = ensure_chat_session_fn
        self._canvas_projector = canvas_projector
        self._attention_snapshot = attention_snapshot
        self._current_activity = current_activity
        self._current_presentation = current_presentation
        self._visual_store = visual_store
        self._character_status = character_status
        self._character_closed = character_closed
        if not self._subscribed:
            for method in self._render_event_methods():
                bus.on(method, self._forward_render_event)
            bus.on(Method.WALLPAPER_ACTIVITY, self._forward_activity_event)
            for method in (Method.CHAT_USER, Method.CHAT_TOKEN, Method.CHAT_COMPLETE,
                           Method.CHAT_INTERRUPTED, Method.CHAT_ERROR, Method.WALLPAPER_DIALOG_EXPRESSION):
                bus.on(method, self._forward_dialog_event)
            bus.on(Method.WALLPAPER_CANVAS, self._forward_canvas_event)
            bus.on(Method.ASR_STATUS, self._forward_asr_event)
            bus.on(Method.WAKE_STATUS, self._forward_composer_event)
            bus.on(Method.SYSTEM_CONFIG, self._forward_composer_event)
            bus.on(Method.ATTENTION_UPDATED, self._forward_attention_event)
            bus.on(Method.SESSION_CHANGED, self._forward_attention_event)
            self._subscribed = True

    def is_running(self) -> bool:
        return self._wallpaper_host is not None

    async def handle(self, method: str, params: dict[str, Any]) -> dict[str, Any] | None:
        if method == Method.WALLPAPER_START:
            return await self._start(params)
        if method == Method.WALLPAPER_STOP:
            return await self._stop(params)
        if method == Method.WALLPAPER_ACTIVITY:
            return await self._set_activity(params)
        if method == Method.WALLPAPER_CANVAS:
            return await self._set_canvas(params)
        if method == Method.WALLPAPER_APPEARANCE:
            async with self._appearance_lock:
                return await self._appearance(params)
        return None

    async def _appearance(self, params: dict[str, Any]) -> dict[str, Any]:
        from config.asset_paths import MOONLIT_ROOT, SPRITEFORGE_RUNTIME_ROOT
        from core import session_manager
        from llm import character_prompts
        from render.character_pack import CharacterPackError

        host = self._wallpaper_host
        if host is None:
            return {"error": "桌面场景尚未就绪"}
        scene, role = params.get("scene"), params.get("role")
        if scene is None and role is None:
            return {"scene": host.scene, "role": character_prompts.active_character_id()}
        themes = MOONLIT_ROOT.parent
        choices = _desktop_appearances()
        if scene is not None:
            if scene not in [choice["scene"] for choice in choices]:
                return {"error": "未知的桌面背景"}
        if role is not None:
            choice = next((choice for choice in choices if choice["role"] == role), None)
            if choice is None:
                return {"error": "未知的角色"}
            portrait = None
            pack = None
            packaged_role = _installed_desktop_pack(role) if role != "kurisu" else None
            if packaged_role or role == "kurisu" or (role == "moonlit-secretary" and host.slice_host != "electron"):
                root = packaged_role or (SPRITEFORGE_RUNTIME_ROOT if role == "kurisu" else MOONLIT_ROOT / "character")
                try:
                    pack = await self._load_wallpaper_pack(root, role if packaged_role else None)
                except CharacterPackError as exc:
                    logger.warning("Wallpaper role pack rejected for %s: %s", role, exc)
                    return {"error": "角色动作包无效，请检查 SpriteForge 导出文件"}
            else:
                default_portrait = "portrait.png" if role == "moonlit-secretary" else "sprite.webp"
                portrait = themes / choice["scene"] / choice.get("portrait", default_portrait)
                if not portrait.is_file():
                    return {"error": "角色画面尚未安装"}
            if self._wallpaper_host is not host:
                return {"error": "桌面场景已关闭"}
            if self.is_chat_busy():
                return {"error": "请等待当前对话回复结束后再切换角色"}
            character = character_prompts.load_fresh(role)
            session_manager.select_character(character)
            if pack is not None:
                self._install_wallpaper_pack(pack)
            if packaged_role:
                host.select_portrait(None, choice, spriteforge=True)
            else:
                host.select_portrait(portrait, choice)
            await bus.emit(Method.CHARACTER_CHANGED, character_prompts.active_ui_identity())
        if scene is not None and scene != host.scene:
            host.select_scene(scene)
        snapshot = {"scene": host.scene, "role": character_prompts.active_character_id()}
        await bus.emit(Method.WALLPAPER_APPEARANCE_CHANGED, snapshot)
        return {**snapshot, "applied": True}

    async def _start(self, params: dict[str, Any]) -> dict[str, Any]:
        """Launch the web wallpaper bridge.

        The external wallpaper page (Wallpaper Engine/Lively/browser) consumes
        bridge events and runs render/web/renderer.js locally, so visual graph
        timing remains frontend-owned.
        """
        if self._wallpaper_host is not None:
            return self._status("already_running")

        try:
            from wallpaper.wallpaper_engine_bridge import WallpaperEngineBridgeHost

            requested_slice_host = str(
                params.get("slice_host") or params.get("sliceHost") or "wallpaper"
            ).strip().lower()
            slice_host = "electron" if requested_slice_host == "electron" else "wallpaper"
            host = WallpaperEngineBridgeHost(slice_host=slice_host)
            self._wallpaper_host = host
            self._install_canvas_action_handler(self._wallpaper_host)
            self._install_chat_submit_handler(self._wallpaper_host)
            self._wallpaper_host.start()
            if self._character_status is not None:
                self._wallpaper_host.set_character_status_handler(self._character_status)
            from server import presentation_runtime

            self._wallpaper_host.set_canvas_presentation(
                presentation_runtime.get_config()
            )
            # Restore the durable selected WorkItem projection immediately;
            # bridge replay alone only remembers the previous process' final
            # in-memory canvas.
            self._apply_canvas({})
            self._apply_attention_snapshot()
            from config.asset_paths import MOONLIT_ROOT
            from llm.character_prompts import active_character_id
            role = active_character_id()
            choice = next((item for item in _desktop_appearances() if item["role"] == role), None)
            portrait = MOONLIT_ROOT.parent / choice["scene"] / choice.get("portrait", "sprite.webp") if choice else None
            if role == "moonlit-secretary" and slice_host == "electron":
                portrait = MOONLIT_ROOT / "portrait.png"
            if portrait is not None and not portrait.is_file():
                portrait = None
            packaged_role = _installed_desktop_pack(role) if choice and role != "kurisu" else None
            pack = None
            if packaged_role:
                from render.character_pack import CharacterPackError

                try:
                    pack = await self._load_wallpaper_pack(packaged_role, role)
                except CharacterPackError as exc:
                    logger.warning("Wallpaper role pack rejected at startup for %s: %s", role, exc)
                if self._wallpaper_host is not host:
                    return {"status": "stopped"}
            if pack is not None:
                self._install_wallpaper_pack(pack)
                self._wallpaper_host.select_portrait(None, choice, spriteforge=True)
            else:
                self._wallpaper_host.select_portrait(portrait, choice)
                if portrait is None:
                    self.apply_visual_config()
            if self._current_activity is not None:
                self._apply_activity(self._current_activity())
            if self._render_bridge is not None:
                self._wallpaper_host.set_speaking(self._render_bridge._current_speaking)
                self._wallpaper_host.set_mouth_value(0.0)
            if self._current_presentation is not None:
                transition = self._current_presentation()
                self._apply_render_event(self._wallpaper_host, transition.method, dict(transition.payload))
            payload = self._status("started")
            await bus.emit(Method.WALLPAPER_READY, payload)
            if WAKE_ENABLED and WAKE_AUTO_START_WITH_WALLPAPER and self._wake_start_fn:
                try:
                    result = self._wake_start_fn()
                    if hasattr(result, "__await__"):
                        await result
                except Exception:
                    logger.exception("wake auto-start failed")
            return payload
        except Exception as e:
            logger.exception("wallpaper start failed")
            self._stop_wallpaper_animator()
            self._wallpaper_host = None
            if self._character_closed is not None:
                self._character_closed("wallpaper")
            return {"status": "error", "error": str(e)}

    def _install_canvas_action_handler(self, host) -> None:
        if not hasattr(host, "set_canvas_action_handler"):
            return
        loop = asyncio.get_running_loop()

        def _handler(payload: dict) -> dict:
            future = asyncio.run_coroutine_threadsafe(self._route_canvas_action(payload or {}), loop)
            return future.result(timeout=10)

        host.set_canvas_action_handler(_handler)

    async def _route_canvas_action(self, payload: dict[str, Any]) -> dict[str, Any]:
        if payload.get("target") == "presentation" and payload.get("action") == "companion":
            active = payload.get("active")
            if not isinstance(active, bool):
                return {"ok": False, "error": "invalid_companion_visibility"}
            host = self._wallpaper_host
            if host is None:
                return {"ok": False, "error": "wallpaper_not_running"}
            host.set_companion_active(active)
            return {"ok": True, "active": active}
        canvas_action = self._canvas_action_fn
        if canvas_action is None:
            return {"ok": False, "error": "canvas_action_router_unavailable"}
        result = canvas_action(payload)
        if hasattr(result, "__await__"):
            result = await result
        if isinstance(result, dict):
            return result
        return {"ok": True, "result": result}

    def _install_chat_submit_handler(self, host) -> None:
        if not hasattr(host, "set_chat_submit_handler"):
            return
        loop = asyncio.get_running_loop()

        def _handler(payload: dict) -> dict:
            future = asyncio.run_coroutine_threadsafe(
                self._route_chat_submit(payload or {}), loop
            )
            try:
                return future.result(timeout=60 if payload.get("action") == "voice_start" else 10)
            except TimeoutError:
                future.cancel()
                raise

        host.set_chat_submit_handler(_handler)

    async def _route_chat_submit(self, payload: dict[str, Any]) -> dict[str, Any]:
        action = payload.get("action", "send")
        if action != "send":
            if action not in {"status", "new_chat", "voice_start", "voice_stop", "vision_toggle", "vision_windows", "vision_select", "auip_set"} or self._chat_control_fn is None:
                return {"ok": False, "error": "unsupported_chat_action"}
            return await self._chat_control_fn(payload)
        text = str(payload.get("text") or "").strip()
        if not text:
            return {"ok": False, "error": "empty_message"}
        send_chat = self._chat_send_fn
        if send_chat is None:
            return {"ok": False, "error": "wallpaper_chat_unavailable"}
        ensure_session = self._ensure_chat_session_fn
        if ensure_session is None:
            return {"ok": False, "error": "wallpaper_session_unavailable"}
        session = ensure_session()
        if hasattr(session, "__await__"):
            session = await session
        if not isinstance(session, dict) or session.get("ok") is not True:
            return {"ok": False, "error": "wallpaper_session_unavailable"}
        session_id = str(session.get("current_session_id") or "").strip()
        if not session_id:
            return {"ok": False, "error": "wallpaper_session_unavailable"}
        result = send_chat(text, session_id, payload.get("visual"), payload.get("memory_lookup", False))
        if hasattr(result, "__await__"):
            result = await result
        if isinstance(result, dict):
            # ChatHandler returns {status: "ok", turn_id: ...}; bridge action
            # endpoints use an explicit ok flag for their HTTP status.
            if result.get("status") == "ok" and result.get("ok") is not True:
                return {"ok": True, **result}
            return result
        return {"ok": True, "result": result}

    async def _stop(self, params: dict[str, Any]) -> dict[str, Any]:
        host = self._wallpaper_host
        self._wallpaper_host = None
        if self._character_closed is not None:
            self._character_closed("wallpaper")
        self._stop_wallpaper_animator()
        if self._chat_control_fn:
            try:
                await self._chat_control_fn({"action": "voice_stop"})
            except Exception:
                logger.exception("wallpaper voice stop failed")
        if host:
            try:
                host.stop()
            except Exception:
                logger.exception("wallpaper stop failed")
        if WAKE_ENABLED and WAKE_AUTO_START_WITH_WALLPAPER and self._wake_stop_fn:
            try:
                result = self._wake_stop_fn()
                if hasattr(result, "__await__"):
                    await result
            except Exception:
                logger.exception("wake auto-stop failed")
        await bus.emit(Method.WALLPAPER_EXITED, {"status": "stopped"})
        return {"status": "stopped"}

    async def _set_activity(self, params: dict[str, Any]) -> dict[str, Any]:
        activity = str(params.get("activity") or "").strip().lower()
        if activity == "idle" and self._current_activity is not None:
            activity = self._current_activity()
        ok = self._apply_activity(activity)
        return {"status": "ok" if ok else "error", "activity": activity}

    async def _forward_activity_event(self, _method: str, params: dict[str, Any]) -> None:
        activity = str(params.get("activity") or "").strip().lower()
        self._apply_activity(activity)

    async def _forward_dialog_event(self, method: str, params: dict[str, Any]) -> None:
        host = self._wallpaper_host
        if host is None:
            return
        turn_id = str(params.get("turn_id") or "")
        if method == Method.CHAT_USER and turn_id:
            self._dialog_turn = turn_id
            self._dialog_phase = "thinking"
            host.set_dialog_performance("thinking")
            return
        if not turn_id or turn_id != self._dialog_turn:
            return
        if method == Method.WALLPAPER_DIALOG_EXPRESSION:
            host.set_dialog_performance(self._dialog_phase, str(params.get("preset") or "normal"))
        elif method == Method.CHAT_TOKEN:
            if self._dialog_phase != "speaking":
                self._dialog_phase = "speaking"
                host.set_dialog_performance("speaking")
        else:
            self._dialog_turn = ""
            self._dialog_phase = "idle"
            host.set_dialog_performance("idle")

    def _apply_activity(self, activity: str) -> bool:
        host = self._wallpaper_host
        if host is not None:
            try:
                logger.info("wallpaper activity set: %s", activity or "idle")
                if hasattr(host, "set_activity"):
                    host.set_activity(activity)
                else:
                    host.set_work_mode(activity == "work")
            except Exception:
                logger.exception("failed to set wallpaper activity: %s", activity)
                return False
        return True

    async def _set_canvas(self, params: dict[str, Any]) -> dict[str, Any]:
        ok = self._apply_canvas(params or {})
        return {"status": "ok" if ok else "error"}

    async def _forward_canvas_event(self, _method: str, params: dict[str, Any]) -> None:
        self._apply_canvas(params or {})

    async def _forward_asr_event(self, _method: str, params: dict[str, Any]) -> None:
        self._apply_asr_status(params or {})
        await self._forward_composer_event(_method, params)

    async def _forward_composer_event(self, method: str, params: dict[str, Any]) -> None:
        # Only the Windows composer opts into this projection. The shared
        # wallpaper stream needs state indicators, not recognized wake text.
        if self._chat_control_fn is None:
            return
        host = self._wallpaper_host
        if host is not None and hasattr(host, "composer_event"):
            if method == Method.SYSTEM_CONFIG:
                if "auip_interaction_enabled" not in params.get("updated", ()):
                    return
                state = {"auip_interaction_enabled": params["values"]["auip_interaction_enabled"]}
            else:
                state = {key: params[key] for key in ("status", "source", "running", "continuous") if key in params}
            host.composer_event({"method": method, "params": state})

    async def _forward_attention_event(
        self, _method: str, _params: dict[str, Any]
    ) -> None:
        self._apply_attention_snapshot()

    def _apply_attention_snapshot(self) -> bool:
        snapshot = self._attention_snapshot
        if snapshot is None:
            return True
        try:
            requests = [
                dict(item)
                for item in list(snapshot() or [])[:3]
                if isinstance(item, dict)
            ]
        except Exception:
            logger.exception("failed to read current Attention snapshot")
            return False
        host = self._wallpaper_host
        if host is None:
            return True
        if str(getattr(host, "slice_host", "wallpaper")) != "electron":
            return True
        setter = getattr(host, "set_attention", None)
        if not callable(setter):
            logger.error("Electron Slice host has no set_attention transport")
            return False
        try:
            setter(
                {
                    "schemaId": "amadeus.attention.slice.v1",
                    "requests": requests,
                }
            )
            if requests:
                logger.info(
                    "[ATTENTION-PRESENTATION] dispatched request=%s surface=electron_slice",
                    requests[0].get("id", ""),
                )
        except Exception:
            logger.exception("failed to project Attention to Electron Slice")
            return False
        return True

    def _apply_canvas(self, payload: dict[str, Any]) -> bool:
        # Preserve the existing owner's in-process projection provenance until
        # its projector consumes it; the retained/rendered payload is plain data.
        projected = copy.copy(payload or {})
        projector = self._canvas_projector
        if projector is not None:
            try:
                candidate = projector(projected)
                if isinstance(candidate, dict):
                    projected = candidate
            except Exception:
                logger.exception("failed to project wallpaper canvas through work ledger")
        self._last_canvas_payload = dict(projected)
        host = self._wallpaper_host
        if host is None:
            return True
        try:
            from server import presentation_runtime

            host.set_canvas(
                project_canvas_presentation(
                    projected,
                    locale=presentation_runtime.get_presentation_locale(),
                )
            )
        except Exception:
            logger.exception("failed to set wallpaper canvas")
            return False
        return True

    def _apply_asr_status(self, payload: dict[str, Any]) -> bool:
        host = self._wallpaper_host
        if host is None:
            return True
        try:
            if hasattr(host, "set_asr_status"):
                host.set_asr_status(payload or {})
        except Exception:
            logger.exception("failed to set wallpaper ASR status")
            return False
        return True

    def _status(self, status: str) -> dict[str, Any]:
        host = self._wallpaper_host
        return {
            "status": status,
            "url": getattr(host, "url", ""),
            "lively_url": getattr(host, "lively_url", ""),
            "assetPort": getattr(host, "asset_port", -1),
            "bridgePort": getattr(host, "bridge_port", -1),
            "assetVersion": getattr(host, "asset_version", ""),
            "graphicsProfile": getattr(host, "graphics_profile", "standard"),
            "renderMaxFps": getattr(host, "render_max_fps", None),
            "renderMaxResolution": getattr(host, "render_max_resolution", None),
            "renderTextureSampling": getattr(host, "render_texture_sampling", False),
            "renderPoseFadeMs": getattr(host, "render_pose_fade_ms", 200),
            "sliceHost": getattr(host, "slice_host", "wallpaper"),
            "sliceBounds": getattr(host, "slice_bounds", {}),
            "canvasBounds": getattr(host, "canvas_bounds", {}),
            "keyboardInputToggleBounds": getattr(host, "keyboard_input_toggle_bounds", {}),
            "keyboardComposerBounds": getattr(host, "keyboard_composer_bounds", {}),
        }

    def bridge_info(self) -> dict[str, Any]:
        host = self._wallpaper_host
        if host is None:
            # Lively may keep the page loaded while wallpaper mode is manually
            # disabled. Expose only the static client revision so that page can
            # refresh stale JS without implicitly starting the bridge.
            from wallpaper.wallpaper_engine_bridge import _wallpaper_asset_revision

            return {
                "running": False,
                "assetVersion": _wallpaper_asset_revision(),
            }
        return {
            "running": True,
            "assetPort": getattr(host, "asset_port", -1),
            "bridgePort": getattr(host, "bridge_port", -1),
            "bridgeToken": getattr(host, "action_token", ""),
            "assetVersion": getattr(host, "asset_version", ""),
            "graphicsProfile": getattr(host, "graphics_profile", "standard"),
            "renderMaxFps": getattr(host, "render_max_fps", None),
            "renderMaxResolution": getattr(host, "render_max_resolution", None),
            "renderTextureSampling": getattr(host, "render_texture_sampling", False),
            "renderPoseFadeMs": getattr(host, "render_pose_fade_ms", 200),
            "sliceHost": getattr(host, "slice_host", "wallpaper"),
            "sliceBounds": getattr(host, "slice_bounds", {}),
            "canvasBounds": getattr(host, "canvas_bounds", {}),
            "keyboardInputToggleBounds": getattr(host, "keyboard_input_toggle_bounds", {}),
            "keyboardComposerBounds": getattr(host, "keyboard_composer_bounds", {}),
            "url": getattr(host, "url", ""),
            "lively_url": getattr(host, "lively_url", ""),
        }

    def set_subtitle(self, text: str) -> None:
        host = self._wallpaper_host
        if host is None:
            return
        try:
            host.set_subtitle(str(text or ""))
        except Exception:
            logger.exception("failed to update wallpaper subtitle")

    def set_canvas_presentation(self, profile: dict[str, Any]) -> None:
        host = self._wallpaper_host
        if host is None:
            return
        try:
            host.set_canvas_presentation(dict(profile or {}))
            if self._last_canvas_payload is not None:
                host.set_canvas(
                    project_canvas_presentation(
                        self._last_canvas_payload,
                        locale=(profile or {}).get("presentation_locale"),
                    )
                )
        except Exception:
            logger.exception("failed to update canvas presentation")

    async def _load_wallpaper_pack(self, root: Path, role: str | None) -> CharacterPack | None:
        from render.character_pack import CharacterPackError, load_character_pack

        root = root.resolve()
        if self._wallpaper_animator and self._wallpaper_animator.pack_root == root:
            return None
        pack = self._cached_packs.get(root)
        if pack is None:
            pack = await asyncio.to_thread(load_character_pack, root)
            if role and pack.manifest["id"] != role:
                raise CharacterPackError("wrong_role", "pack identity does not match the selected role")
            self._cached_packs[root] = pack
        return pack

    def _install_wallpaper_pack(self, pack: CharacterPack) -> None:
        from render.spriteforge_animator import SpriteForgeAnimator

        self._stop_wallpaper_animator()
        self._wallpaper_animator = SpriteForgeAnimator(self._wallpaper_host)
        self._wallpaper_animator.start(pack)

    def _stop_wallpaper_animator(self) -> None:
        animator = self._wallpaper_animator
        self._wallpaper_animator = None
        if animator is None:
            return
        try:
            animator.stop()
        except Exception:
            logger.exception("wallpaper animator stop failed")

    def apply_visual_config(self) -> None:
        host = self._wallpaper_host
        if host is None:
            return
        backend = self._visual_store.backend if self._visual_store is not None else "sprite"
        if backend == "sprite" and self._wallpaper_animator is None:
            from render.spriteforge_animator import SpriteForgeAnimator
            self._wallpaper_animator = SpriteForgeAnimator(host)
            self._wallpaper_animator.start()
        elif backend == "live2d":
            self._stop_wallpaper_animator()
        if self._visual_store is not None:
            host.configure_character(self._visual_store.runtime_config(
                "wallpaper", asset_server=host._asset_server))

    async def _forward_render_event(self, method: str, params: dict[str, Any]) -> None:
        host = self._wallpaper_host
        if host is None:
            return
        try:
            if method == Method.RENDER_CHARACTER_CONFIG:
                self.apply_visual_config()
            else:
                self._apply_render_event(host, method, params or {})
        except Exception:
            logger.exception("failed to forward render event to wallpaper: %s", method)

    @staticmethod
    def _render_event_methods() -> list[Method]:
        return [
            Method.RENDER_CHARACTER_CONFIG,
            Method.RENDER_SPEAKING,
            Method.RENDER_MOUTH,
            Method.RENDER_SUBTITLE,
            Method.RENDER_MODE,
            Method.RENDER_CHARACTER_INTENT,
            Method.RENDER_CHARACTER_RELEASE,
        ]

    @staticmethod
    def _apply_render_event(host, method: str, params: dict[str, Any]) -> None:
        if method == Method.RENDER_SPRITE_FRAMES:
            host.load_sprite_frames(str(params.get("emotion") or ""), list(params.get("urls") or []))
        elif method == Method.RENDER_IDLE_FRAME_INTERVAL:
            host.set_idle_frame_interval_ms(str(params.get("emotion") or ""), int(params.get("intervalMs") or 42))
        elif method == Method.RENDER_SPRITE_CLIP_CONFIG:
            host.set_sprite_clip_config(str(params.get("emotion") or ""), dict(params.get("config") or {}))
        elif method == Method.RENDER_MOUTH_CONFIG:
            host.load_mouth_config(str(params.get("label") or ""), dict(params.get("config") or {}))
        elif method == Method.RENDER_SPRITEFORGE_GRAPH:
            host.load_spriteforge_graph(params)
        elif method == Method.RENDER_MODE:
            host.set_mode(str(params.get("mode") or "sprite"))
        elif method == Method.RENDER_IDLE_ANIMATION:
            host.set_idle_animation(bool(params.get("enabled", True)))
        elif method == Method.RENDER_EMOTION:
            host.set_emotion(str(params.get("emotion") or ""))
        elif method == Method.RENDER_SPEAKING:
            host.set_speaking(bool(params.get("speaking", False)))
        elif method == Method.RENDER_MOUTH:
            host.set_mouth_value(float(params.get("value") or 0.0))
        elif method == Method.RENDER_SUBTITLE:
            host.set_subtitle(str(params.get("text") or ""))
        elif method == Method.RENDER_CHARACTER_INTENT:
            host.trigger_character_intent(
                str(params.get("label") or ""),
                params,
            )
        elif method == Method.RENDER_CHARACTER_RELEASE:
            release = getattr(host, "release_character", None)
            if callable(release):
                release(params)
            else:
                host.clear_sprite_hold()
        elif method == Method.RENDER_HOLD_FRAME:
            host.hold_sprite_frame(params.get("which"))
        elif method == Method.RENDER_CLEAR_HOLD:
            host.clear_sprite_hold()
