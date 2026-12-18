# Setup

## Requirements

- Node.js 20 or newer
- macOS: Xcode Command Line Tools (`xcode-select --install`)
- Windows: Windows PowerShell 5.1 (included)
- Linux: an X11 session and `xdotool`

```bash
npm install
npm start
```

## Configure the AI endpoint

Settings → **AI provider & endpoint**

| Field | Notes |
| --- | --- |
| Provider type | `OpenAI-compatible`, or `Azure OpenAI` |
| API base URL | The part before `/chat/completions`, e.g. `https://api.openai.com/v1`. Local servers look like `http://localhost:11434/v1` (Ollama) or `http://localhost:1234/v1` (LM Studio). |
| API key | Stored encrypted by the OS. Leave empty if your server needs none. |
| Timeout, retries | Retries apply to model requests only, never to desktop actions. |
| Advanced parameters | JSON merged into each request, e.g. `{"temperature": 0.2}` |

Settings → **Chat & vision models**: the vision model must accept image input, because screenshots and actions share one request.

**Models without tool calling:** Settings → AI provider & endpoint → **Tool calling**. *Text-based* describes the tools in the system prompt and reads a `tool_call` block from the reply. *Automatic* (default) switches to it when the endpoint rejects a request with tools. Some servers silently ignore tools instead, so choose *Text-based* if the model only describes what it would do. Calls go through the same validation and approvals. Small models follow the format less reliably. Leave it blank to use the chat model.

**Test connection** checks the chat model, then probes tool calling and image input and reports each.

A plain `http://` address sends your messages and screenshots unencrypted. Use it only for a server on your own machine.

For development, copy `.env.example` to `.env` to prefill values. `.env` is ignored by git and is not read by packaged builds.

## Install a local Whisper model

1. Install the engine.
   - macOS: `brew install whisper-cpp`
   - Windows / Linux: build or download [whisper.cpp](https://github.com/ggml-org/whisper.cpp), then set the path to `whisper-cli` in Settings.
2. Settings → **Whisper model & microphone** → **Download** next to a model. This needs the internet once; transcription afterwards is offline.

| Model | Size | Use |
| --- | --- | --- |
| tiny / tiny.en | 75 MB | Fastest, least accurate |
| base / base.en | 142 MB | Good default |
| small / small.en | 466 MB | Better accuracy |
| medium | 1.5 GB | Slow on most machines |
| large-v3-turbo | 1.6 GB | Most accurate here |

`.en` models are English only. You can also pick any GGML model file with **Use a model file…**.

3. Switch the input mode to **Voice** and choose a microphone.

## Packaging

```bash
npm run pack    # quick unpacked build in dist/
npm run dist    # installers
```

Build each platform on that platform. whisper.cpp and models are not bundled. For distribution on macOS, configure a Developer ID certificate and notarisation; unsigned builds are blocked by Gatekeeper on other Macs, and macOS may ask for permissions again after every rebuild.

## Troubleshooting

| Problem | Try |
| --- | --- |
| "Accessibility permission is missing" | See [PERMISSIONS.md](PERMISSIONS.md), then restart the app. |
| Screenshots are blank or show only the wallpaper | Grant Screen Recording and restart. |
| "whisper.cpp was not found" | Set the full path in Settings. |
| "does not accept images" | Choose a vision-capable model. |
| Stop shortcut could not be registered | Another app owns it; choose a different one. |
