from __future__ import annotations

import argparse
import json
import threading
import urllib.error
import urllib.request
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any

from .cli import debate_events, load_settings
from .tts import LocalTTS


STATIC_DIR = Path(__file__).with_name("web")
TALKINGHEAD_DIR = Path(__file__).parents[2] / "vendor" / "TalkingHead"
HEADTTS_DIR = Path(__file__).parents[2] / "vendor" / "HeadTTS"
CONTENT_TYPES = {
    ".css": "text/css; charset=utf-8",
    ".glb": "model/gltf-binary",
    ".html": "text/html; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".mjs": "text/javascript; charset=utf-8",
    ".txt": "text/plain; charset=utf-8",
}


class DebateServer(ThreadingHTTPServer):
    daemon_threads = True

    def __init__(self, address: tuple[str, int], config_path: Path) -> None:
        super().__init__(address, DebateHandler)
        self.config_path = config_path
        self.debate_lock = threading.Lock()
        self.tts = LocalTTS()


class DebateHandler(BaseHTTPRequestHandler):
    server: DebateServer

    def do_GET(self) -> None:
        if self.path == "/api/health":
            self._health()
            return
        if self.path == "/api/tts/status":
            self._json_response(200, self.server.tts.status())
            return
        if self.path.startswith("/talkinghead/"):
            relative = self.path.removeprefix("/talkinghead/")
            file_path = (TALKINGHEAD_DIR / relative).resolve()
            try:
                file_path.relative_to(TALKINGHEAD_DIR.resolve())
            except ValueError:
                self.send_error(404)
                return
            self._send_file(file_path)
            return
        if self.path.startswith("/headtts/"):
            relative = self.path.removeprefix("/headtts/")
            file_path = (HEADTTS_DIR / relative).resolve()
            try:
                file_path.relative_to(HEADTTS_DIR.resolve())
            except ValueError:
                self.send_error(404)
                return
            self._send_file(file_path)
            return

        path = "index.html" if self.path in {"/", "/index.html"} else self.path.lstrip("/")
        if path not in {
            "index.html",
            "app.js",
            "avatar.js",
            "headtts.js",
            "sketch-background.js",
            "styles.css",
        }:
            self.send_error(404)
            return

        self._send_file(STATIC_DIR / path)

    def _send_file(self, file_path: Path) -> None:
        content_type = CONTENT_TYPES.get(file_path.suffix.lower())
        if content_type is None:
            self.send_error(404)
            return
        try:
            content = file_path.read_bytes()
        except OSError:
            self.send_error(404)
            return

        self.send_response(200)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(content)))
        self.send_header("Cache-Control", "no-cache")
        self.end_headers()
        self.wfile.write(content)

    def do_POST(self) -> None:
        if self.path == "/api/tts/profile":
            self._save_voice_profile()
            return
        if self.path == "/api/tts/speak":
            self._speak()
            return
        if self.path != "/api/debate":
            self.send_error(404)
            return
        if not self.server.debate_lock.acquire(blocking=False):
            self._json_response(409, {"error": "A debate is already running."})
            return

        try:
            length = int(self.headers.get("Content-Length", "0"))
            payload = json.loads(self.rfile.read(length) or b"{}")
            topic = str(payload.get("topic", "")).strip()
            audience_rebuttal = str(payload.get("audience_rebuttal", "") or "").strip() or None
            continue_from_verdict = bool(payload.get("continue_from_verdict"))
            transcript = payload.get("transcript") or []
            verdict = str(payload.get("verdict", "") or "").strip() or None
            if not topic:
                self._json_response(400, {"error": "Enter a debate topic."})
                return

            settings_path = self.server.config_path
            if payload.get("mode") == "low-bit":
                low_bit_name = (
                    "debate-kiosk-low-bit.toml"
                    if self.server.config_path.stem == "debate-kiosk"
                    else "debate-low-bit.toml"
                )
                low_bit_path = self.server.config_path.with_name(low_bit_name)
                if low_bit_path.exists():
                    settings_path = low_bit_path
            settings = load_settings(settings_path)
            health = self._runtime_health(settings)
            if not health["online"]:
                offline = ", ".join(
                    runtime["label"]
                    for runtime in health["runtimes"].values()
                    if not runtime["online"]
                )
                self._json_response(503, {"error": f"Required runtime offline: {offline}", **health})
                return

            self.send_response(200)
            self.send_header("Content-Type", "application/x-ndjson; charset=utf-8")
            self.send_header("Cache-Control", "no-cache")
            self.send_header("Connection", "close")
            self.end_headers()

            for event in debate_events(
                settings,
                topic,
                audience_rebuttal=audience_rebuttal,
                continue_from_verdict=continue_from_verdict,
                transcript=transcript,
                verdict=verdict,
            ):
                self.wfile.write(json.dumps(event).encode("utf-8") + b"\n")
                self.wfile.flush()
        except (BrokenPipeError, ConnectionResetError):
            pass
        except (KeyError, OSError, RuntimeError, ValueError, urllib.error.URLError) as error:
            try:
                event = {"type": "error", "message": str(error)}
                self.wfile.write(json.dumps(event).encode("utf-8") + b"\n")
                self.wfile.flush()
            except (BrokenPipeError, ConnectionResetError):
                pass
        finally:
            self.server.debate_lock.release()

    def _save_voice_profile(self) -> None:
        try:
            payload = self._read_json(21 * 1024 * 1024)
            self.server.tts.save_profile(
                str(payload.get("name", "")).strip(),
                str(payload.get("transcript", "")),
                str(payload.get("audio", "")),
                payload.get("authorized") is True,
            )
            self._json_response(201, self.server.tts.status())
        except (json.JSONDecodeError, ValueError) as error:
            self._json_response(400, {"error": str(error)})

    def _speak(self) -> None:
        try:
            payload = self._read_json(128 * 1024)
            audio = self.server.tts.synthesize(
                str(payload.get("profile", "")),
                str(payload.get("text", "")),
                float(payload.get("speed", 1.0)),
            )
            self.send_response(200)
            self.send_header("Content-Type", "audio/wav")
            self.send_header("Content-Length", str(len(audio)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(audio)
        except (RuntimeError, ValueError) as error:
            self._json_response(400, {"error": str(error)})

    def _read_json(self, maximum: int) -> dict[str, Any]:
        length = int(self.headers.get("Content-Length", "0"))
        if length <= 0 or length > maximum:
            raise ValueError("Request body is empty or too large.")
        payload = json.loads(self.rfile.read(length))
        if not isinstance(payload, dict):
            raise ValueError("Request body must be a JSON object.")
        return payload

    def _health(self) -> None:
        settings = load_settings(self.server.config_path)
        payload = self._runtime_health(settings)
        self._json_response(200 if payload["online"] else 503, payload)

    def _runtime_health(self, settings: Any) -> dict[str, Any]:
        runtimes: dict[str, dict[str, Any]] = {}
        for runtime in settings.runtimes:
            status: dict[str, Any] = {
                "label": runtime.label,
                "endpoint": runtime.endpoint,
                "online": False,
                "models": 0,
            }
            try:
                with urllib.request.urlopen(f"{runtime.endpoint}/api/tags", timeout=2) as response:
                    payload = json.load(response)
                status["online"] = True
                status["models"] = len(payload.get("models", []))
            except (OSError, ValueError, urllib.error.URLError):
                pass
            runtimes[runtime.key] = status
        return {
            "online": bool(runtimes) and all(runtime["online"] for runtime in runtimes.values()),
            "runtimes": runtimes,
        }

    def _json_response(self, status: int, payload: dict[str, Any]) -> None:
        content = json.dumps(payload).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(content)))
        self.end_headers()
        self.wfile.write(content)

    def log_message(self, format: str, *args: object) -> None:
        return


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description="Serve the ROC-M Debate interface.")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8765)
    parser.add_argument("--config", type=Path, default=Path("config/debate.toml"))
    parser.add_argument("--no-open", action="store_true", help="Do not open a browser")
    return parser


def main() -> int:
    args = build_parser().parse_args()
    server = DebateServer((args.host, args.port), args.config)
    url = f"http://{args.host}:{server.server_port}"
    print(f"ROC-M Debate UI: {url}")
    if not args.no_open:
        threading.Timer(0.4, webbrowser.open, args=(url,)).start()
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
