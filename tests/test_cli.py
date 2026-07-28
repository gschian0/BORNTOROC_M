import json
import tempfile
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread

from roc_m_debate.cli import (
    Debater,
    OllamaClient,
    RuntimeConfig,
    Settings,
    debate_events,
    load_settings,
)


class FakeOllamaHandler(BaseHTTPRequestHandler):
    payloads: list[dict] = []

    def do_POST(self) -> None:
        length = int(self.headers["Content-Length"])
        self.payloads.append(json.loads(self.rfile.read(length)))
        body = json.dumps({"response": "A test response."}).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, format: str, *args: object) -> None:
        pass


class RoutedOllamaHandler(BaseHTTPRequestHandler):
    def do_GET(self) -> None:
        if self.path.startswith("/api/show"):
            body = json.dumps({"size": 4 * 1024**3}).encode()
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        self.send_error(404)

    def do_POST(self) -> None:
        length = int(self.headers["Content-Length"])
        payload = json.loads(self.rfile.read(length))
        if self.path == "/api/show":
            body = json.dumps({"size": 4 * 1024**3}).encode()
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        self.server.payloads.append(payload)  # type: ignore[attr-defined]
        body = (
            json.dumps(
                {
                    "response": self.server.response_text,  # type: ignore[attr-defined]
                    "done": True,
                    "eval_count": 2,
                    "eval_duration": 1_000_000_000,
                }
            ).encode()
            + b"\n"
        )
        self.send_response(200)
        self.send_header("Content-Type", "application/x-ndjson")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, format: str, *args: object) -> None:
        pass


class DebateTemplateTests(unittest.TestCase):
    def start_routed_server(self, response_text: str) -> ThreadingHTTPServer:
        server = ThreadingHTTPServer(("127.0.0.1", 0), RoutedOllamaHandler)
        server.payloads = []  # type: ignore[attr-defined]
        server.response_text = response_text  # type: ignore[attr-defined]
        thread = Thread(target=server.serve_forever)
        thread.start()
        self.addCleanup(thread.join)
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        return server

    def test_default_config_routes_two_debaters_and_judge(self) -> None:
        settings = load_settings(Path("config/debate.toml"))
        self.assertEqual(3, len(settings.debaters))
        self.assertEqual(["windows", "wsl", "wsl"], [debater.runtime for debater in settings.debaters])
        self.assertEqual("windows", settings.judge.runtime)
        self.assertEqual({"windows", "wsl"}, {runtime.key for runtime in settings.runtimes})

    def test_client_requests_permanent_model_residency(self) -> None:
        FakeOllamaHandler.payloads.clear()
        server = ThreadingHTTPServer(("127.0.0.1", 0), FakeOllamaHandler)
        thread = Thread(target=server.serve_forever)
        thread.start()
        self.addCleanup(thread.join)
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)

        client = OllamaClient(f"http://127.0.0.1:{server.server_port}")
        response = client.generate("test-model", "system", "prompt", 4096, 0.5)

        self.assertEqual("A test response.", response)
        self.assertEqual(-1, FakeOllamaHandler.payloads[0]["keep_alive"])
        self.assertEqual(4096, FakeOllamaHandler.payloads[0]["options"]["num_ctx"])

    def test_debate_routes_turns_to_assigned_runtime(self) -> None:
        windows = self.start_routed_server("Windows argument.")
        wsl = self.start_routed_server("Linux argument.")
        settings = Settings(
            runtimes=(
                RuntimeConfig("windows", "Windows", f"http://127.0.0.1:{windows.server_port}"),
                RuntimeConfig("wsl", "WSL Linux", f"http://127.0.0.1:{wsl.server_port}"),
            ),
            rounds=1,
            context_length=1024,
            max_tokens=80,
            thinking=False,
            temperature=0.7,
            debaters=(
                Debater("windows-debater", "Ada", "win-model", "evidence", "system", "windows"),
                Debater("wsl-debater", "Turing", "linux-model", "critique", "system", "wsl"),
            ),
            judge=Debater("robot-judge", "Judge", "judge-model", "judge", "system", "windows"),
        )

        events = list(debate_events(settings, "Test topic"))
        windows_payloads = windows.payloads  # type: ignore[attr-defined]
        wsl_payloads = wsl.payloads  # type: ignore[attr-defined]

        self.assertEqual(["win-model", "judge-model", "win-model", "judge-model"], [item["model"] for item in windows_payloads])
        self.assertEqual(["linux-model", "linux-model"], [item["model"] for item in wsl_payloads])
        self.assertIn("Windows argument.", wsl_payloads[1]["prompt"])
        self.assertIn("Linux argument.", windows_payloads[-1]["prompt"])
        completed = [event for event in events if event["type"] in {"turn_end", "verdict"}]
        self.assertEqual(
            [("windows-debater", "windows"), ("wsl-debater", "wsl"), ("robot-judge", "windows")],
            [(event["participant_id"], event["runtime"]) for event in completed],
        )

    def test_audience_continuation_runs_one_rebuttal_then_judge(self) -> None:
        server = self.start_routed_server("A concise response.")
        endpoint = f"http://127.0.0.1:{server.server_port}"
        settings = Settings(
            runtimes=(RuntimeConfig("windows", "Windows", endpoint),),
            rounds=2,
            context_length=512,
            max_tokens=40,
            thinking=False,
            temperature=0.5,
            debaters=(
                Debater("ada", "Ada", "small-model", "evidence", "system", "windows"),
                Debater("marcus", "Marcus", "small-model", "systems", "system", "windows"),
            ),
            judge=Debater("judge", "Judge", "small-model", "judge", "system", "windows"),
        )

        events = list(
            debate_events(
                settings,
                "Test topic",
                audience_rebuttal="What about the opposite case?",
                continue_from_verdict=True,
                transcript=[{"speaker": "Ada", "text": "Prior statement."}],
                verdict="Prior verdict.",
            )
        )

        rounds = [event for event in events if event["type"] == "round"]
        completed = [event for event in events if event["type"] in {"turn_end", "verdict"}]
        self.assertEqual([(1, 1, "rebuttal")], [(event["round"], event["rounds"], event["phase"]) for event in rounds])
        self.assertEqual(["Ada", "Marcus", "Judge"], [event["speaker"] for event in completed])
        self.assertEqual("complete", events[-1]["type"])

    def test_rebuttal_remembers_and_builds_on_opening_stance(self) -> None:
        server = self.start_routed_server("My established opening stance.")
        endpoint = f"http://127.0.0.1:{server.server_port}"
        settings = Settings(
            runtimes=(RuntimeConfig("windows", "Windows", endpoint),),
            rounds=2,
            context_length=512,
            max_tokens=40,
            thinking=False,
            temperature=0.5,
            debaters=(Debater("ada", "Ada", "small-model", "evidence", "system", "windows"),),
            judge=Debater("judge", "Judge", "small-model", "judge", "system", "windows"),
        )

        list(debate_events(settings, "Test topic"))

        rebuttal_prompts = [
            payload["prompt"]
            for payload in server.payloads  # type: ignore[attr-defined]
            if "This is the rebuttal phase" in payload.get("prompt", "")
        ]
        self.assertEqual(1, len(rebuttal_prompts))
        self.assertIn("Your established position from your earlier turn", rebuttal_prompts[0])
        self.assertIn("My established opening stance.", rebuttal_prompts[0])
        self.assertIn("Maintain that established conclusion", rebuttal_prompts[0])
        self.assertIn("Build it forward", rebuttal_prompts[0])


if __name__ == "__main__":
    unittest.main()
