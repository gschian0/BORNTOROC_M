# Runbook: Fix Debate UI Flow, Speed & UX

> **Goal:** Return the debate UI to the smooth, end-to-end experience it had before the WebGL post-processing experiment. The UI must load all four avatars, stream every speaker (Ada → Marcus → Turing → Judge), and speak each turn without `audio error: System voice failed: synthesis-failed`.

## 1. Current Architecture (do not change without reason)

- **Frontend:** `src/roc_m_debate/web/` — vanilla JS, Three.js 0.180.0, TalkingHead avatars.
- **Windows backend:** Ollama on `http://127.0.0.1:11434`.
  - Fast debate uses `qwen3:1.7b` for **Ada** and **Judge**.
- **WSL backend:** llama.cpp ROCDXG bridge on `http://127.0.0.1:11435`.
  - Models: `glm4:9b` for **Marcus**, `gemma3:1b` for **Turing**.
- **Startup:** `scripts/start-windows-ui.ps1 -Port 8767` calls `scripts/start-wsl-engine.sh`, which now waits for the existing `roc-m-debate-gpu.service` bridge.

## 2. Pre-Flight Checks (run these first)

```powershell
# 1. Verify WSL bridge is alive and has the two WSL models
curl -s http://127.0.0.1:11435/api/tags | ConvertFrom-Json | Select-Object -ExpandProperty models | Select-Object name

# 2. Verify Windows Ollama is alive and has qwen3:1.7b
curl -s http://127.0.0.1:11434/api/tags | ConvertFrom-Json | Select-Object -ExpandProperty models | Select-Object name

# 3. Run the backend-only smoke test — it must complete all four speakers
.venv-windows\Scripts\python.exe -m roc_m_debate.cli "Is pizza a vegetable?" --config config/debate-fast.toml
```

If step 3 fails, fix the backend before touching the UI.

## 3. Known Backend Quirk

Direct API calls to Windows `qwen3:1.7b` often return `"response":""` with a populated `"thinking"` field. The CLI smoke test still produces visible text, so the model is usable, but the UI parser only looks at `response`. If the Judge (also `qwen3:1.7b`) appears to hang with no text, this is likely why.

**Quick fix if seen:** switch Windows assignments to a model that fills `response`, e.g. `qwen3:4b` or `llama3.2:3b`, in `config/debate-fast.toml` under `[[participants]]` for Ada and Judge.

## 4. Restart Procedure (the "vibe reset")

1. Close the browser tab showing `http://127.0.0.1:8767`.
2. In PowerShell, kill any existing UI server process:
   ```powershell
   Get-NetTCPConnection -LocalPort 8767 -ErrorAction SilentlyContinue | ForEach-Object { Stop-Process -Id $_.OwningProcess -Force }
   ```
3. Start fresh:
   ```powershell
   .\scripts\start-windows-ui.ps1 -Port 8767
   ```
4. Wait until the terminal shows the WSL bridge is ready and models are verified.
5. Open `http://127.0.0.1:8767` in the browser.
6. **Wait for all four avatars to finish loading** before clicking Start Debate.

## 5. Browser Diagnostics During a Hang

While the debate is running and appears stuck, capture:

1. **Console errors**
   - Press `F12` → Console tab.
   - Right-click → Save as…, or copy any red errors.
2. **Network stream**
   - F12 → Network tab.
   - Find the `debate` request, click it, open the **Response** tab, and copy the last few lines.
3. **TTS state**
   - In the Console, run:
     ```js
     window.speechSynthesis.getVoices().map(v => v.name)
     window.speechSynthesis.pending
     window.speechSynthesis.speaking
     window.speechSynthesis.paused
     ```

## 6. Most Likely UI Root Causes & Fixes

### 6.1 `audio error: System voice failed: synthesis-failed`

The browser TTS engine is failing. Likely causes:

- Selected voice is broken or not installed.
- `speechSynthesis` queue is wedged.
- Long text with no pause exhausts the engine.

**Fixes in `src/roc_m_debate/web/app.js`:**

1. Add a TTS queue drain / reset button, or auto-cancel on error:
   ```js
   function resetTTS() {
     window.speechSynthesis.cancel();
     speechQueue.length = 0;
     isSpeaking = false;
   }
   ```
2. On `utterance.onerror`, log the error, skip the current utterance, and continue the queue instead of stopping everything.
3. Add a small chunking fallback: if a voice fails, split the text into sentences and retry.
4. Default to a known-working system voice if the dropdown selection is invalid.

### 6.2 Hangs on Turing / Marcus / Judge

Likely causes:

- SSE/NDJSON parser in `app.js` is waiting for a complete line that never arrives.
- A `turn` event arrives but the matching avatar is not ready.
- The backend stream ends without a `done` event, leaving the UI in "speaking" state.

**Fixes in `src/roc_m_debate/web/app.js`:**

1. Add a **turn timeout**: if no new content arrives for 30 s, mark the turn complete and move on.
2. Add a **global debate timeout** (e.g. 5 min) that forces `finishDebate()`.
3. Log every event to console so hangs are visible:
   ```js
   console.log('[debate event]', event);
   ```
4. Ensure `handleEvent` handles `error`, `done`, and malformed JSON gracefully.
5. If a speaker's text is empty, skip TTS for that speaker but still advance the turn.

### 6.3 Avatars load slowly or not at all

- Do **not** add extra WebGL contexts or post-processing overlays.
- Keep the four `TalkingHead` canvases as they are in the committed version.
- If an avatar fails to load, show a placeholder and allow the debate to continue.

## 7. Success Criteria

Run one full debate and verify:

- [ ] All four avatars load within 30 seconds of page open.
- [ ] Clicking **Start Debate** begins Ada's turn promptly.
- [ ] Each speaker's text appears in the transcript panel.
- [ ] Each speaker's text is spoken aloud (or skipped gracefully if TTS fails, with a console warning).
- [ ] The sequence completes: Ada → Marcus → Turing → Judge.
- [ ] Judge's verdict is displayed and spoken.
- [ ] No `audio error: System voice failed: synthesis-failed` modal that stops the flow.

## 8. If Nothing Else Works

1. Confirm the web files are at the last known-good committed state:
   ```powershell
   git status
   git diff src/roc_m_debate/web/
   ```
2. If there are uncommitted changes, stash or revert them:
   ```powershell
   git checkout -- src/roc_m_debate/web/app.js src/roc_m_debate/web/avatar.js src/roc_m_debate/web/index.html src/roc_m_debate/web/styles.css
   ```
3. Restart the UI server and test again.

## 9. Files to Edit (in priority order)

1. `src/roc_m_debate/web/app.js` — TTS error handling, queue reset, turn timeouts, event logging.
2. `src/roc_m_debate/web/index.html` — optional debug panel for TTS state and current turn.
3. `config/debate-fast.toml` — only if switching Windows model away from `qwen3:1.7b`.
4. `src/roc_m_debate/web/styles.css` — only for minor UX polish, no WebGL effects.
