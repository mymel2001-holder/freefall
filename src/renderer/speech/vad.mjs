// Energy-based voice activity detection with an adaptive noise floor.
export const FRAME_SIZE = 480; // 30 ms at 16 kHz

export function createVad({ sampleRate = 16000, silenceMs = 900, sensitivity = 0.5, maxMs = 30000 } = {}) {
  const frameMs = (FRAME_SIZE / sampleRate) * 1000;
  const factor = 4 - 2.5 * sensitivity;
  const minimum = 0.02 - 0.017 * sensitivity;
  let floor = 0.003;
  let speaking = false;
  let preRoll = [];
  let frames = [];
  let voiced = 0;
  let run = 0;
  let quietMs = 0;

  const rms = (frame) => Math.sqrt(frame.reduce((sum, v) => sum + v * v, 0) / frame.length);

  function finish() {
    const enough = voiced * frameMs >= 240;
    const samples = new Float32Array(frames.reduce((n, f) => n + f.length, 0));
    frames.reduce((offset, f) => { samples.set(f, offset); return offset + f.length; }, 0);
    speaking = false;
    frames = [];
    preRoll = [];
    voiced = run = quietMs = 0;
    return enough ? { type: 'end', samples } : { type: 'discard' };
  }

  return {
    /** Returns {level} plus an optional event: start, end (with samples) or discard. */
    push(frame) {
      const level = rms(frame);
      const loud = level > Math.max(minimum, floor * factor);
      if (!speaking) {
        preRoll.push(frame);
        if (preRoll.length > 12) preRoll.shift();
        if (loud) run++;
        else { run = 0; floor = floor * 0.95 + level * 0.05; }
        if (run < 3) return { level };
        speaking = true;
        frames = preRoll.slice();
        voiced = run;
        quietMs = 0;
        return { level, event: { type: 'start' } };
      }
      frames.push(frame);
      if (loud) { voiced++; quietMs = 0; } else quietMs += frameMs;
      if (quietMs >= silenceMs || frames.length * frameMs >= maxMs) return { level, event: finish() };
      return { level };
    }
  };
}
