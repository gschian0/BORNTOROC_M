import json
import os
import tempfile
import unittest
import urllib.error
import urllib.request
from io import BytesIO
from email.message import Message
from pathlib import Path
from threading import Thread
from unittest.mock import patch
from urllib.response import addinfourl

from roc_m_debate.web_server import DebateServer


class WebServerTests(unittest.TestCase):
    def setUp(self) -> None:
        self.temporary_directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary_directory.cleanup)
        self.environment = patch.dict(
            os.environ, {"XDG_DATA_HOME": self.temporary_directory.name}
        )
        self.environment.start()
        self.addCleanup(self.environment.stop)
        self.server = DebateServer(("127.0.0.1", 0), Path("config/debate-fast.toml"))
        self.thread = Thread(target=self.server.serve_forever)
        self.thread.start()
        self.addCleanup(self.thread.join)
        self.addCleanup(self.server.server_close)
        self.addCleanup(self.server.shutdown)
        self.base_url = f"http://127.0.0.1:{self.server.server_port}"

    def get(self, path: str) -> tuple[str, bytes]:
        with urllib.request.urlopen(self.base_url + path) as response:
            return response.headers["Content-Type"], response.read()

    def test_serves_ui_and_avatar_dependencies(self) -> None:
        content_type, page = self.get("/")
        self.assertEqual("text/html; charset=utf-8", content_type)
        self.assertIn(b'id="avatar-windows"', page)
        self.assertIn(b'id="avatar-wsl"', page)
        self.assertIn(b'id="avatar-glm"', page)
        self.assertIn(b'id="avatar-judge"', page)
        self.assertNotIn(b'id="headTtsEnabled"', page)
        self.assertNotIn(b"Azure Speech key", page)

        content_type, app = self.get("/app.js")
        self.assertEqual("text/javascript; charset=utf-8", content_type)
        self.assertIn(b'utterance.addEventListener("boundary"', app)
        self.assertIn(b"revealThrough(textElement", app)

        content_type, sketch = self.get("/sketch-background.js")
        self.assertEqual("text/javascript; charset=utf-8", content_type)
        self.assertIn(b"sketch-backdrop", sketch)

        content_type, module = self.get("/talkinghead/modules/talkinghead.mjs")
        self.assertEqual("text/javascript; charset=utf-8", content_type)
        self.assertIn(b"speakAudio", module)

        content_type, avatar = self.get("/talkinghead/avatars/avatarsdk.glb")
        self.assertEqual("model/gltf-binary", content_type)
        self.assertGreater(len(avatar), 1000)

        content_type, avatar = self.get("/talkinghead/avatars/avaturn.glb")
        self.assertEqual("model/gltf-binary", content_type)
        self.assertGreater(len(avatar), 1000)

        content_type, demo = self.get("/talkinghead/demos/azure-streaming.html")
        self.assertEqual("text/html; charset=utf-8", content_type)
        self.assertIn(b"streamStart", demo)
        self.assertIn(b"streamAudio", demo)

        content_type, headtts = self.get("/headtts/modules/headtts.mjs")
        self.assertEqual("text/javascript; charset=utf-8", content_type)
        self.assertIn(b"class HeadTTS", headtts)

        content_type, dictionary = self.get("/headtts/dictionaries/en-us.txt")
        self.assertEqual("text/plain; charset=utf-8", content_type)
        self.assertGreater(len(dictionary), 1_000_000)

    def test_tts_status_endpoint(self) -> None:
        content_type, body = self.get("/api/tts/status")
        self.assertEqual("application/json; charset=utf-8", content_type)
        payload = json.loads(body)
        self.assertEqual("native", payload["engine"])
        self.assertIsInstance(payload["profiles"], list)

    def test_health_reports_windows_and_wsl_separately(self) -> None:
        real_urlopen = urllib.request.urlopen

        def tags_response(request: object, timeout: int | None = None) -> addinfourl:
            url = str(request)
            if url.startswith(self.base_url):
                return real_urlopen(request, timeout=timeout)
            models = [{"name": "test-model"}] if ":11434" in url else []
            return addinfourl(
                BytesIO(json.dumps({"models": models}).encode()),
                Message(),
                url,
                200,
            )

        with patch("roc_m_debate.web_server.urllib.request.urlopen", side_effect=tags_response):
            content_type, body = self.get("/api/health")

        self.assertEqual("application/json; charset=utf-8", content_type)
        payload = json.loads(body)
        self.assertTrue(payload["online"])
        self.assertEqual(1, payload["runtimes"]["windows"]["models"])
        self.assertEqual(0, payload["runtimes"]["wsl"]["models"])

    def test_rejects_talkinghead_path_traversal(self) -> None:
        with self.assertRaises(urllib.error.HTTPError) as raised:
            self.get("/talkinghead/../web/index.html")
        raised.exception.close()
        self.assertEqual(404, raised.exception.code)


if __name__ == "__main__":
    unittest.main()
