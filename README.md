# Freefall

A desktop AI assistant you can talk or type to. It can look at your screen, plan steps, and operate the mouse and keyboard through a small set of validated tools, while you watch and can interrupt at any time.

> **AI-assisted project.** This application and its documentation were written with the help of an AI coding assistant. Review the code before relying on it. It controls your computer, and the AI model driving it can make mistakes.

Freefall is an independent implementation. It is not affiliated with OpenAI and uses no third-party branding or private code. Speech recognition uses OpenAI's open-source Whisper models through [whisper.cpp](https://github.com/ggml-org/whisper.cpp), running locally.

## Status

| Area | Verified how |
| --- | --- |
| Chat, settings, connection test, streaming, errors | Automated tests and a run of the real app against a mock endpoint |
| Voice capture → voice detection → engine → chat | Real app with a fake microphone and a **stand-in** Whisper binary. Real Whisper has not been run. |
| Screenshot → tool call → highlight overlay | Real app with a **synthetic** screen image |
| Mouse and keyboard tools, approvals, cancel, takeover | Unit tests with a fake input adapter. **Real input has not been exercised.** |
| macOS input helper | Compiles; status query and permission refusal checked |
| Windows and Linux adapters | **Not run at all** |
| Real AI provider | **Not tried** |

## Quick start (macOS)

```bash
xcode-select --install      # Swift compiler, if you do not have it
brew install whisper-cpp    # only needed for voice input
npm install
npm start
```

Then, in **Settings**:

1. **AI provider & endpoint**: base URL, API key, then **Chat & vision models**. Press **Test connection**.
2. For voice: **Whisper model & microphone** → **Download** a model, then switch the input mode to **Voice**.
3. For desktop control: press **Start desktop control**, allow it, and grant Screen Recording and Device Control and Data Access (called Accessibility before macOS 27).

Full instructions are in [docs/SETUP.md](docs/SETUP.md) and [docs/PERMISSIONS.md](docs/PERMISSIONS.md). The design is described in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Features

- Floating, collapsible panel with light and dark themes
- Text input, or hands-free voice input with local Whisper; the choice is remembered
- Any OpenAI-compatible chat-completions endpoint (and Azure OpenAI), with images; tool calls can be native or text-based, so models without tool support work too
- Tools: left, right and middle click, move, drag and drop, type, key press, scroll, on-screen marks (circle, line, arrow, curve, rectangle, ellipse, polygon), screenshot, reply, ask, finish
- Approval prompts for consequential actions; pause, resume, stop; global emergency shortcut
- Click-through action overlays and an activity history
- API key encrypted with the OS keychain; screenshots and recordings are not kept

## Using it

| Shortcut (macOS / others) | Action |
| --- | --- |
| ⌘⇧. / Ctrl+Shift+. | Emergency stop |
| ⌘⇧U / Ctrl+Shift+U | Release the cursor |
| ⌘⌥P / Ctrl+Alt+P | Pause or resume |
| ⌘⇧Space / Ctrl+Shift+Space | Show or hide Freefall |
| ⌘⌥M / Ctrl+Alt+M | Mute or unmute the microphone |

Moving your mouse while the agent is working pauses it. In voice mode, saying just "stop", "pause" or "resume" acts immediately. Press ↑ in an empty text box, or **Edit** on a message, to correct an instruction.

## Commands

```bash
npm start          # build the native helper and launch
npm test           # unit tests
npm run test:e2e   # drives the real app (opens windows briefly)
npm run pack       # unpacked application in dist/
npm run dist       # installers (dmg/zip, nsis, AppImage), built on the matching OS
```

## Limitations

- **Safety checks are heuristics.** Consequential actions are recognised from the model's own flag, the target description and the shortcut. A misdescribed button can slip through. Use "Ask before acting: Every action" for sensitive work.
- **Prompt injection** from on-screen content is discouraged by instruction, not prevented. The limits that are enforced in code are the fixed tool list, no terminal or password-field typing, and approvals.
- **Pointer capture** cannot be queried on macOS; it is inferred from a hidden cursor in a full-screen app.
- **Terminal blocking** goes by application name. A terminal built into another app (such as an editor) is not recognised.
- **Screen change detection** compares small thumbnails, so very small changes can be missed. While idle it only records that something changed; a fresh screenshot is taken with your next request.
- **Your own window** is made transparent during captures and hidden if the agent needs to click where it sits.
- **Voice** uses energy-based voice detection; noisy rooms may need a lower sensitivity. Speech interrupts the current task, including speech from others nearby.
- **Conversation and activity history** are held in memory and are cleared when you quit.
- **Windows and Linux** support is experimental and untested; Wayland is not supported.
- Builds are not code-signed or notarised.
