import { create } from "zustand";

/**
 * Shared between FishHostDirector (drives it, outside the Canvas) and
 * SwimmingFish (reads it, inside the Canvas — reacts by facing the camera
 * and animating its mouth). Zustand works fine across that boundary since
 * it's plain React state, independent of the Three.js render loop.
 */
interface FishVoiceState {
  speakingFishIndex: number | null;
  setSpeaking: (index: number | null) => void;
  /**
   * 0-1, sampled from the actual playing audio clip's live volume (see
   * host/fishVoicePlayback.ts) so the mouth can move with the real words
   * instead of a generic pulse. Stays 0 when the fallback browser
   * SpeechSynthesis voice is speaking instead (no audio buffer to sample).
   */
  speakingAmplitude: number;
  setSpeakingAmplitude: (amplitude: number) => void;
}

export const useFishVoiceStore = create<FishVoiceState>((set) => ({
  speakingFishIndex: null,
  setSpeaking: (index) => set({ speakingFishIndex: index, speakingAmplitude: 0 }),
  speakingAmplitude: 0,
  setSpeakingAmplitude: (amplitude) => set({ speakingAmplitude: amplitude }),
}));
