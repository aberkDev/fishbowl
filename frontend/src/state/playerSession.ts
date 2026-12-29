/**
 * Lets a player's phone survive a page refresh mid-lobby without losing
 * their place — the in-memory Zustand store (src/state/store.ts) is wiped
 * on every reload, so the handful of fields needed to reconnect are
 * mirrored into sessionStorage (not localStorage: it should survive a
 * refresh of this tab, but not linger forever once the browser/tab is
 * closed — matching "this session", not "remember me").
 */

const STORAGE_KEY = "fishbowl:player-session";

export interface PlayerSession {
  roomId: string;
  joinCode: string;
  playerId: string;
  displayName: string;
}

export function savePlayerSession(session: PlayerSession): void {
  try {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(session));
  } catch {
    // Storage disabled (private browsing, etc.) — refresh just won't
    // restore the session; joining fresh still works fine.
  }
}

export function loadPlayerSession(): PlayerSession | null {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (
      typeof parsed?.roomId === "string" &&
      typeof parsed?.joinCode === "string" &&
      typeof parsed?.playerId === "string" &&
      typeof parsed?.displayName === "string"
    ) {
      return parsed as PlayerSession;
    }
    return null;
  } catch {
    return null;
  }
}

export function clearPlayerSession(): void {
  try {
    sessionStorage.removeItem(STORAGE_KEY);
  } catch {
    // ignore
  }
}
