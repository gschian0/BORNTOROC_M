const elements = {
  form: document.querySelector("#debateForm"),
  topic: document.querySelector("#topic"),
  start: document.querySelector("#startButton"),
  stop: document.querySelector("#stopButton"),
  continueButton: document.querySelector("#continueButton"),
  rebuttalHint: document.querySelector("#rebuttalHint"),
  transcript: document.querySelector("#transcript"),
  empty: document.querySelector("#emptyState"),
  heading: document.querySelector("#chamberHeading"),
  round: document.querySelector("#roundBadge"),
  generationMonitor: document.querySelector("#generationMonitor"),
  activeModel: document.querySelector("#activeModel"),
  generationStats: document.querySelector("#generationStats"),
  windowsStatus: document.querySelector("#windowsRuntimeStatus"),
  windowsStatusDot: document.querySelector("#windowsStatusDot"),
  autoSpeak: document.querySelector("#autoSpeak"),
  quantMode: document.querySelector("#quantMode"),
  rate: document.querySelector("#speechRate"),
  rateOutput: document.querySelector("#rateOutput"),
  stopSpeech: document.querySelector("#stopSpeech"),
  studioAudioButton: document.querySelector("#studioAudioButton"),
  studioAudioStatus: document.querySelector("#studioAudioStatus"),
  speechStatus: document.querySelector("#speechStatus"),
  speakerVoices: [...document.querySelectorAll(".speaker-voice")],
  audienceRebuttal: document.querySelector("#audienceRebuttal"),
  template: document.querySelector("#turnTemplate"),
};

let controller = null;
let voices = [];
let activeAudio = null;
let activeTurn = null;
let activeTurnEvent = null;
let streamedChunks = 0;
let speechQueue = [];
let speechQueueRunning = false;
let speechQueueGeneration = 0;
let activeSpeechItem = null;
let runtimesOnline = false;
let debateTranscript = [];
let verdictText = "";
const speakerPitch = { "windows-debater": 1.04, "wsl-debater": 0.88, "glm-debater": 0.82, "robot-judge": 0.94 };
const speakerRate = { "windows-debater": 1, "wsl-debater": 1, "glm-debater": 0.96, "robot-judge": 0.86 };
const retroPitch = { "windows-debater": 1.18, "wsl-debater": 0.72, "glm-debater": 0.62, "robot-judge": 0.82 };
const retroRate = { "windows-debater": 1.12, "wsl-debater": 0.96, "glm-debater": 0.9, "robot-judge": 0.84 };
const speechText = (text) => text.replace(/[*#_`]/g, "").replace(/\s+/g, " ").trim();

// Local Kokoro voice backend (see roc_m_debate/web_server.py:_voice_synthesize,
// which proxies to a separately-run Kokoro TTS process). This is the primary
// debate voice path: it returns real WAV audio that flows through
// window.talkingAvatars.speakAudio(), which already applies the podcast-style
// reverb/echo/compression/limiting chain. Native SpeechSynthesis is only used
// as a fallback if the Kokoro backend is offline, or in retro/low-bit mode.
const kokoroVoices = {
  "windows-debater": "af_bella",
  "glm-debater": "am_michael",
  "wsl-debater": "am_onyx",
  "robot-judge": "af_nicole",
};
let kokoroAvailable = null; // null = not checked yet this session

async function checkKokoroAvailable() {
  if (kokoroAvailable !== null) return kokoroAvailable;
  try {
    const response = await fetch("/api/voice/status", { signal: AbortSignal.timeout(2000) });
    const data = await response.json();
    kokoroAvailable = Boolean(data.online);
  } catch (error) {
    kokoroAvailable = false;
  }
  return kokoroAvailable;
}

async function speakKokoro(text, participantId, speaker, textElement) {
  const voice = kokoroVoices[participantId] || "af_heart";
  const speed = Math.min(1.4, Math.max(0.7, Number(elements.rate.value) * (speakerRate[participantId] || 1)));
  elements.speechStatus.textContent = `Speaking (Kokoro): ${speaker}`;
  const response = await fetch("/api/voice-synthesize", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text, voice, speed }),
  });
  if (!response.ok) {
    const detail = await response.json().catch(() => ({}));
    throw new Error(detail.error || `Kokoro voice backend error (${response.status})`);
  }
  const arrayBuffer = await response.arrayBuffer();
  revealThrough(textElement, text, 1, 1);
  await window.talkingAvatars?.speakAudio(participantId, arrayBuffer, text);
  window.talkingAvatars?.stop(participantId);
  elements.speechStatus.textContent = "Audio ready";
}

async function speak(text, participantId, speaker, textElement) {
  await window.talkingAvatars?.resumeAudio?.();
  if (!text) return;
  window.talkingAvatars?.setEmotionFromText?.(participantId, text);
  const isCompressedVoice = elements.quantMode.value !== "standard";
  if (!isCompressedVoice && await checkKokoroAvailable()) {
    try {
      await speakKokoro(text, participantId, speaker, textElement);
      return;
    } catch (error) {
      console.warn("Kokoro voice failed, falling back to native voice for this turn", error);
      elements.speechStatus.textContent = `Kokoro unavailable (${error.message}); using native voice`;
    }
  }
  await speakNative(text, participantId, speaker, textElement);
}

const savedAutoSpeak = localStorage.getItem("roc-m-auto-speak");
if (savedAutoSpeak !== null) elements.autoSpeak.checked = savedAutoSpeak === "true";
const legacyLowBitMode = localStorage.getItem("roc-m-low-bit-mode") === "true";
elements.quantMode.value = localStorage.getItem("roc-m-quant-mode") || (legacyLowBitMode ? "low-bit" : "standard");
if (!["standard", "low-bit"].includes(elements.quantMode.value)) {
  elements.quantMode.value = "standard";
  localStorage.setItem("roc-m-quant-mode", "standard");
}
document.body.classList.toggle("low-bit-mode", elements.quantMode.value !== "standard");
elements.quantMode.addEventListener("change", () => {
  localStorage.setItem("roc-m-quant-mode", elements.quantMode.value);
  localStorage.removeItem("roc-m-low-bit-mode");
  window.location.reload();
});
elements.autoSpeak.addEventListener("change", () => {
  localStorage.setItem("roc-m-auto-speak", String(elements.autoSpeak.checked));
});

function loadVoices() {
  voices = speechSynthesis.getVoices();
  refreshVoiceAssignments();
}

function revealThrough(element, text, spokenIndex, spokenLength) {
  if (!element) return;
  const sourceIndex = spokenLength ? Math.round(text.length * spokenIndex / spokenLength) : text.length;
  element.textContent = text.slice(0, sourceIndex);
  elements.transcript.scrollTop = elements.transcript.scrollHeight;
}

async function speakNative(text, participantId, speaker, textElement) {
  const assignment = elements.speakerVoices.find((select) => select.dataset.participant === participantId)?.value;
  if (!("speechSynthesis" in window) || !text) return;
  const nativeIndex = assignment?.startsWith("native:") ? Number(assignment.slice(7)) : 0;
  const assignedVoice = voices[nativeIndex] || voices[0] || null;
  const isCompressedVoice = elements.quantMode.value !== "standard";
  const retroNames = {
    "windows-debater": /zira/i,
    "glm-debater": /david/i,
    "wsl-debater": /mark/i,
    "robot-judge": /zira/i,
  };
  const retroVoice = isCompressedVoice
    ? voices.find((candidate) => retroNames[participantId]?.test(candidate.name))
      || voices.find((candidate) => candidate.localService && /^en(?:-|$)/i.test(candidate.lang || ""))
    : null;
  const preferredVoice = retroVoice || assignedVoice;
  if (isCompressedVoice) {
    // Reset the legacy Windows voice engine between characters. Without this,
    // switching back to Zira after two male voices can retain a stale word.
    speechSynthesis.cancel();
    await new Promise((resolve) => window.setTimeout(resolve, 120));
  }
  const australianMaleVoice = !isCompressedVoice && participantId === "wsl-debater"
    ? voices.find((candidate) =>
        candidate !== preferredVoice
        && /^en-AU$/i.test(candidate.lang || "")
        && /william|james|darren|male|man/i.test(candidate.name)
      ) || voices.find((candidate) =>
        candidate !== preferredVoice
        && /^en-AU$/i.test(candidate.lang || "")
        && !/natasha|female|woman/i.test(candidate.name)
      )
    : null;
  const fallbackVoice = australianMaleVoice || voices.find((candidate) =>
    candidate !== preferredVoice
    && candidate.localService
    && /^en(?:-|$)/i.test(candidate.lang || "")
    && (participantId !== "wsl-debater" || /david|mark|william|james|george|ryan|male|man/i.test(candidate.name))
  ) || voices.find((candidate) =>
    candidate !== preferredVoice
    && /^en(?:-|$)/i.test(candidate.lang || "")
  ) || null;
  const spokenText = speechText(text);
  const chunkLimit = isCompressedVoice ? 90 : 220;
  const chunks = spokenText
    .match(/[^.!?]+[.!?]+|[^.!?]+$/g)
    ?.flatMap((sentence) => sentence.trim().match(new RegExp(`.{1,${chunkLimit}}(?:\\s|$)`, "g")) || [sentence.trim()])
    .map((chunk) => chunk.trim())
    .filter(Boolean) || [spokenText];
  let spokenOffset = 0;
  revealThrough(textElement, text, 0, spokenText.length);
  for (const chunk of chunks) {
    let lastError = null;
    const voiceAttempts = isCompressedVoice
      ? [preferredVoice].filter(Boolean)
      : [...new Set([preferredVoice, fallbackVoice].filter(Boolean)), null];
    for (const voice of voiceAttempts) {
      try {
        await new Promise((resolve, reject) => {
      const utterance = new SpeechSynthesisUtterance(chunk);
      utterance.voice = voice;
      utterance.lang = isCompressedVoice
        ? (voice?.lang || "en-US")
        : participantId === "wsl-debater" ? "en-AU" : (voice?.lang || "en-US");
      utterance.rate = Number(elements.rate.value)
        * (isCompressedVoice ? (retroRate[participantId] || 1) : (speakerRate[participantId] || 1));
      utterance.pitch = isCompressedVoice
        ? (retroPitch[participantId] || 0.8)
        : participantId === "robot-judge" ? 0.86 : (speakerPitch[participantId] || 1);
      let utteranceStarted = false;
      let receivedBoundary = false;
      let fallbackTimer = null;
      let watchdogTimer = null;
      let settled = false;
      const estimatedMs = Math.max(700, chunk.split(/\s+/).length * 380 / utterance.rate);
      const finish = (callback) => {
        if (settled) return;
        settled = true;
        window.clearInterval(fallbackTimer);
        window.clearTimeout(watchdogTimer);
        window.talkingAvatars?.stopNativeSpeechLoop?.(participantId);
        window.talkingAvatars?.closeNativeSpeech?.(participantId);
        callback();
      };
      utterance.addEventListener("start", () => {
        utteranceStarted = true;
        elements.speechStatus.textContent = `${isCompressedVoice ? "Retro voice" : "Speaking"}: ${speaker}`;
        window.talkingAvatars?.startNativeSpeechLoop?.(participantId);
        const startedAt = performance.now();
        fallbackTimer = window.setInterval(() => {
          if (receivedBoundary) return;
          const progress = Math.min(0.94, (performance.now() - startedAt) / estimatedMs);
          revealThrough(textElement, text, spokenOffset + Math.round(chunk.length * progress), spokenText.length);
        }, 60);
      });
      utterance.addEventListener("boundary", (event) => {
        if (event.name === "word" || event.charLength) {
          receivedBoundary = true;
          revealThrough(textElement, text, spokenOffset + event.charIndex + (event.charLength || 0), spokenText.length);
          const spokenWord = chunk.slice(event.charIndex, event.charIndex + (event.charLength || 6));
          const vowelEnergy = (spokenWord.match(/[aeiouy]/gi) || []).length;
          const intensity = Math.min(1, 0.3 + spokenWord.length * 0.035 + vowelEnergy * 0.09);
          window.talkingAvatars?.pulseNativeSpeech?.(participantId, intensity);
        }
      });
      utterance.addEventListener("pause", () => {
        window.talkingAvatars?.stopNativeSpeechLoop?.(participantId);
        window.talkingAvatars?.closeNativeSpeech?.(participantId);
      });
      utterance.addEventListener("resume", () => {
        window.talkingAvatars?.startNativeSpeechLoop?.(participantId);
      });
      utterance.addEventListener("end", () => {
        finish(() => {
          revealThrough(textElement, text, spokenOffset + chunk.length, spokenText.length);
          resolve();
        });
      });
      utterance.addEventListener("error", (event) => {
        // Never replay a chunk that reached the audio device. Windows voices can
        // fail mid-utterance; retrying from character zero creates word loops.
        if (event.error === "canceled" || event.error === "interrupted" || utteranceStarted || receivedBoundary) {
          finish(() => {
            revealThrough(textElement, text, spokenOffset + chunk.length, spokenText.length);
            resolve();
          });
        }
        else finish(() => reject(new Error(`System voice failed: ${event.error}`)));
      });
      watchdogTimer = window.setTimeout(() => {
        speechSynthesis.cancel();
        finish(() => {
          revealThrough(textElement, text, spokenOffset + chunk.length, spokenText.length);
          elements.speechStatus.textContent = `Voice timeout for ${speaker}; continuing`;
          resolve();
        });
      }, Math.max(5000, estimatedMs * 2.2 + 2000));
      speechSynthesis.speak(utterance);
        });
        lastError = null;
        break;
      } catch (error) {
        lastError = error;
        speechSynthesis.cancel();
        speechSynthesis.resume();
        await new Promise((resolve) => window.setTimeout(resolve, 250));
      }
    }
    if (lastError) {
      revealThrough(textElement, text, spokenOffset + chunk.length, spokenText.length);
      elements.speechStatus.textContent = `Voice unavailable for ${speaker}; continuing`;
    }
    spokenOffset += chunk.length;
    if (isCompressedVoice) {
      await new Promise((resolve) => window.setTimeout(resolve, 70));
    }
  }
  revealThrough(textElement, text, spokenText.length, spokenText.length);
  elements.speechStatus.textContent = "Audio ready";
}

function enqueueSpeech(text, event, replace = false, textElement = null) {
  if (!text || !event.participant_id) return;
  if (replace) clearSpeechQueue();
  speechQueue.push({ text, participantId: event.participant_id, speaker: event.speaker, textElement });
  runSpeechQueue().catch(showSpeechError);
}

async function runSpeechQueue() {
  if (speechQueueRunning) return;
  speechQueueRunning = true;
  const generation = speechQueueGeneration;
  try {
    while (speechQueue.length && generation === speechQueueGeneration) {
      const item = speechQueue.shift();
      activeSpeechItem = item;
      await speak(item.text, item.participantId, item.speaker, item.textElement);
      window.talkingAvatars?.stop(item.participantId);
      activeSpeechItem = null;
    }
  } finally {
    activeSpeechItem = null;
    speechQueueRunning = false;
    if (speechQueue.length) queueMicrotask(() => runSpeechQueue().catch(showSpeechError));
  }
}

function clearSpeechQueue() {
  speechQueueGeneration += 1;
  if (activeSpeechItem?.textElement) activeSpeechItem.textElement.textContent = activeSpeechItem.text;
  for (const item of speechQueue) if (item.textElement) item.textElement.textContent = item.text;
  speechQueue = [];
  speechSynthesis.cancel();
  activeAudio?.pause();
  window.talkingAvatars?.stopAll();
}

function addTurn(event, streaming = false) {
  const fragment = elements.template.content.cloneNode(true);
  const turn = fragment.querySelector(".turn");
  if (event.participant_id) turn.dataset.participant = event.participant_id;
  if (event.type === "verdict") turn.classList.add("verdict");
  fragment.querySelector(".speaker").textContent = event.speaker;
  fragment.querySelector(".model").textContent = [event.model, event.runtime_label].filter(Boolean).join(" · ");
  fragment.querySelector(".turn-text").textContent = event.text;
  if (streaming) turn.classList.add("generating");
  fragment.querySelector(".speak-turn").addEventListener("click", () => {
    enqueueSpeech(event.text, event, true);
  });
  elements.transcript.append(fragment);
  elements.transcript.scrollTo({ top: elements.transcript.scrollHeight, behavior: "smooth" });
  return turn;
}

function appendReport(turnBody, report) {
  let reportEl = turnBody.querySelector(".turn-report");
  if (!reportEl) {
    reportEl = document.createElement("p");
    reportEl.className = "turn-report";
    turnBody.append(reportEl);
  }
  reportEl.textContent = report;
}

function showSpeechError(error) {
  elements.speechStatus.textContent = `Audio error: ${error.message}`;
}

function markRuntimeError(message) {
  if (activeTurnEvent?.participant_id) {
    window.talkingAvatars?.setError(activeTurnEvent.participant_id, "Runtime error");
    return;
  }
  if (/WSL|Linux/i.test(message)) window.talkingAvatars?.setError("wsl-debater", "Runtime offline");
  if (/WSL|Linux/i.test(message)) window.talkingAvatars?.setError("glm-debater", "Runtime offline");
  if (/Windows/i.test(message)) {
    window.talkingAvatars?.setError("windows-debater", "Runtime offline");
    window.talkingAvatars?.setError("robot-judge", "Runtime offline");
  }
}

async function handleEvent(event) {
  if (event.type === "status") elements.heading.textContent = event.message;
  if (event.type === "preload") elements.heading.textContent = `Loading ${event.model}`;
  if (event.type === "round") {
    const phase = event.phase === "rebuttal" ? "Rebuttals in session" : "Opening arguments";
    elements.heading.textContent = phase;
    elements.round.textContent = `${event.phase === "rebuttal" ? "Rebuttal" : "Opening"} · Round ${event.round} of ${event.rounds}`;
  }
  if (event.type === "turn_start" || event.type === "verdict_start") {
    activeTurn = addTurn({...event, text: ""}, true);
    activeTurnEvent = event;
    window.talkingAvatars?.setGenerating(event.participant_id, true);
    streamedChunks = 0;
    elements.generationMonitor.hidden = false;
    elements.activeModel.textContent = `${event.speaker} / ${event.model}`;
    elements.generationStats.textContent = "Connecting to model";
  }
  if (event.type === "turn_delta" && activeTurn) {
    streamedChunks += 1;
    if (!elements.autoSpeak.checked) activeTurn.querySelector(".turn-text").textContent += event.text;
    elements.generationStats.textContent = `${streamedChunks} streamed chunks`;
  }
  if ((event.type === "turn_end" || event.type === "verdict") && activeTurn) {
    window.talkingAvatars?.setGenerating(event.participant_id, false);
    activeTurn.classList.remove("generating");
    const turnText = activeTurn.querySelector(".turn-text");
    // Always show the completed response immediately. Some Windows voices do
    // not emit reliable boundary events on their first utterance; making text
    // visibility depend on those events caused Ada's turns to appear missing.
    turnText.textContent = event.text;
    const metrics = [event.tokens ? `${event.tokens} tokens` : null, event.tokens_per_second ? `${event.tokens_per_second} tok/s` : null, event.size_gb ? `${event.size_gb} GB` : null].filter(Boolean);
    const report = event.report || (event.type === "turn_end" ? `[REPORT] Name: ${event.speaker} | Model: ${event.model} | Speed: ${event.tokens_per_second} tok/s | Size: ${event.size_gb || "?"} GB` : "");
    activeTurn.querySelector(".turn-metrics").textContent = metrics.join(" · ");
    if (report) {
      const reportEl = document.createElement("p");
      reportEl.className = "turn-report";
      reportEl.textContent = report;
      activeTurn.querySelector(".turn-body").append(reportEl);
    }
    activeTurn.querySelector(".speak-turn").onclick = () => enqueueSpeech(event.text, event, true);
    elements.generationStats.textContent = metrics.join(" · ");
    if (event.type === "turn_end" && event.participant_id === "wsl-debater") {
      elements.heading.textContent = "Judge queued · finishing Turing";
      elements.round.textContent = "Verdict next";
    }
    if (elements.autoSpeak.checked) {
      // Keep transcript, avatar, and voice in strict turn order. The server may
      // generate faster than TTS, but the browser does not advance to the next
      // buffered turn until this one ends or its watchdog releases it.
      await speak(event.text, event.participant_id, event.speaker, null);
      window.talkingAvatars?.stop(event.participant_id);
    }
    if (event.type === "turn_end") {
      debateTranscript.push({ speaker: event.speaker, text: event.text });
    }
    if (event.type === "verdict") {
      verdictText = event.text;
      elements.heading.textContent = "The verdict";
      elements.round.textContent = "Decision";
      elements.continueButton.hidden = false;
      elements.rebuttalHint.hidden = false;
    }
    activeTurn = null;
    activeTurnEvent = null;
  }
  if (event.type === "complete") elements.generationMonitor.classList.add("complete");
  if (event.type === "error") throw new Error(event.message);
}

async function runDebate(topic, { continueFromVerdict = false } = {}) {
  controller = new AbortController();
  const audienceRebuttal = elements.audienceRebuttal?.value?.trim() || "";
  const body = { topic, mode: elements.quantMode.value };
  if (audienceRebuttal) body.audience_rebuttal = audienceRebuttal;
  if (continueFromVerdict) {
    body.continue_from_verdict = true;
    body.transcript = debateTranscript;
    body.verdict = verdictText;
  }
  const response = await fetch("/api/debate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: controller.signal,
  });
  if (!response.ok) {
    const payload = await response.json();
    throw new Error(payload.error || `Request failed (${response.status})`);
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  while (true) {
    const { value, done } = await reader.read();
    buffer += decoder.decode(value || new Uint8Array(), { stream: !done });
    const lines = buffer.split("\n");
    buffer = lines.pop() || "";
    for (const line of lines) if (line.trim()) await handleEvent(JSON.parse(line));
    if (done) break;
  }
  if (buffer.trim()) await handleEvent(JSON.parse(buffer));
}

async function startDebate(continueFromVerdict = false) {
  await window.talkingAvatars?.resumeAudio?.();
  clearSpeechQueue();
  if (!continueFromVerdict) {
    elements.transcript.replaceChildren();
    debateTranscript = [];
    verdictText = "";
    elements.continueButton.hidden = true;
    elements.rebuttalHint.hidden = true;
  }
  elements.empty.hidden = true;
  elements.generationMonitor.hidden = true;
  elements.generationMonitor.classList.remove("complete");
  elements.start.disabled = true;
  elements.continueButton.disabled = true;
  elements.stop.disabled = false;
  elements.round.textContent = "Starting";
  try {
    await runDebate(elements.topic.value.trim(), { continueFromVerdict });
  } catch (error) {
    if (error.name !== "AbortError") {
      markRuntimeError(error.message);
      elements.heading.textContent = "Debate interrupted";
      elements.round.textContent = "Error";
      addTurn({ type: "verdict", speaker: "System", model: "runtime", text: error.message });
    }
  } finally {
    controller = null;
    elements.start.disabled = !runtimesOnline;
    elements.continueButton.disabled = false;
    elements.stop.disabled = true;
  }
}

elements.form.addEventListener("submit", async (event) => {
  event.preventDefault();
  await startDebate(false);
});

elements.continueButton.addEventListener("click", async () => {
  await startDebate(true);
});

elements.stop.addEventListener("click", () => {
  controller?.abort();
  clearSpeechQueue();
  elements.heading.textContent = "Debate stopped";
  elements.round.textContent = "Stopped";
  elements.start.disabled = !runtimesOnline;
  elements.continueButton.disabled = false;
  elements.stop.disabled = true;
});
elements.stopSpeech.addEventListener("click", () => {
  clearSpeechQueue();
  elements.speechStatus.textContent = "Audio stopped";
});
elements.studioAudioButton?.addEventListener("click", async () => {
  if (window.talkingAvatars?.studioAudioEnabled?.()) {
    window.talkingAvatars.disableStudioAudio();
    elements.studioAudioStatus.textContent = "Studio audio: off (native voice only)";
    elements.studioAudioButton.textContent = "Enable studio audio";
    return;
  }
  elements.studioAudioStatus.textContent = "Studio audio: pick \"This Tab\" and keep \"Share tab audio\" checked...";
  const result = await window.talkingAvatars?.enableStudioAudio?.();
  if (result?.ok) {
    elements.studioAudioStatus.textContent = result.wrongSurface
      ? `Studio audio: on, but shared "${result.displaySurface}" instead of This Tab \u2014 disable and redo, picking "This Tab"`
      : "Studio audio: on (reverb + echo + compression + limiting)";
    elements.studioAudioButton.textContent = "Disable studio audio";
  } else {
    const reasons = {
      unsupported: "not supported in this browser",
      denied: "permission denied or cancelled",
      "no-audio-track": "no audio was shared \u2014 check \"Share tab audio\"",
    };
    elements.studioAudioStatus.textContent =
      `Studio audio: off (${reasons[result?.reason] || "unknown error"}); native voice only`;
  }
});
elements.rate.addEventListener("input", () => { elements.rateOutput.value = `${Number(elements.rate.value).toFixed(1)}x`; });

function refreshVoiceAssignments() {
  const genderByParticipant = {
    "windows-debater": "F",
    "wsl-debater": "M",
    "glm-debater": "M",
    "robot-judge": "F",
  };
  for (const [speakerIndex, select] of elements.speakerVoices.entries()) {
    const previous = select.value;
    select.replaceChildren();
    voices.forEach((voice, index) => {
      const quality = voice.localService ? "" : " · online neural";
      select.append(new Option(`${voice.name}${quality}`, `native:${index}`));
    });
    const values = [...select.options].map((option) => option.value);
    const participantGender = genderByParticipant[select.dataset.participant];
    const genderedVoices = voices
      .map((voice, index) => ({ voice, index }))
      .filter(({ voice }) => {
        const name = voice.name.toLowerCase();
        const gender = voice.gender?.toLowerCase?.() || "";
        if (participantGender === "F") return gender === "female" || /zira|zara|jenna|hazel|aria|female|woman|girl/i.test(name);
        if (participantGender === "M") return gender === "male" || /david|mark|adam|male|man|guy|james|george|ryan/i.test(name);
        return true;
      });
    const judgeVoice = select.dataset.participant === "robot-judge"
      ? genderedVoices.find(({ voice }) =>
          /^en(?:-|$)/i.test(voice.lang || "")
          && /aria|jenny|sonia|libby|zira|ava|emma/i.test(voice.name)
        ) || genderedVoices.find(({ voice }) => /^en(?:-|$)/i.test(voice.lang || ""))
      : null;
    const polishedVoice = genderedVoices.find(({ voice }) =>
      !voice.localService
      && /^en(?:-|$)/i.test(voice.lang || "")
      && /natural|neural|aria|jenny|ava|andrew|guy|sonia|libby/i.test(voice.name)
    );
    const turingVoice = select.dataset.participant === "wsl-debater"
      ? genderedVoices.find(({ voice }) =>
          /^en-AU$/i.test(voice.lang || "")
          && /william|james|darren|male|man/i.test(voice.name)
        ) || genderedVoices.find(({ voice }) =>
          /^en-AU$/i.test(voice.lang || "")
          && !/natasha|female|woman/i.test(voice.name)
        ) || genderedVoices.find(({ voice }) =>
          /^en(?:-|$)/i.test(voice.lang || "")
          && /david|mark|william|james|george|ryan|male|man/i.test(voice.name)
        )
      : null;
    const marcusVoice = select.dataset.participant === "glm-debater"
      ? genderedVoices.find(({ voice }) =>
          /^en-US$/i.test(voice.lang || "")
          && /david|guy|andrew|brian|christopher|eric/i.test(voice.name)
        ) || genderedVoices.find(({ voice }) =>
          /^en-US$/i.test(voice.lang || "")
        )
      : null;
    const participantVoice = turingVoice || marcusVoice || polishedVoice;
    const fallbackIndex = participantVoice
      ? participantVoice.index
      : judgeVoice
      ? judgeVoice.index
      : genderedVoices.length
        ? genderedVoices[speakerIndex % genderedVoices.length].index
        : speakerIndex % voices.length;
    const fallback = voices.length ? `native:${fallbackIndex}` : "";
    const saved = localStorage.getItem(`roc-m-voice-${select.dataset.participant}`);
    const applyJudgeCharacterVoice = select.dataset.participant === "robot-judge"
      && !localStorage.getItem("roc-m-judge-character-v1");
    const applyTuringAustralianVoice = select.dataset.participant === "wsl-debater"
      && !localStorage.getItem("roc-m-turing-australian-v1");
    select.value = applyJudgeCharacterVoice || applyTuringAustralianVoice
      ? fallback
      : values.includes(previous)
        ? previous
        : values.includes(saved)
          ? saved
          : fallback;
    if (applyJudgeCharacterVoice) {
      localStorage.setItem(`roc-m-voice-${select.dataset.participant}`, select.value);
      localStorage.setItem("roc-m-judge-character-v1", "true");
    }
    if (applyTuringAustralianVoice) {
      localStorage.setItem(`roc-m-voice-${select.dataset.participant}`, select.value);
      localStorage.setItem("roc-m-turing-australian-v1", "true");
    }
    select.onchange = () => localStorage.setItem(`roc-m-voice-${select.dataset.participant}`, select.value);
  }

  // Repair older saved assignments where Marcus and Turing resolved to the
  // same Windows voice. Prefer an Australian male voice for Turing, then any
  // other English voice, while keeping Marcus's saved selection unchanged.
  const marcusSelect = elements.speakerVoices.find((select) => select.dataset.participant === "glm-debater");
  const turingSelect = elements.speakerVoices.find((select) => select.dataset.participant === "wsl-debater");
  if (marcusSelect && turingSelect && marcusSelect.value === turingSelect.value) {
    const marcusIndex = Number(marcusSelect.value.replace("native:", ""));
    const alternatives = voices
      .map((voice, index) => ({ voice, index }))
      .filter(({ voice, index }) =>
        index !== marcusIndex
        && /^en(?:-|$)/i.test(voice.lang || "")
        && !/natasha|female|woman|zira|aria|jenny|sonia|libby|ava|emma/i.test(voice.name)
      );
    const alternative = alternatives.find(({ voice }) => /^en-AU$/i.test(voice.lang || ""))
      || alternatives.find(({ voice }) => /mark|william|james|george|ryan|male|man/i.test(voice.name))
      || alternatives[0];
    if (alternative) {
      turingSelect.value = `native:${alternative.index}`;
      localStorage.setItem("roc-m-voice-wsl-debater", turingSelect.value);
    }
  }
}

async function checkRuntime() {
  try {
    const response = await fetch("/api/health");
    const health = await response.json();
    for (const [key, label, statusElement, dotElement] of [
      ["windows", "Windows", elements.windowsStatus, elements.windowsStatusDot],
    ]) {
      const runtime = health.runtimes?.[key];
      const runtimeLabel = runtime?.label || label;
      statusElement.textContent = `${runtimeLabel}: ${runtime?.online ? `online · ${runtime.models} models` : "offline"}`;
      dotElement.className = `status-dot ${runtime?.online ? "online" : "offline"}`;
    }
    runtimesOnline = Boolean(response.ok && health.online);
  } catch {
    runtimesOnline = false;
    elements.windowsStatus.textContent = "Windows: unavailable";
    elements.windowsStatusDot.className = "status-dot offline";
  }
  elements.start.disabled = !runtimesOnline;
}

if ("speechSynthesis" in window) {
  loadVoices();
  speechSynthesis.addEventListener("voiceschanged", loadVoices);
} else {
  elements.autoSpeak.checked = false;
  elements.autoSpeak.disabled = true;
}
checkRuntime();
if ("speechSynthesis" in window) refreshVoiceAssignments();
