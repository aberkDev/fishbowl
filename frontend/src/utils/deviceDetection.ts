/**
 * Heuristic device-type detection so the app can send people straight to
 * the right screen (TV host vs. player phone) instead of making them
 * choose. No single signal is reliable on its own (iPadOS masks its UA as
 * "Mac", some Android TV browsers include "Mobile"), so this combines a
 * few:
 *  - A classic mobile-UA regex (covers the common phone case directly).
 *  - Coarse pointer + touch support (covers phones/tablets whose UA
 *    doesn't self-identify, e.g. modern iPadOS).
 * Anything that matches neither (desktop/laptop browsers, and most smart
 * TV / set-top browsers) is treated as the host device.
 */
export function isMobileDevice(): boolean {
  if (typeof navigator === "undefined") return false;

  const ua = navigator.userAgent || "";
  if (/Android|iPhone|iPod|Mobile|Windows Phone/i.test(ua)) return true;

  // iPadOS 13+ reports a desktop-Mac-like UA, so fall back to a touch
  // check for anything that looks like Apple hardware with touch points.
  if (/iPad/i.test(ua)) return true;
  const isLikelyIPad =
    navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1;
  if (isLikelyIPad) return true;

  const hasCoarsePointer =
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(pointer: coarse)").matches;
  const hasTouch = navigator.maxTouchPoints > 0;

  return hasCoarsePointer && hasTouch;
}
