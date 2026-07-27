from __future__ import annotations

import base64
import json
import os
import re
import tempfile
import threading
from pathlib import Path
from typing import Any


MAX_REFERENCE_BYTES = 15 * 1024 * 1024
PROFILE_NAME = re.compile(r"^[A-Za-z0-9][A-Za-z0-9 _-]{0,39}$")
AUDIO_FORMATS = {
    "audio/wav": (".wav", lambda audio: audio[:4] == b"RIFF" and audio[8:12] == b"WAVE"),
    "audio/webm": (".webm", lambda audio: audio[:4] == b"\x1aE\xdf\xa3"),
    "audio/ogg": (".ogg", lambda audio: audio[:4] == b"OggS"),
    "audio/mpeg": (".mp3", lambda audio: audio[:3] == b"ID3" or audio[:2] in {b"\xff\xfb", b"\xff\xf3", b"\xff\xf2"}),
}


class LocalTTS:
    def __init__(self) -> None:
        data_root = Path(os.getenv("XDG_DATA_HOME", Path.home() / ".local" / "share"))
        self.profile_dir = data_root / "roc-m-debate" / "voices"
        self.profile_dir.mkdir(parents=True, exist_ok=True)
        self._model: Any = None
        self._lock = threading.Lock()

    def status(self) -> dict[str, Any]:
        return {
            "engine": "native",
            "installed": True,
            "profiles": self.list_profiles(),
        }

    def list_profiles(self) -> list[str]:
        return sorted(path.stem for path in self.profile_dir.glob("*.json"))

    def save_profile(
        self, name: str, transcript: str, audio_data: str, authorized: bool
    ) -> None:
        if not authorized:
            raise ValueError("Confirm that the speaker authorized this voice clone.")
        if not PROFILE_NAME.fullmatch(name):
            raise ValueError("Voice names may contain letters, numbers, spaces, dashes, and underscores.")
        transcript = transcript.strip()
        if not transcript:
            raise ValueError("Enter the exact transcript spoken in the reference clip.")
        try:
            header, encoded = audio_data.split(",", 1)
            media_type = header.removeprefix("data:").split(";", 1)[0].lower()
            audio = base64.b64decode(encoded, validate=True)
        except (ValueError, TypeError) as error:
            raise ValueError("The reference audio is not valid base64 data.") from error
        if not audio or len(audio) > MAX_REFERENCE_BYTES:
            raise ValueError("Reference audio must be between 1 byte and 15 MB.")
        audio_format = AUDIO_FORMATS.get(media_type)
        if len(audio) < 12 or audio_format is None or not audio_format[1](audio):
            raise ValueError("Reference audio must be a valid WAV, WebM, Ogg, or MP3 file.")

        audio_path = self.profile_dir / f"{name}{audio_format[0]}"
        metadata_path = self.profile_dir / f"{name}.json"
        audio_path.write_bytes(audio)
        metadata_path.write_text(
            json.dumps({"name": name, "transcript": transcript, "audio": audio_path.name}),
            encoding="utf-8",
        )

    def synthesize(self, profile_name: str, text: str, speed: float) -> bytes:
        text = text.strip()
        if not text:
            raise ValueError("Speech text cannot be empty.")
        if len(text) > 5000:
            raise ValueError("Speech text is limited to 5,000 characters per turn.")
        metadata_path = self.profile_dir / f"{profile_name}.json"
        try:
            profile = json.loads(metadata_path.read_text(encoding="utf-8"))
        except OSError as error:
            raise ValueError(f"Unknown cloned voice: {profile_name}") from error

        with self._lock:
            model = self._load_model()
            with tempfile.NamedTemporaryFile(suffix=".wav", delete=False) as output:
                output_path = Path(output.name)
            try:
                model.infer(
                    ref_file=str(self.profile_dir / profile["audio"]),
                    ref_text=profile["transcript"],
                    gen_text=text,
                    speed=max(0.7, min(speed, 1.4)),
                    file_wave=str(output_path),
                    seed=None,
                )
                return output_path.read_bytes()
            finally:
                output_path.unlink(missing_ok=True)

    def _load_model(self) -> Any:
        if self._model is None:
            try:
                from f5_tts.api import F5TTS
            except ImportError as error:
                raise RuntimeError(
                    "F5-TTS is not installed. Run: uv sync --extra neural-tts"
                ) from error
            self._model = F5TTS(device=os.getenv("ROC_M_TTS_DEVICE", "cpu"))
        return self._model