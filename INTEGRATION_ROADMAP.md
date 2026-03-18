# FreshWater Arena — Integration Roadmap

## Research Findings & Feasibility Analysis
*Generated: March 13, 2026*

---

## 1. IMAGE & VIDEO GENERATION (Remote API — Zero Local Weight)

### Finding: Pollinations.ai — The "Communication Triangle" Solution
**Feasibility: ★★★★★ (Easiest win)**

Pollinations.ai is a **free, open-source, no-signup, no-API-key** generative AI platform. It's exactly the "web resource we can design into a communication triangle" pattern you described.

**How it works:**
- Image generation: `https://image.pollinations.ai/prompt/{description}` — returns an image via URL
- Text generation: `https://text.pollinations.ai/{prompt}` — returns text
- Video generation: Seedance and Veo models available via unified API
- Audio generation: TTS and STT endpoints available

**Integration pattern (communication triangle):**
```
User/LLM generates prompt → Backend sends HTTP GET to Pollinations → 
Image URL returned → Displayed in frontend or Telegram
```

**Zero storage impact** — images are hosted on Pollinations' CDN. We just store the URL.

**Specific models available:**
- **FLUX** (Schnell/Pro) — fast, high-quality image generation
- **GPT Image 1** — OpenAI-quality image gen, free
- **Seedream** — Google's image model
- **Seedance** — video generation (alpha)

**What to build:**
- Backend route: `POST /api/generate/image` — takes prompt, returns Pollinations URL
- Frontend: ImageGen component with prompt input and gallery
- Telegram: `/imagine <prompt>` command
- Arena integration: agents can generate images as part of competition responses

### Alternative: Hugging Face Inference API (Free Tier)
**Feasibility: ★★★★☆**

- Free serverless inference for Stable Diffusion, FLUX.1-schnell
- Requires free HF account + API token
- Rate limited (~100 requests/day free tier)
- Better quality control but more setup than Pollinations

### Alternative: Replicate API
**Feasibility: ★★★☆☆**

- $5 free credits (expire 14 days)
- Access to Runway, Stable Diffusion, etc.
- Good for prototyping, not sustainable long-term free

---

## 2. VOICE-TO-VOICE LLM CONVERSATION (Hands-Free)

### Finding: Browser Web Speech API + Piper TTS — Lightest Path
**Feasibility: ★★★★☆ (Best for your hardware)**

The lightest approach uses **two layers**:

**Layer 1 — Speech-to-Text (STT):**
- **Option A: Browser Web Speech API** (zero install, zero weight)
  - Built into Chrome/Edge — `window.SpeechRecognition`
  - Sends audio to Google/Microsoft servers for processing
  - Returns text in real-time, streams to our chat API
  - **Pro:** Literally zero install. Works in frontend React app today.
  - **Con:** Requires internet, audio goes to cloud

- **Option B: Whisper.cpp in Docker** (~300MB container)
  - OpenAI's Whisper model running locally via whisper.cpp
  - `base` model: 141MB, accurate for English, ~1s latency on CPU
  - Fully offline, private
  - **Pro:** No cloud dependency
  - **Con:** Adds a container, uses CPU/RAM

**Layer 2 — Text-to-Speech (TTS):**
- **Option A: Browser SpeechSynthesis API** (zero install)
  - Built into all modern browsers — `window.speechSynthesis`
  - Multiple voices available, no server needed
  - Quality is "robotic but functional"
  - **Pro:** Zero weight, works immediately
  - **Con:** Sounds synthetic

- **Option B: Piper TTS in Docker** (~200MB container + voice models)
  - Neural TTS that runs **entirely on CPU**
  - Near-instant output, dozens of natural-sounding voices
  - Recommended by InsiderLLM as "Best for CPU-Only"
  - **Pro:** Sounds much more natural than browser TTS
  - **Con:** Adds container + ~200-500MB for voice models

- **Option C: edge-tts** (zero install, Microsoft cloud)
  - Python/Node library that uses Microsoft Edge's TTS service
  - Free, unlimited, very high quality voices
  - `edge-tts --text "Hello" --voice en-US-GuyNeural --write-media out.mp3`
  - **Pro:** Best quality, zero local weight
  - **Con:** Sends text to Microsoft servers

### Recommended Voice Pipeline for Your Hardware:
```
[Laptop Mic] → Browser Web Speech API (STT, zero install)
     ↓ text
[FreshWater Arena chat API] → Ollama LLM → response text
     ↓ text
[edge-tts or Browser SpeechSynthesis] → [Laptop Speakers]
```

**Total additional storage: 0 bytes** (all browser-native or cloud-based)
**Latency estimate: 10-20 seconds** (STT ~1s + LLM ~8-15s + TTS ~1s)

**What to build:**
- Frontend: VoiceChat component with mic button, VAD (voice activity detection)
- Use Web Speech API for STT → pipe text to existing /api/chat endpoint
- Use SpeechSynthesis API (or edge-tts) to read response aloud
- Push-to-talk or continuous listening mode
- Visual waveform/indicator when listening/speaking

---

## 3. OTHER LIGHTWEIGHT INTEGRATION TIPS & WORKAROUNDS

### 3A. Gateway/Node Architecture (from Blueprint Files)
**Feasibility: ★★★★☆**

Your blueprint "My Architecture" document describes separating routing from execution:
- **$5/month VPS** as always-on gateway (receives Telegram, queues jobs)
- **Local machine** as execution node (pulls jobs, runs LLM)
- Connected via **Tailscale VPN** (free tier, encrypted, no port forwarding)

**Why it matters:** If your laptop goes to sleep or loses network, messages queue on the gateway and process when you're back. Zero message loss.

**What to build:** Not immediate priority, but good for future mobile access reliability.

### 3B. Document OCR via Free APIs
**Feasibility: ★★★★☆**

- **Tesseract.js** — runs OCR in browser or Node.js, no API needed, ~2MB
- **Google Cloud Vision** — 1000 free OCR requests/month
- Let agents extract text from images/PDFs for analysis

**What to build:** `POST /api/tools/ocr` endpoint that accepts image upload, returns extracted text

### 3C. Web Scraping / RAG Enhancement
**Feasibility: ★★★★★**

Your SearXNG already provides search. Enhance it:
- **Jina Reader API** — `https://r.jina.ai/{url}` — converts any URL to clean markdown, free
- Feed extracted content into LLM context for deeper answers
- No local install, just HTTP calls

**What to build:** Enhanced search that fetches full article content, not just snippets

### 3D. Code Execution Sandbox
**Feasibility: ★★★☆☆**

- Let agents write and execute code in a sandboxed Docker container
- Python/Node/Shell scripts for data analysis, calculations
- **Piston API** — open-source code execution engine (Docker-based)

**What to build:** `POST /api/tools/execute` — agents submit code, get stdout/stderr back

### 3E. Webhook-Driven Architecture (from Blueprint Files)
**Feasibility: ★★★★☆**

Replace polling with push notifications:
- GitHub webhooks → agent notified of commits/issues instantly
- Email webhooks (Gmail push) → agent reacts to email in seconds, not minutes
- n8n already in your stack — can orchestrate webhook routing

**What to build:** n8n workflows that trigger arena events or chat notifications

### 3F. Scheduling & Calendar Integration
**Feasibility: ★★★☆☆**

- **Google Calendar API** (free) — agent can read/write calendar events
- LLM can schedule reminders, set alarms, manage tasks
- Telegram bot already has command infrastructure for this

---

## INTEGRATION PRIORITY ROADMAP

### Phase 1: Zero-Weight Quick Wins (no new containers)
| # | Feature | Storage Impact | Complexity | Time Est |
|---|---------|---------------|------------|----------|
| 1 | **Pollinations image generation** | 0 bytes | Low | 2-3 hrs |
| 2 | **Voice chat (Browser APIs)** | 0 bytes | Medium | 4-6 hrs |
| 3 | **Jina Reader for deep search** | 0 bytes | Low | 1-2 hrs |
| 4 | **Mixed-model arena** (Qwen+Phi+Gemma) | ~4.5 GB | Medium | 2-3 hrs |

### Phase 2: Lightweight Containers (small footprint)
| # | Feature | Storage Impact | Complexity | Time Est |
|---|---------|---------------|------------|----------|
| 5 | **Piper TTS** (natural voice) | ~500 MB | Medium | 3-4 hrs |
| 6 | **Whisper STT** (offline voice) | ~300 MB | Medium | 3-4 hrs |
| 7 | **Tesseract OCR** | ~50 MB | Low | 2 hrs |

### Phase 3: Advanced Integrations
| # | Feature | Storage Impact | Complexity | Time Est |
|---|---------|---------------|------------|----------|
| 8 | **Code execution sandbox** | ~200 MB | High | 4-6 hrs |
| 9 | **n8n webhook workflows** | 0 bytes (n8n exists) | Medium | 3-4 hrs |
| 10 | **Gateway/node separation** | $5/mo VPS | High | 6-8 hrs |

---

## KEY PRINCIPLE: Communication Triangle Pattern

```
┌─────────────────┐
│  FreshWater      │
│  Arena Backend   │
│  (orchestrator)  │
└────┬───────┬─────┘
     │       │
     ▼       ▼
┌─────────┐ ┌──────────────┐
│ Ollama  │ │ External APIs │
│ (local) │ │ (zero weight) │
│ LLM     │ │ Pollinations  │
│ engine  │ │ Jina Reader   │
└─────────┘ │ edge-tts      │
            │ Web Speech    │
            │ HuggingFace   │
            └──────────────┘
```

The backend acts as the orchestrator. Heavy compute (LLM) stays local.
Media generation, voice, OCR, and search offload to free external services.
**Result: maximum capability, minimum local weight.**
