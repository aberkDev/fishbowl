import { create } from "zustand";

/**
 * Global client state. Kept intentionally tiny at walking-skeleton stage —
 * this is the seam where WebSocket "room-state" pushes get applied once
 * the real game is implemented.
 */
interface FishbowlState {
  helloMessage: string | null;
  setHelloMessage: (message: string) => void;
}

export const useFishbowlStore = create<FishbowlState>((set) => ({
  helloMessage: null,
  setHelloMessage: (message) => set({ helloMessage: message }),
}));
