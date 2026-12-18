# Architecture

```
renderer (sandboxed, no Node)  --allowlisted IPC-->  main process
                                                       ├─ AgentController ── AI client ── your endpoint
                                                       │        └─ ActionExecutor ── platform adapter ── OS input
                                                       ├─ ScreenshotManager / ScreenChangeDetector
                                                       └─ Whisper engine (local process)
```

## Agent loop (`src/main/agent/agentController.js`)

1. A typed or spoken instruction cancels any current run and starts a new one.
2. In desktop control, a screenshot is attached. Only the newest is kept.
3. The model answers with text or tool calls. Calls are validated against `src/shared/schemas/tools.js`. For models without native tool calling, `src/services/ai/textTools.js` puts the tools in the prompt, rewrites the history, and parses a call only when it ends the reply.
4. At most one mouse or keyboard action runs per turn.
5. The app waits for the screen to settle, captures it again and returns it for verification.
6. `finish_task` is refused until the model has seen the screen after its last action.

## Checks before any input (`src/main/automation`)

Consent → adapter available → confidence not low → coordinates inside the screenshot → not a password field or terminal → approval if consequential → target area unchanged since the screenshot → our own window moved aside → user has not taken the mouse → pointer not captured. Actions are serialised and never retried.

## Extending

- **Another provider:** add an entry to `src/services/ai/adapters.js`.
- **Another speech engine:** implement `locate()` and `transcribe(samples, options)` like `WhisperCppEngine`.
- **Another platform adapter:** implement `available, state, move, click, drag, scroll, key, type, cancel, dispose`.
- **Another tool:** add its schema to `tools.js` and, for input tools, a handler in `actionRegistry.js`.

## Security

`contextIsolation`, `sandbox` and no `nodeIntegration`; a strict content security policy over a private `app://` protocol; navigation and new windows denied; IPC checked by sender, window role and channel; model text rendered as DOM text only; native helpers accept a fixed set of operations. No path leads from model output to a shell or to code evaluation.

## Layout

```
src/main/          app wiring, windows, IPC, permissions, agent, automation, capture, desktop adapters
src/preload/       the renderer's only bridge
src/renderer/      app, components, panels, overlays, speech (capture and voice detection), styles
src/services/      ai, speech (Whisper and models), storage
src/shared/        constants, tool schemas, JSDoc types
src/tests/         unit and end-to-end
native/            macOS (Swift) and Windows (PowerShell) input helpers
```
