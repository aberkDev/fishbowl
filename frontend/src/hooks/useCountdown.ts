import { useEffect, useState } from "react";

/**
 * Whole seconds remaining until `endsAt` (an ISO timestamp), ticking
 * every 250ms. Always recomputed from `endsAt` itself rather than
 * counted down independently client-side, so it can't drift from the
 * server's authoritative deadline and resyncs for free the next time a
 * fresh `endsAt` comes in (e.g. a new turn starting). Returns null while
 * `endsAt` is null (a turn that hasn't started yet has nothing to count
 * down).
 */
export function useCountdown(endsAt: string | null): number | null {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!endsAt) return;
    const interval = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(interval);
  }, [endsAt]);

  if (!endsAt) return null;
  return Math.max(0, Math.round((new Date(endsAt).getTime() - now) / 1000));
}
