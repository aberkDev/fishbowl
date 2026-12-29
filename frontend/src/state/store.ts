import { create } from "zustand";
import type { PlayerProjection, RoomStateProjection, RoomStatus } from "../../../shared/contracts/wsMessages";

/**
 * Global client state. This is the seam where WebSocket "room-state"
 * pushes get applied — both HostView and PlayView read the same roster
 * out of here, each rendered through its own component.
 */
interface FishbowlState {
  helloMessage: string | null;
  setHelloMessage: (message: string) => void;

  roomId: string | null;
  joinCode: string | null;
  /** Only set on the player that owns this browser tab — the host never joins as a player. */
  playerId: string | null;
  players: PlayerProjection[];
  /** "lobby" until the first-joined player starts the game. */
  status: RoomStatus;

  setRoom: (roomId: string, joinCode: string) => void;
  setPlayerId: (playerId: string) => void;
  applyRoomState: (state: RoomStateProjection) => void;
  leaveRoom: () => void;
}

export const useFishbowlStore = create<FishbowlState>((set) => ({
  helloMessage: null,
  setHelloMessage: (message) => set({ helloMessage: message }),

  roomId: null,
  joinCode: null,
  playerId: null,
  players: [],
  status: "lobby",

  setRoom: (roomId, joinCode) => set({ roomId, joinCode }),
  setPlayerId: (playerId) => set({ playerId }),
  applyRoomState: (state) =>
    set({ roomId: state.roomId, joinCode: state.joinCode, players: state.players, status: state.status }),
  leaveRoom: () => set({ roomId: null, joinCode: null, playerId: null, players: [], status: "lobby" }),
}));
