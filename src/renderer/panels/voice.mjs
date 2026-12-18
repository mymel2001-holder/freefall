import { $ } from '../components/dom.mjs';
import { AudioCapture, voiceCommand } from '../speech/audioCapture.mjs';

/** Ties the microphone to the Voice Input setting. Off means the mic is never opened. */
export function createVoice({ app, call, toast, addToDraft }) {
  let muted = false;
  let pending = 0;
  let speaking = false;
  let queue = Promise.resolve();
  let activeKey = '';

  const capture = new AudioCapture({
    onLevel: (level) => { $('meter-fill').style.width = `${Math.min(100, level * 600)}%`; },
    onSpeech: (value) => { speaking = value; show(); },
    onDisconnect: () => {
      muted = true;
      toast('The microphone disconnected.');
      show();
    },
    onUtterance: (samples) => {
      pending++;
      show();
      // One transcription at a time, in the order spoken.
      queue = queue.then(() => transcribe(samples)).finally(() => { pending--; show(); });
    }
  });

  async function transcribe(samples) {
    if (!app.data.settings.speech.voiceInput) return;
    let text;
    try {
      text = await call('speech:transcribe', samples.buffer);
    } catch {
      return; // already reported
    }
    if (!text || !app.data.settings.speech.voiceInput) return;
    const command = voiceCommand(text);
    if (command && app.state.status !== 'idle') await call(command).catch(() => {});
    else if (app.data.settings.speech.autoSend) await call('chat:send', text).catch(() => addToDraft(text));
    else addToDraft(text);
  }

  function show() {
    const enabled = app.data.settings.speech.voiceInput;
    const mic = $('mic-button');
    mic.hidden = !enabled;
    mic.setAttribute('aria-pressed', String(capture.active));
    $('voice-status').hidden = !enabled;
    $('voice-text').textContent = pending ? 'Transcribing…'
      : speaking ? 'Hearing you…'
        : capture.active ? 'Listening'
          : !ready() ? 'Voice needs setup in Settings → Speech' : 'Microphone muted';
  }

  const ready = () => !!app.data.speech.binary && app.data.speech.modelReady;

  async function sync() {
    const { speech } = app.data.settings;
    const key = JSON.stringify([speech.microphoneId, speech.silenceMs, speech.sensitivity]);
    if (!speech.voiceInput) {
      muted = false;
      capture.stop();
    } else if (!muted && ready()) {
      if (capture.active && key !== activeKey) capture.stop();
      activeKey = key;
      show();
      try {
        await capture.start({ deviceId: speech.microphoneId, silenceMs: speech.silenceMs, sensitivity: speech.sensitivity });
      } catch (error) {
        muted = true;
        toast(error.message);
      }
    } else if (!ready()) {
      capture.stop();
    }
    show();
  }

  return {
    sync,
    toggle() {
      if (!app.data.settings.speech.voiceInput) return toast('Voice Input is off. Switch to Voice first.');
      if (capture.active) { muted = true; capture.stop(); show(); return undefined; }
      if (!ready()) return toast('Install whisper.cpp and a model first (Settings → Speech).');
      muted = false;
      return sync();
    }
  };
}
