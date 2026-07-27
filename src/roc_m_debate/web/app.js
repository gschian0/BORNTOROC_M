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
  wslStatus: document.querySelector("#wslRuntimeStatus"),
  wslStatusDot: document.querySelector("#wslStatusDot"),
  autoSpeak: document.querySelector("#autoSpeak"),
  rate: document.querySelector("#speechRate"),
  rateOutput: document.querySelector("#rateOutput"),
  stopSpeech: document.querySelector("#stopSpeech"),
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
const speechText = (text) => text.replace(/[*#_`]/g, "").replace(/\s+/g, " ").trim();

const savedAutoSpeak = localStorage.getItem("roc-m-auto-speak");
if (savedAutoSpeak !== null) elements.autoSpeak.checked = savedAutoSpeak === "true";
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

async function speak(text, participantId, speaker, textElement) {
  await window.talkingAvatars?.resumeAudio?.();
  const assignment = elements.speakerVoices.find((select) => select.dataset.participant === participantId)?.value;
  if (!("speechSynthesis" in window) || !text) return;
  const nativeIndex = assignment?.startsWith("native:") ? Number(assignment.slice(7)) : 0;
  const preferredVoice = voices[nativeIndex] || voices[0] || null;
  const fallbackVoice = voices.find((candidate) =>
    candidate !== preferredVoice
    && candidate.localService
    && /^en(?:-|$)/i.test(candidate.lang || "")
  ) || voices.find((candidate) => candidate !== preferredVoice) || null;
  const spokenText = speechText(text);
  const chunks = spokenText
    .match(/[^.!?]+[.!?]+|[^.!?]+$/g)
    ?.flatMap((sentence) => sentence.trim().match(/.{1,220}(?:\s|$)/g) || [sentence.trim()])
    .map((chunk) => chunk.trim())
    .filter(Boolean) || [spokenText];
  let spokenOffset = 0;
  revealThrough(textElement, text, 0, spokenText.length);
  for (const chunk of chunks) {
    let lastError = null;
    const voiceAttempts = [...new Set([preferredVoice, fallbackVoice].filter(Boolean)), null];
    for (const voice of voiceAttempts) {
      try {
        await new Promise((resolve, reject) => {
      const utterance = new SpeechSynthesisUtterance(chunk);
      utterance.voice = voice;
      utterance.rate = Number(elements.rate.value) * (speakerRate[participantId] || 1);
      utterance.pitch = participantId === "robot-judge" ? 0.86 : (speakerPitch[participantId] || 1);
      let receivedBoundary = false;
      let fallbackTimer = null;
      utterance.addEventListener("start", () => {
        elements.speechStatus.textContent = `Speaking: ${speaker}`;
        window.talkingAvatars?.startNativeSpeechLoop?.(participantId);
        const estimatedMs = Math.max(700, chunk.split(/\s+/).length * 380 / utterance.rate);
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
          window.talkingAvatars?.pulseNativeSpeech?.(participantId);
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
        window.clearInterval(fallbackTimer);
        window.talkingAvatars?.stopNativeSpeechLoop?.(participantId);
        window.talkingAvatars?.closeNativeSpeech?.(participantId);
        revealThrough(textElement, text, spokenOffset + chunk.length, spokenText.length);
        resolve();
      });
      utterance.addEventListener("error", (event) => {
        window.clearInterval(fallbackTimer);
        window.talkingAvatars?.stopNativeSpeechLoop?.(participantId);
        window.talkingAvatars?.closeNativeSpeech?.(participantId);
        if (event.error === "canceled" || event.error === "interrupted") resolve();
        else reject(new Error(`System voice failed: ${event.error}`));
      });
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

function handleEvent(event) {
  if (event.type === "status") elements.heading.textContent = event.message;
  if (event.type === "preload") elements.heading.textContent = `Loading ${event.model}`;
  if (event.type === "round") {
    elements.heading.textContent = "Arguments in session";
    elements.round.textContent = `Round ${event.round} of ${event.rounds}`;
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
    turnText.textContent = elements.autoSpeak.checked ? "" : event.text;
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
    if (elements.autoSpeak.checked) enqueueSpeech(event.text, event, false, turnText);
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
  const body = { topic };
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
    for (const line of lines) if (line.trim()) handleEvent(JSON.parse(line));
    if (done) break;
  }
  if (buffer.trim()) handleEvent(JSON.parse(buffer));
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
    voices.forEach((voice, index) => select.append(new Option(voice.name, `native:${index}`)));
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
    const fallbackIndex = judgeVoice
      ? judgeVoice.index
      : genderedVoices.length
        ? genderedVoices[speakerIndex % genderedVoices.length].index
        : speakerIndex % voices.length;
    const fallback = voices.length ? `native:${fallbackIndex}` : "";
    const saved = localStorage.getItem(`roc-m-voice-${select.dataset.participant}`);
    const applyJudgeCharacterVoice = select.dataset.participant === "robot-judge"
      && !localStorage.getItem("roc-m-judge-character-v1");
    select.value = applyJudgeCharacterVoice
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
    select.onchange = () => localStorage.setItem(`roc-m-voice-${select.dataset.participant}`, select.value);
  }
}

async function checkRuntime() {
  try {
    const response = await fetch("/api/health");
    const health = await response.json();
    for (const [key, label, statusElement, dotElement] of [
      ["windows", "Windows", elements.windowsStatus, elements.windowsStatusDot],
      ["wsl", "WSL", elements.wslStatus, elements.wslStatusDot],
    ]) {
      const runtime = health.runtimes?.[key];
      statusElement.textContent = `${label}: ${runtime?.online ? `online · ${runtime.models} models` : "offline"}`;
      dotElement.className = `status-dot ${runtime?.online ? "online" : "offline"}`;
    }
    runtimesOnline = Boolean(response.ok && health.online);
  } catch {
    runtimesOnline = false;
    elements.windowsStatus.textContent = "Windows: unavailable";
    elements.wslStatus.textContent = "WSL: unavailable";
    elements.windowsStatusDot.className = "status-dot offline";
    elements.wslStatusDot.className = "status-dot offline";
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
