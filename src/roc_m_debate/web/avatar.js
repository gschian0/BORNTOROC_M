import { TalkingHead } from "talkinghead";
import "./sketch-background.js";

const avatarConfigs = {
  "windows-debater": { container: "avatar-windows", status: "avatar-windows-status", dot: "avatar-windows-dot", url: "/talkinghead/avatars/avaturn.glb", body: "F", light: 0xff8fcf },
  "wsl-debater": { container: "avatar-wsl", status: "avatar-wsl-status", dot: "avatar-wsl-dot", url: "/talkinghead/avatars/avatarsdk.glb", body: "M", light: 0x65ddff },
  "glm-debater": { container: "avatar-glm", status: "avatar-glm-status", dot: "avatar-glm-dot", url: "/talkinghead/avatars/avatarsdk.glb", body: "M", light: 0xffb347 },
  "robot-judge": { container: "avatar-judge", status: "avatar-judge-status", dot: "avatar-judge-dot", url: "/talkinghead/avatars/avaturn.glb", body: "F", light: 0xc49cff },
};
const heads = new Map();
const nativeMouthTimers = new Map();
const nativeSpeechLoops = new Map();

function setStatus(participantId, message, state = "") {
  const config = avatarConfigs[participantId];
  document.querySelector(`#${config.status}`).textContent = message;
  document.querySelector(`#${config.dot}`).className = `status-dot ${state}`.trim();
  document.querySelector(`[data-participant="${participantId}"]`).dataset.state = state;
}

function buildWordTimings(text, durationMs) {
  const words = text
    .replace(/[*#_`]/g, "")
    .match(/[\p{L}\p{N}'’-]+|[.,!?;:]/gu) || [];
  const weights = words.map((word) => /[.,!?;:]/.test(word) ? 2.2 : Math.max(1, word.length));
  const totalWeight = weights.reduce((sum, weight) => sum + weight, 0) || 1;
  const usableDuration = Math.max(100, durationMs - 150);
  let cursor = 0;
  const wtimes = [];
  const wdurations = [];
  for (const weight of weights) {
    const wordDuration = Math.max(55, usableDuration * weight / totalWeight);
    wtimes.push(Math.round(cursor));
    wdurations.push(Math.round(wordDuration));
    cursor += wordDuration;
  }
  return { words, wtimes, wdurations };
}

async function speakAudio(participantId, arrayBuffer, text) {
  const head = heads.get(participantId);
  if (!head) throw new Error("The selected 3D avatar is not ready yet.");
  stop(participantId);
  const audio = await head.audioCtx.decodeAudioData(arrayBuffer.slice(0));
  const timings = buildWordTimings(text, audio.duration * 1000);
  head.speakAudio({ audio, ...timings }, { lipsyncLang: "en" });
  setStatus(participantId, "Speaking with lip-sync", "speaking");
  return audio.duration;
}

async function speakHeadTts(participantId, messages) {
  const head = heads.get(participantId);
  if (!head) throw new Error("The selected 3D avatar is not ready yet.");
  stop(participantId);
  for (const message of messages) {
    if (message.type === "audio" && message.data?.audio) {
      const data = { ...message.data };
      let audio = data.audio;
      if (!(audio instanceof AudioBuffer)) {
        const buffer = audio instanceof ArrayBuffer ? audio : audio?.buffer;
        audio = await head.audioCtx.decodeAudioData(buffer.slice(0));
      }
      console.log("HeadTTS audio buffer", {
        duration: audio.duration,
        sampleRate: audio.sampleRate,
        channels: audio.numberOfChannels,
        length: audio.length,
        rms: Math.sqrt(
          Array.from({ length: audio.numberOfChannels }, (_, c) => {
            const ch = audio.getChannelData(c);
            let sum = 0;
            for (let i = 0; i < ch.length; i++) sum += ch[i] * ch[i];
            return sum / ch.length;
          }).reduce((a, b) => a + b, 0) / audio.numberOfChannels,
        ),
      });
      data.audio = audio;
      head.speakAudio(data, { lipsyncLang: "en" });
    }
  }
  setStatus(participantId, "Speaking with local lip-sync", "speaking");
}

function startNativeSpeech(participantId) {
  const head = heads.get(participantId);
  if (!head) return;
  stopNativeSpeech(participantId);
  setStatus(participantId, "Speaking with system voice", "speaking");
}

function setMouthOpen(head, jawValue, mouthValue) {
  if (!head?.mtAvatar) return;
  const jaw = head.mtAvatar.jawOpen;
  const mouth = head.mtAvatar.mouthOpen;
  if (jaw) {
    jaw.value = jawValue;
    jaw.applied = jawValue;
    for (let i = 0; i < jaw.ms.length; i++) jaw.ms[i][jaw.is[i]] = jawValue;
    jaw.needsUpdate = true;
  }
  if (mouth) {
    mouth.value = mouthValue;
    mouth.applied = mouthValue;
    for (let i = 0; i < mouth.ms.length; i++) mouth.ms[i][mouth.is[i]] = mouthValue;
    mouth.needsUpdate = true;
  }
}

function closeMouth(head) {
  if (!head?.mtAvatar) return;
  setMouthOpen(head, 0, 0);
}

function pulseNativeSpeech(participantId) {
  const head = heads.get(participantId);
  if (!head) return;
  const existing = nativeMouthTimers.get(participantId);
  if (existing) window.clearTimeout(existing);
  setMouthOpen(head, 0.12, 0.07);
  const timer = window.setTimeout(() => {
    closeMouth(head);
    nativeMouthTimers.delete(participantId);
  }, 140);
  nativeMouthTimers.set(participantId, timer);
}

function startNativeSpeechLoop(participantId) {
  const head = heads.get(participantId);
  if (!head) return;
  stopNativeSpeech(participantId);
  stopNativeSpeechLoop(participantId);
  const loop = () => {
    if (!nativeSpeechLoops.has(participantId)) return;
    pulseNativeSpeech(participantId);
    const nextTimer = window.setTimeout(loop, 300);
    nativeSpeechLoops.set(participantId, nextTimer);
  };
  nativeSpeechLoops.set(participantId, window.setTimeout(loop, 0));
}

function stopNativeSpeechLoop(participantId) {
  const loopTimer = nativeSpeechLoops.get(participantId);
  if (loopTimer) window.clearTimeout(loopTimer);
  nativeSpeechLoops.delete(participantId);
}

function closeNativeSpeech(participantId) {
  const head = heads.get(participantId);
  if (!head) return;
  const timer = nativeMouthTimers.get(participantId);
  if (timer) window.clearTimeout(timer);
  nativeMouthTimers.delete(participantId);
  closeMouth(head);
}

function stopNativeSpeech(participantId) {
  const head = heads.get(participantId);
  const timer = nativeMouthTimers.get(participantId);
  if (timer) window.clearTimeout(timer);
  nativeMouthTimers.delete(participantId);
  closeMouth(head);
}

function stop(participantId) {
  const head = heads.get(participantId);
  stopNativeSpeech(participantId);
  stopNativeSpeechLoop(participantId);
  head?.streamStop?.();
  head?.stopSpeaking?.();
  setStatus(participantId, head ? "Ready" : "Loading avatar", head ? "online" : "");
}

function stopAll() {
  Object.keys(avatarConfigs).forEach(stop);
}

function setGenerating(participantId, generating) {
  setStatus(participantId, generating ? "Generating" : "Ready", generating ? "generating" : "online");
}

async function resumeAudio() {
  for (const head of heads.values()) {
    const ctx = head?.audioCtx;
    if (ctx && ctx.state === "suspended") {
      try {
        await ctx.resume();
      } catch (error) {
        console.warn("Could not resume avatar audio context", error);
      }
    }
  }
}

window.talkingAvatars = {
  ready: (participantId) => heads.has(participantId),
  audioContext: (participantId) => heads.get(participantId)?.audioCtx || null,
  speakAudio,
  speakHeadTts,
  startNativeSpeech,
  startNativeSpeechLoop,
  pulseNativeSpeech,
  closeNativeSpeech,
  stopNativeSpeech,
  stopNativeSpeechLoop,
  stop,
  stopAll,
  setGenerating,
  resumeAudio,
  setError: (participantId, message) => setStatus(participantId, message, "error"),
  getHead: (participantId) => heads.get(participantId) || null,
};

for (const [participantId, config] of Object.entries(avatarConfigs)) {
  try {
    const head = new TalkingHead(document.querySelector(`#${config.container}`), {
      lipsyncModules: ["en"],
      lipsyncLang: "en",
      cameraView: "upper",
      cameraDistance: 0.8,
      cameraY: 0.04,
      cameraRotateEnable: false,
      cameraPanEnable: false,
      cameraZoomEnable: false,
      modelFPS: 24,
      modelPixelRatio: Math.min(window.devicePixelRatio || 1, 1.25),
      lightAmbientIntensity: 2,
      lightDirectColor: config.light,
      lightDirectIntensity: 24,
      lightSpotColor: config.light,
      lightSpotIntensity: 7,
      pcmSampleRate: 48000,
    });
    await head.showAvatar({
      url: config.url,
      body: config.body,
      avatarMood: "neutral",
      lipsyncLang: "en",
      baseline: { headRotateX: -0.05, eyeBlinkLeft: 0.1, eyeBlinkRight: 0.1 },
    }, null, (gltf) => {
      if (participantId === "glm-debater") {
        gltf.scene.traverse((obj) => {
          if (!obj.isMesh || !obj.material) return;
          const materials = Array.isArray(obj.material) ? obj.material : [obj.material];
          materials.forEach((mat) => {
            const name = mat.name?.toLowerCase?.() || "";
            if (/hair|beard|brow/.test(name)) {
              mat.color?.setHex(0x4b2a18);
              mat.emissive?.setHex(0x100704);
            } else if (/skin|face|body|head/.test(name)) {
              mat.color?.setHex(0x70452f);
              mat.emissive?.setHex(0x130a06);
            } else if (/cloth|shirt|top|outfit|jacket/.test(name)) {
              mat.color?.setHex(0x23463f);
              mat.emissive?.setHex(0x06100d);
            }
            mat.needsUpdate = true;
          });
        });
      }
      if (participantId === "robot-judge") {
        gltf.scene.traverse((obj) => {
          if (obj.isMesh && obj.material) {
            const materials = Array.isArray(obj.material) ? obj.material : [obj.material];
            materials.forEach((mat) => {
              if (mat.name && /hair|beard|brow|lash/i.test(mat.name)) {
                mat.color.setHex(0xffd700);
                mat.emissive.setHex(0x332200);
              } else if (mat.name && /skin|face|body|head/i.test(mat.name)) {
                mat.color.setHex(0x5c3a21);
                mat.emissive.setHex(0x1a0f08);
              }
            });
          }
        });
      }
    });
    heads.set(participantId, head);
    setStatus(participantId, "Ready", "online");
  } catch (error) {
    console.error(`TalkingHead initialization failed for ${participantId}`, error);
    setStatus(participantId, "Avatar unavailable", "error");
  }
}
