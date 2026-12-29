import { create } from "zustand";

/**
 * Shared between FishHostDirector (drives it, outside the Canvas — it
 * just calls the browser's SpeechSynthesis API) and SwimmingFish (reads
 * it, inside the Canvas — reacts by facing the camera and animating its
 * mouth). Zustand works fine across that boundary since it's plain React
 * state, independent of the Three.js render loop.
 */
interface FishVoiceState {
  speakingFishIndex: number | null;
  setSpeaking: (index: number | null) => void;
}

export const useFishVoiceStore = create<FishVoiceState>((set) => ({
  speakingFishIndex: null,
  setSpeaking: (index) => set({ speakingFishIndex: index }),
}));
