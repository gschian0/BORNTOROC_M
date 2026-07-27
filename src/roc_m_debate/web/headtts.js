import { HeadTTS } from "/headtts/modules/headtts.mjs";

let engine = null;
let connection = null;
let activeVoice = null;

async function ensureConnected(onStatus) {
  if (engine) return connection;
  const audioCtx = window.talkingAvatars?.audioContext("windows-debater");
  if (!audioCtx) throw new Error("The 3D avatar is not ready yet.");

  engine = new HeadTTS({
    endpoints: ["webgpu", "wasm"],
    audioCtx,
    workerModule: "/headtts/modules/worker-tts.mjs",
    dictionaryURL: "/headtts/dictionaries",
    languages: ["en-us"],
    defaultLanguage: "en-us",
    defaultVoice: "af_bella",
    defaultAudioEncoding: "wav",
  });
  engine.onerror = (error) => console.error("HeadTTS error", error);
  connection = engine.connect(
    null,
    (event) => {
      const percent = event.lengthComputable && event.total
        ? ` ${Math.round(event.loaded / event.total * 100)}%`
        : "";
      onStatus(`Loading local speech model${percent}`);
    },
  );
  await connection;
  return connection;
}

async function speak(text, { participantId, voice, speed, onStatus }) {
  await ensureConnected(onStatus);
  if (voice !== activeVoice) {
    onStatus(`Loading voice ${voice}`);
    await engine.setup({
      voice,
      language: "en-us",
      speed,
      audioEncoding: "wav",
    });
    activeVoice = voice;
  } else {
    await engine.setup({ speed });
  }

  onStatus("Generating local speech and visemes");
  const messages = await engine.synthesize({ input: text });
  const audioMessages = messages.filter(
    (message) => message.type === "audio" && message.data?.audio,
  );
  if (!audioMessages.length) {
    const failure = messages.find((message) => message.type === "error");
    throw new Error(failure?.data?.error || "HeadTTS did not return audio.");
  }
  window.talkingAvatars.speakHeadTts(participantId, audioMessages);
  return audioMessages.reduce(
    (duration, message) => duration + Number(message.data.audio?.duration || 0),
    0,
  );
}

function stop() {
  engine?.clear();
}

window.headTTS = { speak, stop };
