# Voice2Text for Meet & Zoom

A Chrome extension that transcribes your voice and other participants in real time during **Google Meet** and **Zoom** (browser), then generates AI-powered answer suggestions based on a **meeting brief** you prepare beforehand.

## Features

- **Live transcript** — unified conversation feed with speaker names and timestamps
- **Your voice** — captured via the Web Speech API (microphone)
- **Other speakers** — read from Google Meet live captions (CC) or Zoom closed captions / tab audio
- **Meeting brief** — enter background info before the meeting; answers are grounded in your brief
- **AI Answer button** — suggests a short spoken reply to the other person's latest question
- **Japanese meeting mode** — each answer shows four parts: an English translation of what the client said, the Japanese answer, its romaji pronunciation to read aloud, and the English meaning of what you're saying
- **Anti-repetition** — answers avoid restating what you already said in the meeting
- **Side panel UI** — docks beside the browser; does not overlay the meeting page
- **Multiple AI providers** — Anthropic Claude, Google Gemini, OpenAI, or local Ollama (Qwen, Mistral, etc.)

## Requirements

- **Google Chrome** 114+ (Side Panel API)
- **Google Meet** or **Zoom in the browser** (not the desktop Zoom app)
- **Microphone** permission for your voice
- **Meet captions (CC)** enabled for best "others" transcription on Google Meet
- An **AI provider** configured in Settings (Anthropic, Gemini, or OpenAI API key, or local Ollama)

## Installation

1. Clone or download this repository
2. Open Chrome and go to `chrome://extensions`
3. Enable **Developer mode** (top right)
4. Click **Load unpacked** and select the `voice2text-extension` folder
5. Pin the extension from the toolbar

## Quick start

### 1. Prepare your meeting brief (before joining)

1. Click the extension icon to open the **side panel**
2. Fill in **Meeting brief**:
   - **Subject** — e.g. `Product demo with Acme Corp`
   - **Content** — your role, product details, pricing, talking points, FAQ answers, constraints
3. Click **Save brief** — status must show **Saved** (green)

You can also edit the brief in **Settings** (⚙ button).

### 2. Join the meeting

1. Open [Google Meet](https://meet.google.com) or [Zoom](https://zoom.us) in Chrome
2. On Google Meet, enable **captions** (CC button at the bottom)
3. Use **headphones** to reduce echo between mic and speakers

### 3. Start transcribing

1. Open the side panel
2. Click **Start** (requires a saved brief)
3. Allow microphone access when prompted

Transcript lines appear in chronological order. When the same speaker talks consecutively, speaker/time labels are hidden on continued lines.

### 4. Generate an answer

When someone asks a question:

1. Click **Answer**
2. The extension detects the latest question from another speaker
3. A suggested reply appears based on your **meeting brief** and the live transcript
4. Click **Copy** to paste into chat or use as a speaking guide

## Meeting brief example

```
I am Alex, sales engineer at CloudApp.

Product: CloudApp Pro — $49/user/month, annual billing.
Features: SSO, 99.9% SLA, EU data residency.
We do NOT support on-premise installs.

Goal: qualify budget and timeline, offer 14-day trial.
```

If someone asks *"How much does it cost?"*, Answer might suggest:

> CloudApp Pro is $49 per user per month on annual billing. I can send a breakdown after this call.

## AI providers

Configure in **Settings → AI Answer**. Enter your own API key for the provider you pick — keys are stored only on your device (`chrome.storage.local`) and are never synced or bundled.

| Provider | Setup |
|----------|--------|
| **Anthropic Claude** (default) | [Get an API key](https://console.anthropic.com) — add your `sk-ant-...` key. Uses the Claude Opus 4.8 model. |
| **Google Gemini** | [Get a free API key](https://aistudio.google.com/apikey) |
| **OpenAI** | Add your `sk-...` API key |
| **Ollama (local)** | Run models locally — no cloud API key needed |

### Ollama setup

1. Install [Ollama](https://ollama.com)
2. Pull a model:
   ```bash
   ollama pull qwen3:4b
   ```
3. **Enable CORS** so the Chrome extension can connect (required):
   ```powershell
   # Windows (PowerShell)
   $env:OLLAMA_ORIGINS="*"
   ollama serve
   ```
   ```bash
   # Mac / Linux
   OLLAMA_ORIGINS="*" ollama serve
   ```
4. In Settings, choose **Ollama (local)**, set URL (`http://localhost:11434`), and pick a model (Qwen3 1.7B–14B, Mistral, Llama, etc.)
5. Click **Refresh** to list installed models

If you see **403 Forbidden**, Ollama is blocking the extension — restart with `OLLAMA_ORIGINS=*`.

## Google Meet vs Zoom

| | Google Meet | Zoom (browser) |
|---|-------------|----------------|
| **Your voice** | Microphone (Web Speech API) | Microphone (Web Speech API) |
| **Others' voice** | Meet live captions (enable CC) | Closed captions or tab audio |
| **Recommended** | Headphones + CC on | Google Cloud STT key in Settings (optional) |

## How it works

```
Meeting tab (content script)
  ├── Mic → Web Speech API → "You"
  └── Meet CC / captions DOM → other speakers

Background service worker
  ├── Relays transcript to side panel
  ├── Buffers session state
  └── Calls AI (Claude / Gemini / OpenAI / Ollama) with brief + transcript

Side panel
  ├── Meeting brief (saved before Start)
  ├── Live transcript feed
  └── Answer suggestions
```

**Answer generation rules:**

- Uses your **meeting brief** as the source of facts — does not invent pricing, features, or commitments
- Includes recent transcript for context
- Lists what **you already said** and instructs the AI not to repeat it
- Only restates prior points if the other person explicitly asks to repeat or clarify

## Settings

| Setting | Description |
|---------|-------------|
| Language | Speech recognition language (BCP-47) |
| Show interim results | In-progress text for your voice while speaking |
| Meeting brief | Background info for Answer (also editable in side panel) |
| Your name | Your speaker label in the transcript — also personalizes AI answers |
| AI provider | Anthropic Claude, Gemini, OpenAI, or Ollama |
| API key | Your own key for the chosen provider (stored locally, never synced) |
| Ollama URL / model | Local server and model name |
| Google Cloud API key | Optional — tab audio STT for Zoom |

## Project structure

```
voice2text-extension/
├── manifest.json
├── icons/
└── src/
    ├── background/
    │   ├── service-worker.js   # Tab capture, message relay, transcript buffer
    │   └── ai.js               # Answer generation (Gemini / OpenAI / Ollama)
    ├── content/
    │   └── content.js          # Mic recognition + Meet/Zoom caption scraping
    ├── offscreen/
    │   └── offscreen.js        # Tab audio processing (Zoom fallback)
    ├── sidepanel/
    │   ├── sidepanel.html      # Main UI
    │   ├── sidepanel.js
    │   └── sidepanel.css
    └── options/
        ├── options.html        # Settings page
        └── options.js
```

## Permissions

| Permission | Purpose |
|------------|---------|
| `sidePanel` | Side panel UI |
| `tabCapture` | Capture meeting tab audio (Zoom fallback) |
| `offscreen` | Process tab audio in background |
| `storage` | Save settings and meeting brief |
| `scripting` | Inject content script when needed |
| `activeTab` | Access the active meeting tab |

## Limitations

- **Chrome only** — relies on Web Speech API and Side Panel API
- **Browser Zoom only** — does not work with the desktop Zoom app
- Meet caption DOM selectors may change when Google updates their UI
- Caption quality depends on Meet/Zoom built-in captions
- AI answers require a configured provider and saved meeting brief
- Google Cloud Speech-to-Text (optional) incurs costs on Google's side
- Headphones strongly recommended to avoid echo and duplicate lines

## Privacy

- Your voice is processed by Chrome's built-in speech recognition (sent to Google servers by the browser)
- Meet captions are read from the page DOM — not sent to third parties for transcription
- Tab audio with Google Cloud STT is sent to Google only if you configure an API key
- AI answers are sent to the provider you choose (Anthropic, Gemini, OpenAI, or local Ollama)
- Meeting brief, settings, and API keys are stored locally in Chrome storage on your device; API keys are never synced

## License

MIT
