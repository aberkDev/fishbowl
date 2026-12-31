import { useMuteStore } from "./muteStore";

/**
 * The "waiting for players" music bed for the host/TV screen: two
 * licensed game-show-style tracks (frontend/public/audio/gameshow-music/),
 * alternating back to back for as long as the lobby's up. Stays at one
 * quiet background level throughout — it used to duck lower while a fish
 * host was talking and come back up between lines, but that rise/fall
 * was unwanted, so it now just sits under the voices the whole time.
 */

const TRACK_URLS = ["/audio/gameshow-music/spin-that-wheel.mp3", "/audio/gameshow-music/game-show-airstream.mp3"];

const MUSIC_VOLUME = 0.12;

let currentAudio: HTMLAudioElement | null = null;
let nextTrackIndex = 0;

function targetVolume(): number {
  return useMuteStore.getState().muted ? 0 : MUSIC_VOLUME;
}

function playTrack(index: number): void {
  if (typeof Audio === "undefined") return;

  const audio = new Audio(TRACK_URLS[index % TRACK_URLS.length]);
  audio.volume = targetVolume();
  currentAudio = audio;
  nextTrackIndex = index + 1;

  // Alternates forever: whichever track just finished, start the other
  // one — until stopGameShowMusic() clears currentAudio, at which point
  // this audio's own "ended" (from a deliberate pause further down,
  // which doesn't fire "ended") never gets here anyway.
  audio.addEventListener("ended", () => {
    if (currentAudio === audio) playTrack(nextTrackIndex);
  });

  try {
    const playResult = audio.play() as unknown;
    if (playResult && typeof (playResult as Promise<void>).catch === "function") {
      (playResult as Promise<void>).catch(() => undefined);
    }
  } catch {
    // Best-effort — if a track genuinely can't play, there's nothing
    // more to do here than leave the lobby silent.
  }
}

// Registered once at module load (not per-start) — a no-op while
// currentAudio is null, i.e. whenever the music isn't actually playing.
useMuteStore.subscribe(() => {
  if (currentAudio) currentAudio.volume = targetVolume();
});

/**
 * Starts the alternating loop. Call this from inside a real user
 * gesture's own call stack (e.g. a button's onClick, before any
 * `await`) — browsers block audio from starting any other way. Safe to
 * call again while already playing; later calls are a no-op.
 */
export function startGameShowMusic(): void {
  if (currentAudio) return;
  playTrack(0);
}

export function stopGameShowMusic(): void {
  currentAudio?.pause();
  currentAudio = null;
}
