from __future__ import annotations

import argparse
import json
import signal
import subprocess
import sys
import time
import urllib.error
import urllib.request
from dataclasses import dataclass
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any


@dataclass(frozen=True)
class Model:
    name: str
    path: Path
    size: int
    port: int


MODELS: dict[str, Model] = {}


class BridgeHandler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, message: str, *args: object) -> None:
        sys.stderr.write(f"{self.address_string()} - {message % args}\n")

    def _read_json(self) -> dict[str, Any]:
        length = int(self.headers.get("Content-Length", "0"))
        return json.loads(self.rfile.read(length) or b"{}")

    def _send_json(self, status: int, payload: dict[str, Any]) -> None:
        body = json.dumps(payload).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self) -> None:
        if self.path == "/api/tags":
            self._send_json(
                200,
                {
                    "models": [
                        {
                            "name": model.name,
                            "model": model.name,
                            "size": model.size,
                        }
                        for model in MODELS.values()
                    ]
                },
            )
            return
        self._send_json(404, {"error": "not found"})

    def do_POST(self) -> None:
        payload = self._read_json()
        if self.path == "/api/show":
            model = MODELS.get(payload.get("name", ""))
            if model is None:
                self._send_json(404, {"error": "model not found"})
            else:
                self._send_json(200, {"model": model.name, "size": model.size})
            return
        if self.path != "/api/generate":
            self._send_json(404, {"error": "not found"})
            return

        model = MODELS.get(payload.get("model", ""))
        if model is None:
            self._send_json(404, {"error": "model not found"})
            return

        options = payload.get("options", {})
        messages = []
        if payload.get("system"):
            messages.append({"role": "system", "content": payload["system"]})
        messages.append({"role": "user", "content": payload.get("prompt", "")})
        upstream_payload = {
            "messages": messages,
            "stream": True,
            "temperature": options.get("temperature", 0.7),
            "max_tokens": options.get("num_predict", 512),
        }
        request = urllib.request.Request(
            f"http://127.0.0.1:{model.port}/v1/chat/completions",
            data=json.dumps(upstream_payload).encode(),
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        try:
            upstream = urllib.request.urlopen(request, timeout=600)
        except urllib.error.URLError as error:
            self._send_json(502, {"error": f"GPU worker unavailable: {error}"})
            return

        self.send_response(200)
        self.send_header("Content-Type", "application/x-ndjson")
        self.send_header("Connection", "close")
        self.end_headers()
        try:
            for raw_line in upstream:
                line = raw_line.decode().strip()
                if not line.startswith("data: "):
                    continue
                data = line[6:]
                if data == "[DONE]":
                    break
                event = json.loads(data)
                text = event.get("choices", [{}])[0].get("delta", {}).get("content", "")
                if text:
                    self.wfile.write(
                        (json.dumps({"model": model.name, "response": text, "done": False}) + "\n").encode()
                    )
                    self.wfile.flush()
            self.wfile.write(
                (json.dumps({"model": model.name, "response": "", "done": True}) + "\n").encode()
            )
            self.wfile.flush()
        except (BrokenPipeError, ConnectionResetError):
            pass
        finally:
            upstream.close()
            self.close_connection = True


def wait_ready(port: int, timeout: int = 180) -> None:
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        try:
            with urllib.request.urlopen(f"http://127.0.0.1:{port}/health", timeout=2) as response:
                if response.status == 200:
                    return
        except (OSError, urllib.error.URLError):
            time.sleep(1)
    raise RuntimeError(f"GPU worker on port {port} did not become ready")


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--server", type=Path, required=True)
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=11435)
    parser.add_argument("--context", type=int, default=4096)
    parser.add_argument("--model", action="append", nargs=4, metavar=("NAME", "PATH", "SIZE", "PORT"), required=True)
    args = parser.parse_args()

    workers: list[subprocess.Popen[bytes]] = []
    for name, path, size, port in args.model:
        model = Model(name, Path(path), int(size), int(port))
        MODELS[name] = model
        workers.append(
            subprocess.Popen(
                [
                    str(args.server),
                    "--model",
                    str(model.path),
                    "--host",
                    "127.0.0.1",
                    "--port",
                    str(model.port),
                    "--ctx-size",
                    str(args.context),
                    "--gpu-layers",
                    "999",
                    "--parallel",
                    "1",
                    "--no-webui",
                ]
            )
        )

    def stop(_signal: int, _frame: object) -> None:
        for worker in workers:
            worker.terminate()
        raise KeyboardInterrupt

    signal.signal(signal.SIGTERM, stop)
    signal.signal(signal.SIGINT, stop)
    try:
        for model in MODELS.values():
            wait_ready(model.port)
        ThreadingHTTPServer((args.host, args.port), BridgeHandler).serve_forever()
    finally:
        for worker in workers:
            worker.terminate()
        for worker in workers:
            worker.wait(timeout=10)


if __name__ == "__main__":
    main()
