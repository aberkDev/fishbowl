import { getSharedAudioContext } from "./audioContext";
import { useFishVoiceStore } from "./fishVoiceStore";

/**
 * A short, cheerful "waiting for players" loop for the host/TV screen,
 * generated entirely with the Web Audio API — a plucky major-key
 * arpeggio, a walking bass pulse, and a ticking hi-hat — rather than a
 * licensed/downloaded audio file. Nothing to clear usage rights on and
 * nothing to fetch, consistent with owning the full stack.
 *
 * Automatically ducks under the fish hosts' own voice lines (see the
 * fishVoiceStore subscription below) so the announcer always reads over
 * the music, the way a real game show mixes it.
 */

const BPM = 128;
const BEAT_SECONDS = 60 / BPM;
const STEP_SECONDS = BEAT_SECONDS / 2; // 8th notes
const LOOKAHEAD_MS = 25;
const SCHEDULE_AHEAD_SECONDS = 0.15;
const NORMAL_GAIN = 0.16;
const DUCKED_GAIN = 0.03;
const GAIN_RAMP_SECONDS = 0.3;

// A bright, friendly C major arpeggio (C5 E5 G5 C6, up and back down) over
// a simple two-note walking bass (C3, rest, G3, rest) — nothing fancy,
// just something pleasant enough not to get old fast at low volume.
const ARPEGGIO_HZ = [523.25, 659.25, 783.99, 1046.5, 783.99, 659.25, 523.25, 659.25];
const BASS_HZ = [130.81, 0, 196.0, 0];

let masterGain: GainNode | null = null;
let schedulerId: ReturnType<typeof setInterval> | null = null;
let nextStepTime = 0;
let stepIndex = 0;

function playPluck(
  ctx: AudioContext,
  destination: AudioNode,
  freqHz: number,
  startAt: number,
  duration: number,
  peakGain: number,
): void {
  const osc = ctx.createOscillator();
  osc.type = "triangle";
  osc.frequency.value = freqHz;

  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0, startAt);
  gain.gain.linearRampToValueAtTime(peakGain, startAt + 0.01);
  gain.gain.exponentialRampToValueAtTime(0.0001, startAt + duration);

  osc.connect(gain);
  gain.connect(destination);
  osc.start(startAt);
  osc.stop(startAt + duration + 0.02);
}

function playTick(ctx: AudioContext, destination: AudioNode, startAt: number): void {
  const bufferSize = Math.max(1, Math.floor(ctx.sampleRate * 0.03));
  const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < bufferSize; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / bufferSize);

  const noise = ctx.createBufferSource();
  noise.buffer = buffer;
  const filter = ctx.createBiquadFilter();
  filter.type = "highpass";
  filter.frequency.value = 6000;
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0.1, startAt);
  gain.gain.exponentialRampToValueAtTime(0.0001, startAt + 0.03);

  noise.connect(filter);
  filter.connect(gain);
  gain.connect(destination);
  noise.start(startAt);
  noise.stop(startAt + 0.03);
}

function scheduleDueSteps(ctx: AudioContext, destination: AudioNode): void {
  while (nextStepTime < ctx.currentTime + SCHEDULE_AHEAD_SECONDS) {
    const arpFreq = ARPEGGIO_HZ[stepIndex % ARPEGGIO_HZ.length];
    playPluck(ctx, destination, arpFreq, nextStepTime, STEP_SECONDS * 0.9, 0.09);
    playTick(ctx, destination, nextStepTime);

    if (stepIndex % 2 === 0) {
      const bassFreq = BASS_HZ[(stepIndex / 2) % BASS_HZ.length];
      if (bassFreq > 0) playPluck(ctx, destination, bassFreq, nextStepTime, STEP_SECONDS * 1.8, 0.07);
    }

    nextStepTime += STEP_SECONDS;
    stepIndex += 1;
  }
}

// Registered once at module load (not per-start) — a no-op while
// masterGain is null, i.e. whenever the music isn't actually playing.
useFishVoiceStore.subscribe((state) => {
  const ctx = getSharedAudioContext();
  if (!masterGain || !ctx) return;
  const target = state.speakingFishIndex !== null ? DUCKED_GAIN : NORMAL_GAIN;
  masterGain.gain.cancelScheduledValues(ctx.currentTime);
  masterGain.gain.linearRampToValueAtTime(target, ctx.currentTime + GAIN_RAMP_SECONDS);
});

/**
 * Starts the loop. Call this from inside a real user gesture's own call
 * stack (e.g. a button's onClick, before any `await`) — browsers block
 * audio from starting any other way. Safe to call again while already
 * playing; later calls are a no-op.
 */
export function startGameShowMusic(): void {
  const ctx = getSharedAudioContext();
  if (!ctx || masterGain) return;

  if (ctx.state === "suspended") ctx.resume().catch(() => undefined);

  masterGain = ctx.createGain();
  masterGain.gain.value = useFishVoiceStore.getState().speakingFishIndex !== null ? DUCKED_GAIN : NORMAL_GAIN;
  masterGain.connect(ctx.destination);

  nextStepTime = ctx.currentTime + 0.05;
  stepIndex = 0;
  scheduleDueSteps(ctx, masterGain);
  schedulerId = setInterval(() => {
    if (masterGain) scheduleDueSteps(ctx, masterGain);
  }, LOOKAHEAD_MS);
}

export function stopGameShowMusic(): void {
  if (schedulerId !== null) {
    clearInterval(schedulerId);
    schedulerId = null;
  }
  masterGain?.disconnect();
  masterGain = null;
}
