import { create } from "zustand";

/**
 * One global mute switch for everything under src/host/** that makes
 * sound — the game-show music bed (gameShowMusic.ts) and the fish
 * hosts' voice clips (audioPlayback.ts) both read/subscribe to this so
 * a single button (see HostView's bottom-right mute button) silences
 * both at once, instantly, even mid-line/mid-track.
 */
interface MuteState {
  muted: boolean;
  toggleMuted: () => void;
}

export const useMuteStore = create<MuteState>((set) => ({
  muted: false,
  toggleMuted: () => set((state) => ({ muted: !state.muted })),
}));
