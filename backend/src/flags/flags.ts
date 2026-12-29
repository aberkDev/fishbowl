/**
 * Feature flag mechanism — lightweight, local/env-backed.
 *
 * The plan (FOUNDATION-PLAN.md section 9) is explicit that the *existence*
 * of a flag mechanism is non-negotiable even though a SaaS vendor was
 * declined for this project's scale. This module is the whole mechanism:
 * no account, no network call, trivially swappable for a real vendor
 * (LaunchDarkly/Unleash/etc.) later by reimplementing isEnabled() behind
 * the same interface.
 */

export interface FlagContext {
  roomId?: string;
  playerId?: string;
}

function readEnabledFlags(): Set<string> {
  return new Set(
    (process.env.FEATURE_FLAGS_ENABLED ?? "")
      .split(",")
      .map((f) => f.trim())
      .filter(Boolean),
  );
}

// Read fresh on every call (not cached at module load) so flags can change
// without a restart, and so tests can toggle FEATURE_FLAGS_ENABLED freely.
export function isEnabled(flagName: string, _context: FlagContext = {}): boolean {
  return readEnabledFlags().has(flagName);
}
