import { createVad } from './vad.mjs';

/** Continuous listening: emits one Float32Array per utterance. Audio stays in memory. */
export class AudioCapture {
  constructor({ onUtterance, onSpeech, onLevel, onDisconnect }) {
    Object.assign(this, { onUtterance, onSpeech, onLevel, onDisconnect });
    this.stream = null;
    this.context = null;
    this.starting = null;
    this.generation = 0;
  }

  get active() {
    return !!this.stream;
  }

  start(options) {
    if (this.stream) return Promise.resolve();
    this.starting ??= this.#open(options).finally(() => { this.starting = null; });
    return this.starting;
  }

  async #open({ deviceId, silenceMs, sensitivity }) {
    const generation = this.generation;
    const constraints = (id) => ({
      audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, ...(id ? { deviceId: { exact: id } } : {}) }
    });
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia(constraints(deviceId));
    } catch (error) {
      if (deviceId && (error.name === 'OverconstrainedError' || error.name === 'NotFoundError')) {
        stream = await navigator.mediaDevices.getUserMedia(constraints('')); // saved device is gone
      } else {
        throw new Error(error.name === 'NotAllowedError' ? 'Microphone permission was denied.' : `Microphone unavailable: ${error.message || error.name}`);
      }
    }
    // Voice may have been switched off while the permission prompt was open.
    if (generation !== this.generation) return stream.getTracks().forEach((t) => t.stop());
    this.stream = stream;
    try {
      this.context = new AudioContext({ sampleRate: 16000 });
      await this.context.audioWorklet.addModule('../speech/pcm-worklet.js');
      const node = new AudioWorkletNode(this.context, 'pcm-frames', { numberOfOutputs: 0 });
      const vad = createVad({ silenceMs, sensitivity });
      node.port.onmessage = ({ data }) => {
        const { level, event } = vad.push(data);
        this.onLevel?.(level);
        if (event?.type === 'start') this.onSpeech?.(true);
        if (event?.type === 'discard') this.onSpeech?.(false);
        if (event?.type === 'end') { this.onSpeech?.(false); this.onUtterance(event.samples); }
      };
      this.context.createMediaStreamSource(stream).connect(node);
      stream.getAudioTracks()[0].addEventListener('ended', () => {
        this.stop();
        this.onDisconnect?.();
      });
    } catch (error) {
      this.stop();
      throw error;
    }
  }

  stop() {
    this.generation++;
    this.stream?.getTracks().forEach((t) => t.stop());
    this.context?.close().catch(() => {});
    this.stream = null;
    this.context = null;
    this.onLevel?.(0);
    this.onSpeech?.(false);
  }
}

export async function listMicrophones() {
  const devices = await navigator.mediaDevices.enumerateDevices();
  return devices.filter((d) => d.kind === 'audioinput' && d.deviceId !== 'default')
    .map((d, i) => ({ id: d.deviceId, label: d.label || `Microphone ${i + 1}` }));
}

/** Spoken control words are handled locally so they work instantly. */
export function voiceCommand(text) {
  const word = text.toLowerCase().replace(/[^a-z ]/g, '').trim();
  if (['stop', 'stop it', 'cancel', 'freefall stop'].includes(word)) return 'agent:stop';
  if (['pause', 'wait'].includes(word)) return 'agent:pause';
  if (['resume', 'continue'].includes(word)) return 'agent:resume';
  return null;
}
