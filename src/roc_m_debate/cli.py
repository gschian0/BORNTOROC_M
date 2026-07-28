from __future__ import annotations

import argparse
import json
import os
import re
import sys
import urllib.error
import urllib.request
from dataclasses import dataclass
from pathlib import Path
from collections.abc import Iterator
from typing import Any

import tomllib


@dataclass(frozen=True)
class Debater:
    participant_id: str
    name: str
    model: str
    position: str
    system: str
    runtime: str


@dataclass(frozen=True)
class RuntimeConfig:
    key: str
    label: str
    endpoint: str


@dataclass(frozen=True)
class Settings:
    runtimes: tuple[RuntimeConfig, ...]
    rounds: int
    context_length: int
    max_tokens: int
    thinking: bool | None
    temperature: float
    debaters: tuple[Debater, ...]
    judge: Debater


class OllamaClient:
    def __init__(self, endpoint: str, timeout: int = 180) -> None:
        self.endpoint = endpoint.rstrip("/")
        self.timeout = timeout

    def _request(self, path: str, payload: dict[str, Any] | None = None) -> dict[str, Any]:
        data = json.dumps(payload).encode("utf-8") if payload is not None else None
        request = urllib.request.Request(
            f"{self.endpoint}{path}",
            data=data,
            headers={"Content-Type": "application/json"} if data is not None else {},
            method="POST" if data is not None else "GET",
        )
        try:
            with urllib.request.urlopen(request, timeout=self.timeout) as response:
                return json.load(response)
        except (OSError, ValueError) as error:
            raise RuntimeError(
                f"Cannot reach Ollama at {self.endpoint}. Start Ollama and check the endpoint."
            ) from error

    def generate(
        self,
        model: str,
        system: str,
        prompt: str,
        context_length: int,
        temperature: float,
        max_tokens: int = 512,
        thinking: bool | None = None,
    ) -> str:
        return "".join(
            event.get("response", "")
            for event in self.generate_stream(
                model,
                system,
                prompt,
                context_length,
                temperature,
                max_tokens,
                thinking,
            )
        ).strip()

    def generate_stream(
        self,
        model: str,
        system: str,
        prompt: str,
        context_length: int,
        temperature: float,
        max_tokens: int = 512,
        thinking: bool | None = None,
    ) -> Iterator[dict[str, Any]]:
        payload: dict[str, Any] = {
            "model": model,
            "system": system,
            "prompt": prompt,
            "stream": True,
            "keep_alive": -1,
            "options": {
                "num_ctx": context_length,
                "num_predict": max_tokens,
                "temperature": temperature,
            },
        }
        if thinking is not None:
            payload["think"] = thinking
        request = urllib.request.Request(
            f"{self.endpoint}/api/generate",
            data=json.dumps(payload).encode("utf-8"),
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        try:
            with urllib.request.urlopen(request, timeout=self.timeout) as response:
                for line in response:
                    if line.strip():
                        yield json.loads(line)
        except (OSError, ValueError) as error:
            raise RuntimeError(
                f"Cannot reach Ollama at {self.endpoint}. Start Ollama and check the endpoint."
            ) from error

    def preload(self, model: str, context_length: int) -> None:
        self.generate(model, "", "", context_length, 0.0, 1)

    def model_info(self, model: str) -> dict[str, Any]:
        return self._request("/api/show", {"name": model})

    def model_size_gb(self, model: str) -> float:
        try:
            info = self.model_info(model)
            size = info.get("size", 0)
            if size:
                return round(size / (1024**3), 2)
        except (OSError, urllib.error.URLError, ValueError):
            pass
        return 0.0


class RuntimeRegistry:
    def __init__(self, runtimes: tuple[RuntimeConfig, ...]) -> None:
        self.runtimes = {runtime.key: runtime for runtime in runtimes}
        self.clients = {
            runtime.key: OllamaClient(runtime.endpoint) for runtime in runtimes
        }
        self._model_sizes: dict[tuple[str, str], float] = {}

    def runtime(self, key: str) -> RuntimeConfig:
        return self.runtimes[key]

    def client(self, key: str) -> OllamaClient:
        return self.clients[key]

    def model_size_gb(self, runtime_key: str, model: str) -> float:
        key = (runtime_key, model)
        if key not in self._model_sizes:
            self._model_sizes[key] = self.clients[runtime_key].model_size_gb(model)
        return self._model_sizes[key]


def load_settings(path: Path) -> Settings:
    with path.open("rb") as config_file:
        raw = tomllib.load(config_file)

    runtime = raw["runtime"]
    runtime_entries = raw["engines"]
    runtimes = tuple(
        RuntimeConfig(
            key=key,
            label=str(entry["label"]),
            endpoint=os.getenv(str(entry.get("environment", "")), str(entry["endpoint"])),
        )
        for key, entry in runtime_entries.items()
    )
    runtime_keys = {entry.key for entry in runtimes}
    debaters = tuple(Debater(**entry) for entry in raw["debaters"])
    judge = Debater(**raw["judge"])
    if len(debaters) < 2:
        raise ValueError("The debate requires at least two [[debaters]] entries.")
    participants = (*debaters, judge)
    participant_ids = {participant.participant_id for participant in participants}
    if len(participant_ids) != len(participants):
        raise ValueError("Participant IDs must be unique.")
    unknown_runtimes = {participant.runtime for participant in participants} - runtime_keys
    if unknown_runtimes:
        raise ValueError(f"Unknown participant runtimes: {', '.join(sorted(unknown_runtimes))}")

    return Settings(
        runtimes=runtimes,
        rounds=int(runtime["rounds"]),
        context_length=int(runtime["context_length"]),
        max_tokens=int(runtime.get("max_tokens", 512)),
        thinking=runtime.get("thinking"),
        temperature=float(runtime["temperature"]),
        debaters=debaters,
        judge=judge,
    )


def format_transcript(transcript: list[tuple[str, str]]) -> str:
    return "\n\n".join(f"### {speaker}\n{text}" for speaker, text in transcript)


def debate_events(
    settings: Settings,
    topic: str,
    audience_rebuttal: str | None = None,
    continue_from_verdict: bool = False,
    transcript: list[dict[str, str]] | None = None,
    verdict: str | None = None,
) -> Iterator[dict[str, Any]]:
    registry = RuntimeRegistry(settings.runtimes)
    participants = (*settings.debaters, settings.judge)
    model_assignments = tuple(
        dict.fromkeys((participant.runtime, participant.model) for participant in participants)
    )
    yield {"type": "status", "message": f"Preloading {len(model_assignments)} model assignments"}
    for runtime_key, model in model_assignments:
        runtime = registry.runtime(runtime_key)
        yield {
            "type": "preload",
            "model": model,
            "runtime": runtime.key,
            "runtime_label": runtime.label,
        }
        try:
            registry.client(runtime_key).preload(model, settings.context_length)
        except RuntimeError as error:
            raise RuntimeError(f"{runtime.label} runtime failed while loading {model}: {error}") from error

    transcript_list: list[tuple[str, str]] = []
    if continue_from_verdict and transcript:
        transcript_list = [(entry["speaker"], entry["text"]) for entry in transcript if isinstance(entry, dict)]
        yield {"type": "status", "message": "Continuing debate from audience rebuttal"}
    established_arguments: dict[str, str] = {}
    for debater in settings.debaters:
        prior_statements = [
            text for speaker, text in transcript_list
            if speaker == debater.name and text.strip()
        ]
        if prior_statements:
            established_arguments[debater.participant_id] = prior_statements[-1]
    round_plan = (
        ((1, "rebuttal"),)
        if continue_from_verdict
        else tuple(
            (round_number, "opening" if round_number == 1 else "rebuttal")
            for round_number in range(1, settings.rounds + 1)
        )
    )
    for round_number, phase in round_plan:
        displayed_rounds = 1 if continue_from_verdict else settings.rounds
        yield {
            "type": "round",
            "round": round_number,
            "rounds": displayed_rounds,
            "phase": phase,
        }
        for debater in settings.debaters:
            runtime = registry.runtime(debater.runtime)
            history = format_transcript(transcript_list) or "No previous arguments."
            established_argument = established_arguments.get(debater.participant_id)
            continuity_section = (
                "\n\nYour established position from your earlier turn:\n"
                f"{established_argument}\n\n"
                "Maintain that established conclusion. Do not reverse, soften into a generic "
                "compromise, or restart the argument. Build it forward: add a new mechanism, "
                "piece of evidence, consequence, or limiting condition, then directly answer "
                "the strongest opposing claim. If an opponent exposed a real weakness, refine "
                "the reasoning while keeping the same core stance."
                if established_argument else ""
            )
            stance_instruction = (
                "Continue from your established stance and deepen it. "
                if established_argument else
                "Decide your stance independently from the question and available reasoning. "
                "Do not assume you must support, oppose, or compromise. "
            )
            rebuttal_section = ""
            if audience_rebuttal:
                if continue_from_verdict:
                    rebuttal_section = (
                        f"\nAn audience member has challenged the judge's verdict with this rebuttal:\n{audience_rebuttal}\n"
                        "Revisit your earlier argument in light of this challenge and the verdict. "
                        "State whether it changes your position and why."
                    )
                else:
                    rebuttal_section = (
                        f"\nAn audience member has offered this rebuttal:\n{audience_rebuttal}\n"
                        "Address it directly if it changes your conclusion, or explain why it does not."
                    )
            if continue_from_verdict and verdict:
                rebuttal_section += f"\n\nJudge's prior verdict:\n{verdict}"
            prompt = (
                f"Debate topic: {topic}\n"
                f"Your analytical lens: {debater.position}\n"
                f"This is the {phase} phase, round {round_number} of {displayed_rounds}.\n\n"
                f"Debate so far:\n{history}{rebuttal_section}{continuity_section}\n\n"
                f"{stance_instruction}State the conclusion "
                "you actually reach, give a concise argument, and address the strongest prior "
                "point without pretending to be another participant. Use at most 100 words "
                "and finish your last sentence within that limit.\n\n"
                + (
                    "This is your rebuttal: directly identify and answer at least one specific "
                    "claim made by another debater. Do not merely repeat your opening.\n\n"
                    if phase == "rebuttal" else
                    "This is your opening statement: establish your position and strongest reason.\n\n"
                )
                +
                "After your argument, append a short structured self-report on its own line in this exact format:\n"
                "[REPORT] Name: <name> | Model: <model> | Speed: <tokens-per-second> tok/s | Size: <size-gb> GB"
            )
            yield {
                "type": "turn_start",
                "speaker": debater.name,
                "participant_id": debater.participant_id,
                "model": debater.model,
                "runtime": runtime.key,
                "runtime_label": runtime.label,
                "round": round_number,
            }
            response_parts: list[str] = []
            final_metrics: dict[str, Any] = {}
            try:
                for chunk in registry.client(debater.runtime).generate_stream(
                    debater.model,
                    debater.system,
                    prompt,
                    settings.context_length,
                    settings.temperature,
                    settings.max_tokens,
                    settings.thinking,
                ):
                    text = str(chunk.get("response", ""))
                    if text:
                        response_parts.append(text)
                        yield {"type": "turn_delta", "text": text}
                    if chunk.get("done"):
                        final_metrics = chunk
            except RuntimeError:
                # Preserve any partial response and continue the proceedings.
                # One failed compressed model must not suppress later rebuttals
                # or prevent the judge from receiving the remaining transcript.
                if not response_parts:
                    response_parts.append(
                        f"{debater.name} could not complete this turn before the runtime deadline."
                    )
            raw_response = "".join(response_parts).strip()
            tokens = int(final_metrics.get("eval_count", 0))
            tokens_per_second = _tokens_per_second(final_metrics)
            size_gb = registry.model_size_gb(debater.runtime, debater.model)
            response = _clean_model_response(raw_response)
            transcript_list.append((debater.name, response))
            if phase == "opening" and response:
                established_arguments[debater.participant_id] = response
            yield {
                "type": "turn_end",
                "speaker": debater.name,
                "participant_id": debater.participant_id,
                "model": debater.model,
                "runtime": runtime.key,
                "runtime_label": runtime.label,
                "text": response,
                "round": round_number,
                "tokens": tokens,
                "tokens_per_second": tokens_per_second,
                "size_gb": size_gb,
                "report": _build_self_report(debater.name, debater.model, tokens_per_second, size_gb),
            }

    judge_prompt = (
        f"Debate topic: {topic}\n\n{format_transcript(transcript_list)}\n\n"
        "Evaluate accuracy, reasoning, rebuttals, and uncertainty. Name the strongest "
        "participant, explain why, and give a balanced final answer to the topic in at "
        "most 65 words. Output only the verdict as plain prose. Do not reproduce model "
        "reports, names of model files, speeds, sizes, headings, or bracketed metadata. "
        "Finish your last sentence within the limit."
    )
    judge_runtime = registry.runtime(settings.judge.runtime)
    yield {
        "type": "verdict_start",
        "speaker": settings.judge.name,
        "participant_id": settings.judge.participant_id,
        "model": settings.judge.model,
        "runtime": judge_runtime.key,
        "runtime_label": judge_runtime.label,
    }
    verdict_parts: list[str] = []
    final_metrics = {}
    try:
        for chunk in registry.client(settings.judge.runtime).generate_stream(
            settings.judge.model,
            settings.judge.system,
            judge_prompt,
            settings.context_length,
            0.2,
            max(settings.max_tokens, 192),
            settings.thinking,
        ):
            text = str(chunk.get("response", ""))
            if text:
                verdict_parts.append(text)
                yield {"type": "turn_delta", "text": text}
            if chunk.get("done"):
                final_metrics = chunk
    except RuntimeError:
        if not verdict_parts:
            verdict_parts.append(
                "The judge could not complete the verdict before the runtime deadline; "
                "the completed debate transcript remains available."
            )
    verdict = _clean_model_response("".join(verdict_parts).strip())
    yield {
        "type": "verdict",
        "speaker": settings.judge.name,
        "participant_id": settings.judge.participant_id,
        "model": settings.judge.model,
        "runtime": judge_runtime.key,
        "runtime_label": judge_runtime.label,
        "text": verdict,
        "tokens": int(final_metrics.get("eval_count", 0)),
        "tokens_per_second": _tokens_per_second(final_metrics),
    }
    yield {"type": "complete"}


def _tokens_per_second(metrics: dict[str, Any]) -> float:
    duration = int(metrics.get("eval_duration", 0))
    return round(int(metrics.get("eval_count", 0)) / (duration / 1e9), 1) if duration else 0.0


def _strip_self_report(text: str) -> str:
    lines = text.splitlines()
    metadata_prefixes = ("name:", "model:", "speed:", "size:")
    cleaned = []
    for line in lines:
        normalized = line.strip().strip("*_ ").lower()
        if "[report]" in normalized or normalized.startswith(metadata_prefixes):
            continue
        cleaned.append(line)
    return "\n".join(cleaned).strip()


def _clean_model_response(text: str) -> str:
    cleaned = _strip_self_report(text)
    # Low-bit degeneration can repeat a word or a short phrase indefinitely.
    # Collapse only three-or-more consecutive copies so legitimate emphasis
    # and ordinary repeated terms remain untouched.
    cleaned = re.sub(
        r"\b([\w'-]+)(?:\s+\1\b){2,}",
        r"\1",
        cleaned,
        flags=re.IGNORECASE,
    )
    cleaned = re.sub(
        r"\b((?:[\w'-]+\s+){1,3}[\w'-]+)(?:[\s,;:.-]+\1){2,}\b",
        r"\1",
        cleaned,
        flags=re.IGNORECASE,
    )
    return cleaned.strip()


def _build_self_report(name: str, model: str, tokens_per_second: float, size_gb: float) -> str:
    return f"[REPORT] Name: {name} | Model: {model} | Speed: {tokens_per_second} tok/s | Size: {size_gb} GB"


def run_debate(settings: Settings, topic: str) -> str:
    verdict = ""
    for event in debate_events(settings, topic):
        event_type = event["type"]
        if event_type == "status":
            print(f"{event['message']} (keep_alive=-1)...")
        elif event_type == "preload":
            print(f"  {event['model']}")
        elif event_type == "round":
            print(f"\nRound {event['round']}/{event['rounds']}")
        elif event_type in {"turn_end", "verdict"}:
            print(f"\n[{event['speaker']} / {event['model']}]\n{event['text']}")
            if event_type == "verdict":
                verdict = str(event["text"])
    return verdict


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description="Run a local Windows-versus-WSL AI debate.")
    parser.add_argument("topic", nargs="+", help="The proposition or question to debate")
    parser.add_argument(
        "--config",
        type=Path,
        default=Path("config/debate.toml"),
        help="Path to the debate configuration",
    )
    return parser


def main() -> int:
    args = build_parser().parse_args()
    try:
        settings = load_settings(args.config)
        run_debate(settings, " ".join(args.topic))
    except (KeyError, OSError, RuntimeError, ValueError) as error:
        print(f"error: {error}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
