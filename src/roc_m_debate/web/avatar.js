import { TalkingHead } from "talkinghead";
import "./sketch-background.js";

const avatarConfigs = {
  "windows-debater": { container: "avatar-windows", status: "avatar-windows-status", dot: "avatar-windows-dot", url: "/talkinghead/avatars/avaturn.glb", body: "F", light: 0xff8fcf },
  "wsl-debater": { container: "avatar-wsl", status: "avatar-wsl-status", dot: "avatar-wsl-dot", url: "/talkinghead/avatars/avatarsdk.glb", body: "M", light: 0x65ddff },
  "glm-debater": { container: "avatar-glm", status: "avatar-glm-status", dot: "avatar-glm-dot", url: "/talkinghead/avatars/avatarsdk.glb", body: "M", light: 0xffb347 },
  "robot-judge": { container: "avatar-judge", status: "avatar-judge-status", dot: "avatar-judge-dot", url: "/talkinghead/avatars/avaturn.glb", body: "F", light: 0xc49cff },
};
const heads = new Map();
const quantMode = localStorage.getItem("roc-m-quant-mode")
  || (localStorage.getItem("roc-m-low-bit-mode") === "true" ? "low-bit" : "standard");
const lowBitMode = quantMode !== "standard";
document.body.classList.toggle("low-bit-mode", lowBitMode);
const nativeMouthTimers = new Map();
const nativeSpeechLoops = new Map();
const audioEnvelopeFrames = new Map();
const volumeLipSyncFrames = new Map();
const lowBitNoiseBones = new Map();
const lowBitNoiseState = new Map();

class MoreauEngine {
  constructor({ compressed = false } = {}) {
    this.compressed = compressed;
    this.breathingBones = new Map();
    this.breathingState = new Map();
    this.idleBones = new Map();
    this.idleState = new Map();
    this.avatarHeads = new Map();
    this.microExpressionState = new Map();
  }

  articulate(head, jawValue, mouthValue) {
    if (!head?.mtAvatar) return;
    for (const [morph, value] of [
      [head.mtAvatar.jawOpen, jawValue],
      [head.mtAvatar.mouthOpen, mouthValue],
    ]) {
      if (!morph) continue;
      morph.value = value;
      morph.applied = value;
      for (let index = 0; index < morph.ms.length; index += 1) {
        morph.ms[index][morph.is[index]] = value;
      }
      morph.needsUpdate = true;
    }
  }

  express(head, text) {
    if (!head || !text) return;
    const emotion = inferTextEmotion(text);
    const shapes = {
      hopeful: { mouthSmile: 0.22, browInnerUp: 0.12, eyeSquintLeft: 0.08, eyeSquintRight: 0.08 },
      concerned: { browInnerUp: 0.24, eyeWideLeft: 0.1, eyeWideRight: 0.1, mouthPressLeft: 0.12, mouthPressRight: 0.12 },
      determined: { browDownLeft: 0.2, browDownRight: 0.2, eyeSquintLeft: 0.08, eyeSquintRight: 0.08, mouthPressLeft: 0.14, mouthPressRight: 0.14 },
      somber: { browInnerUp: 0.2, mouthFrownLeft: 0.18, mouthFrownRight: 0.18, eyesLookDown: 0.08 },
      skeptical: { browDownLeft: 0.12, browOuterUpRight: 0.16, eyeSquintLeft: 0.12, mouthPressLeft: 0.1 },
    };
    this.resetExpression(head);
    for (const [shape, value] of Object.entries(shapes[emotion.name] || {})) {
      head.setFixedValue?.(shape, value * emotion.intensity);
    }
  }

  resetExpression(head) {
    for (const shape of [
      "mouthSmile", "mouthFrownLeft", "mouthFrownRight", "mouthPressLeft",
      "mouthPressRight", "browInnerUp", "browDownLeft", "browDownRight",
      "browOuterUpRight", "eyeSquintLeft", "eyeSquintRight", "eyeWideLeft",
      "eyeWideRight", "eyesLookDown",
    ]) {
      head?.setFixedValue?.(shape, null);
    }
  }

  awaken(participantId, chestBone, headBone = null, avatarHead = null) {
    if (chestBone) this.breathingBones.set(participantId, chestBone);
    if (headBone) this.idleBones.set(participantId, headBone);
    if (avatarHead) this.avatarHeads.set(participantId, avatarHead);
    this.breathingState.set(participantId, {
      y: 0,
      z: 0,
      phase: Math.random() * Math.PI * 2,
      seed: [...participantId].reduce((sum, char) => sum + char.charCodeAt(0), 0),
      bornAt: performance.now(),
    });
    this.idleState.set(participantId, { x: 0, y: 0, z: 0 });
    this.microExpressionState.set(participantId, {
      count: 0,
      nextAt: performance.now() + 1400 + Math.random() * 2200,
    });
  }

  breathe(now) {
    for (const [participantId, bone] of this.breathingBones) {
      const state = this.breathingState.get(participantId);
      if (!state) continue;
      bone.position.y -= state.y;
      bone.position.z -= state.z;

      const age = now - state.bornAt;
      const speaking = document.querySelector(`[data-participant="${participantId}"]`)?.dataset.state === "speaking";
      const cycle = now / (speaking ? 2400 : 3900) + state.phase;
      // Three-wave life signal: respiration gives the main motion, its second
      // harmonic keeps the chest from looking mechanical, and a very small
      // pulse supplies persistent living micro-motion.
      const respiration = (Math.sin(cycle) + 1) / 2;
      const harmonic = Math.sin(cycle * 2 + state.phase * 0.37) * 0.09;
      const lifePulse = Math.sin(now / 760 + state.seed) * 0.025;
      const ordinaryBreath = Math.max(0, Math.min(1, respiration + harmonic + lifePulse));

      // First Breath: begin in stillness, receive one deliberate breath, then
      // settle into an individual rhythm. This uses the shared creation-myth
      // motif of breath animating form without depicting one specific faith.
      const stillnessMs = 420;
      const firstBreathMs = 2200;
      let inhale = ordinaryBreath;
      if (age < stillnessMs) {
        inhale = 0;
      } else if (age < stillnessMs + firstBreathMs) {
        inhale = Math.sin(((age - stillnessMs) / firstBreathMs) * Math.PI);
      } else if (age < stillnessMs + firstBreathMs + 1200) {
        const blend = (age - stillnessMs - firstBreathMs) / 1200;
        inhale = ordinaryBreath * blend;
      }

      const breathNoise = this.compressed
        ? hashNoise(state.seed + Math.floor(now / 260)) * (speaking ? 0.0012 : 0.00065)
        : 0;
      state.y = Math.max(0, inhale * (speaking ? 0.006 : 0.0035) + breathNoise);
      state.z = Math.max(0, inhale * (speaking ? 0.0045 : 0.0025) + breathNoise * 0.72);
      bone.position.y += state.y;
      bone.position.z += state.z;
    }

    const profiles = {
      "windows-debater": { speed: 5100, x: 0.003, y: 0.009, z: 0.004, phase: 0.2 },
      "glm-debater": { speed: 6900, x: 0.007, y: 0.006, z: 0.003, phase: 1.7 },
      "wsl-debater": { speed: 4300, x: 0.004, y: 0.01, z: 0.013, phase: 3.1 },
      "robot-judge": { speed: 8200, x: 0.002, y: 0.003, z: 0.0015, phase: 4.4 },
    };
    for (const [participantId, bone] of this.idleBones) {
      const state = this.idleState.get(participantId);
      const profile = profiles[participantId];
      if (!state || !profile) continue;
      bone.rotation.x -= state.x;
      bone.rotation.y -= state.y;
      bone.rotation.z -= state.z;
      const speaking = document.querySelector(`[data-participant="${participantId}"]`)?.dataset.state === "speaking";
      const gain = speaking ? 0.18 : 1;
      const cycle = now / profile.speed * Math.PI * 2 + profile.phase;
      state.x = Math.sin(cycle * 0.53) * profile.x * gain;
      state.y = Math.sin(cycle) * profile.y * gain;
      state.z = Math.sin(cycle * 0.71 + 0.8) * profile.z * gain;
      bone.rotation.x += state.x;
      bone.rotation.y += state.y;
      bone.rotation.z += state.z;
    }

    const muscleProfiles = {
      "windows-debater": ["browOuterUpLeft", "cheekSquintRight", "mouthDimpleLeft"],
      "glm-debater": ["browDownLeft", "noseSneerRight", "mouthDimpleRight"],
      "wsl-debater": ["browOuterUpRight", "cheekSquintLeft", "mouthDimpleLeft"],
      "robot-judge": ["browInnerUp", "cheekSquintRight", "noseSneerLeft"],
    };
    for (const [participantId, head] of this.avatarHeads) {
      const state = this.microExpressionState.get(participantId);
      const muscles = muscleProfiles[participantId];
      if (!state || !muscles || now < state.nextAt) continue;
      const seed = [...participantId].reduce((sum, char) => sum + char.charCodeAt(0), 0);
      const muscle = muscles[Math.abs(Math.floor(hashNoise(seed + state.count) * 1000)) % muscles.length];
      const speaking = document.querySelector(`[data-participant="${participantId}"]`)?.dataset.state === "speaking";
      const amplitude = (speaking ? 0.025 : 0.045)
        + Math.abs(hashNoise(seed + state.count + 0.37)) * 0.018;
      head.setValue?.(muscle, amplitude, 420 + Math.abs(hashNoise(seed + state.count + 0.73)) * 520);
      state.count += 1;
      // Irregular spacing prevents the face from settling into an obvious loop.
      state.nextAt = now + 1800 + Math.abs(hashNoise(seed + state.count + 1.11)) * 3600;
    }
  }
}

const moreauEngine = new MoreauEngine({ compressed: lowBitMode });

function inferTextEmotion(text) {
  const words = text.toLowerCase().match(/[a-z']+/g) || [];
  const lexicons = {
    hopeful: /\b(benefit|better|improve|hope|progress|success|solution|opportunity|positive|effective)\b/g,
    concerned: /\b(risk|danger|threat|uncertain|concern|harm|bias|failure|vulnerable|warning)\b/g,
    determined: /\b(must|wrong|reject|cannot|critical|demand|require|strongly|essential|fundamental)\b/g,
    somber: /\b(loss|death|suffer|tragedy|grief|damage|displace|inequality|worse|decline)\b/g,
    skeptical: /\b(however|but|assumption|overlook|weak|doubt|claim|evidence|instead|yet)\b/g,
  };
  const scores = Object.fromEntries(
    Object.entries(lexicons).map(([name, pattern]) => [name, (text.toLowerCase().match(pattern) || []).length]),
  );
  const [name, hits] = Object.entries(scores).sort((left, right) => right[1] - left[1])[0] || ["neutral", 0];
  // Longer arguments need more consistent cues before the face commits to an
  // emotion; this makes expression depend on both vocabulary and text length.
  const evidenceNeeded = Math.max(1.5, Math.sqrt(words.length) / 3);
  return {
    name: hits ? name : "neutral",
    intensity: hits ? Math.max(0.3, Math.min(1, hits / evidenceNeeded)) : 0,
  };
}

function hashNoise(seed) {
  const value = Math.sin(seed * 12.9898 + 78.233) * 43758.5453;
  return (value - Math.floor(value)) * 2 - 1;
}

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
  startVolumeLipSync(participantId, audio);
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
      startVolumeLipSync(participantId, audio);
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
  moreauEngine.articulate(head, jawValue, mouthValue);
}

function buildAudioEnvelope(audio, framesPerSecond = 30) {
  const samplesPerFrame = Math.max(1, Math.round(audio.sampleRate / framesPerSecond));
  const envelope = [];
  let peak = 0;
  for (let offset = 0; offset < audio.length; offset += samplesPerFrame) {
    let energy = 0;
    let count = 0;
    const end = Math.min(audio.length, offset + samplesPerFrame);
    for (let channel = 0; channel < audio.numberOfChannels; channel += 1) {
      const samples = audio.getChannelData(channel);
      for (let sample = offset; sample < end; sample += 4) {
        energy += samples[sample] * samples[sample];
        count += 1;
      }
    }
    const rms = Math.sqrt(energy / Math.max(1, count));
    envelope.push(rms);
    peak = Math.max(peak, rms);
  }
  const scale = Math.max(0.025, peak * 0.78);
  let smoothed = 0;
  return envelope.map((rms) => {
    const target = Math.max(0, Math.min(1, (rms - 0.006) / scale));
    smoothed += (target - smoothed) * (target > smoothed ? 0.72 : 0.28);
    return smoothed;
  });
}

function stopVolumeLipSync(participantId) {
  const frame = volumeLipSyncFrames.get(participantId);
  if (frame) cancelAnimationFrame(frame);
  volumeLipSyncFrames.delete(participantId);
  audioEnvelopeFrames.delete(participantId);
}

function startVolumeLipSync(participantId, audio) {
  const head = heads.get(participantId);
  if (!head) return;
  stopVolumeLipSync(participantId);
  const envelope = buildAudioEnvelope(audio);
  audioEnvelopeFrames.set(participantId, envelope);
  const startedAt = performance.now();
  const animate = (now) => {
    const frameIndex = Math.floor((now - startedAt) / 1000 * 30);
    if (frameIndex >= envelope.length) {
      stopVolumeLipSync(participantId);
      closeMouth(head);
      return;
    }
    const level = envelope[frameIndex] || 0;
    setMouthOpen(head, level * 0.65, level * 0.32);
    volumeLipSyncFrames.set(participantId, requestAnimationFrame(animate));
  };
  volumeLipSyncFrames.set(participantId, requestAnimationFrame(animate));
}

function closeMouth(head) {
  if (!head?.mtAvatar) return;
  setMouthOpen(head, 0, 0);
}

function pulseNativeSpeech(participantId, intensity = 0.45) {
  const head = heads.get(participantId);
  if (!head) return;
  const existing = nativeMouthTimers.get(participantId);
  if (existing) window.clearTimeout(existing);
  const level = Math.max(0, Math.min(1, intensity));
  if (level < 0.08) {
    closeMouth(head);
    nativeMouthTimers.delete(participantId);
    return;
  }
  setMouthOpen(head, level * 0.5, level * 0.24);
  const timer = window.setTimeout(() => {
    closeMouth(head);
    nativeMouthTimers.delete(participantId);
  }, 105);
  nativeMouthTimers.set(participantId, timer);
}

function startNativeSpeechLoop(participantId) {
  const head = heads.get(participantId);
  if (!head) return;
  stopNativeSpeech(participantId);
  stopNativeSpeechLoop(participantId);
  // Web Speech does not expose PCM. Keep the jaw shut until real word-boundary
  // pulses arrive instead of inventing a continuous oscillator between words.
  closeMouth(head);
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
  stopNativeSpeechLoop(participantId);
  const timer = nativeMouthTimers.get(participantId);
  if (timer) window.clearTimeout(timer);
  nativeMouthTimers.delete(participantId);
  closeMouth(head);
}

function stop(participantId) {
  const head = heads.get(participantId);
  stopNativeSpeech(participantId);
  stopNativeSpeechLoop(participantId);
  stopVolumeLipSync(participantId);
  head?.streamStop?.();
  head?.stopSpeaking?.();
  moreauEngine.resetExpression(head);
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
  setEmotionFromText: (participantId, text) => moreauEngine.express(heads.get(participantId), text),
  resumeAudio,
  setError: (participantId, message) => setStatus(participantId, message, "error"),
  getHead: (participantId) => heads.get(participantId) || null,
};

function animateBreathing(now) {
  moreauEngine.breathe(now);
  if (lowBitMode) {
    const step = Math.floor(now / 115);
    for (const [participantId, bone] of lowBitNoiseBones) {
      const state = lowBitNoiseState.get(participantId) || {
        x: 0,
        y: 0,
        z: 0,
        seed: [...participantId].reduce((sum, char) => sum + char.charCodeAt(0), 0),
      };
      bone.rotation.x -= state.x;
      bone.rotation.y -= state.y;
      bone.rotation.z -= state.z;
      const speaking = document.querySelector(`[data-participant="${participantId}"]`)?.dataset.state === "speaking";
      const gain = speaking ? 0.018 : 0.009;
      // Quantized, seeded axis noise suggests low-bandwidth face tracking while
      // remaining stable enough to read expressions and lip motion.
      state.x = hashNoise(state.seed + step * 3) * gain * 0.55;
      state.y = hashNoise(state.seed + step * 3 + 1) * gain;
      state.z = hashNoise(state.seed + step * 3 + 2) * gain * 0.7;
      bone.rotation.x += state.x;
      bone.rotation.y += state.y;
      bone.rotation.z += state.z;
      lowBitNoiseState.set(participantId, state);
    }
  }
  requestAnimationFrame(animateBreathing);
}
requestAnimationFrame(animateBreathing);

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
      modelPixelRatio: lowBitMode ? 0.24 : Math.min(window.devicePixelRatio || 1, 1.25),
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
      const chestCandidates = [];
      const headCandidates = [];
      gltf.scene.traverse((obj) => {
        if (obj.isBone && /upper.?chest|chest|spine.?0?2|spine.?1/i.test(obj.name || "")) {
          chestCandidates.push(obj);
        }
        if (obj.isBone && /head|neck/i.test(obj.name || "")) {
          headCandidates.push(obj);
        }
      });
      const chest = chestCandidates.find((bone) => /upper.?chest|chest/i.test(bone.name || ""))
        || chestCandidates.at(-1);
      const faceAxis = headCandidates.find((bone) => /^head$/i.test(bone.name || ""))
        || headCandidates.find((bone) => /head/i.test(bone.name || ""))
        || headCandidates.at(-1);
      moreauEngine.awaken(participantId, chest, faceAxis, head);
      if (faceAxis) lowBitNoiseBones.set(participantId, faceAxis);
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
              const materialName = mat.name || "";
              if (/hair|beard|brow|lash/i.test(materialName)) {
                mat.color.setHex(0xffd700);
                mat.emissive.setHex(0x332200);
              } else if (/skin|face|body|head/i.test(materialName)) {
                mat.color.setHex(0x5c3a21);
                mat.emissive.setHex(0x1a0f08);
              } else if (/cloth|shirt|top|outfit|jacket|suit|blazer|dress|tie/i.test(materialName)) {
                mat.color.setHex(/tie|trim|button/i.test(materialName) ? 0xc69a32 : 0x40152c);
                mat.emissive.setHex(0x10040b);
                mat.roughness = 0.7;
              }
              mat.needsUpdate = true;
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
