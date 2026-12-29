/**
 * Shared AudioContext for anything under src/host/** that needs one
 * (fish voice amplitude sampling, the gameshow music bed) — browsers cap
 * how many of these can exist, and there's no reason for more than one
 * here anyway.
 */
let shared: AudioContext | null = null;

export function getSharedAudioContext(): AudioContext | null {
  if (typeof window === "undefined") return null;
  const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  if (!shared) shared = new Ctor();
  return shared;
}
