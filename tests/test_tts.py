import base64
import os
import tempfile
import unittest
from unittest.mock import patch

from roc_m_debate.tts import LocalTTS


class LocalTTSTests(unittest.TestCase):
    def setUp(self) -> None:
        self.temporary_directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary_directory.cleanup)
        self.environment = patch.dict(
            os.environ, {"XDG_DATA_HOME": self.temporary_directory.name}
        )
        self.environment.start()
        self.addCleanup(self.environment.stop)
        self.tts = LocalTTS()

    def test_saves_local_wav_profile(self) -> None:
        wav = b"RIFF" + (b"\0" * 4) + b"WAVEfmt "
        encoded = base64.b64encode(wav).decode("ascii")

        self.tts.save_profile("Analyst Voice", "A reference sentence.", f"data:audio/wav;base64,{encoded}", True)

        self.assertEqual(["Analyst Voice"], self.tts.list_profiles())
        self.assertTrue((self.tts.profile_dir / "Analyst Voice.wav").is_file())

    def test_rejects_non_wav_reference(self) -> None:
        encoded = base64.b64encode(b"not a wave file").decode("ascii")

        with self.assertRaisesRegex(ValueError, "valid WAV, WebM, Ogg, or MP3"):
            self.tts.save_profile("Invalid", "Transcript", f"data:audio/wav;base64,{encoded}", True)

    def test_requires_speaker_authorization(self) -> None:
        wav = b"RIFF" + (b"\0" * 4) + b"WAVEfmt "
        encoded = base64.b64encode(wav).decode("ascii")

        with self.assertRaisesRegex(ValueError, "authorized"):
            self.tts.save_profile("No Consent", "Transcript", f"data:audio/wav;base64,{encoded}", False)


if __name__ == "__main__":
    unittest.main()