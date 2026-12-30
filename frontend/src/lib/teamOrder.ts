import type { ActiveTurnProjection, PlayerProjection, TeamId } from "../../../shared/contracts/wsMessages";

export interface TeamOrderEntry {
  player: PlayerProjection;
  isUpNow: boolean;
  isUpNext: boolean;
}

/**
 * This team's own players, in the exact order they'll take their turn —
 * same joinedAt order the backend uses to pick who's up (see
 * `teamNextIndex`'s doc comment in the shared contract). Whoever's at
 * that rotation index is either up right now (if it's this team's
 * active turn) or will be the next time play comes back around to them.
 * Shared by PlayView's team tabs and HostView's side panels so both
 * screens agree on exactly the same "up now"/"up next" calls.
 */
export function computeTeamOrder(
  players: PlayerProjection[],
  teamId: TeamId,
  nextIndex: number,
  activeTurn: ActiveTurnProjection | null,
): TeamOrderEntry[] {
  const roster = players.filter((p) => p.teamId === teamId);
  if (roster.length === 0) return [];
  const upIndex = ((nextIndex % roster.length) + roster.length) % roster.length;
  return roster.map((player, index) => {
    const isUpNow = activeTurn?.teamId === teamId && activeTurn.clueGiverPlayerId === player.playerId;
    return { player, isUpNow, isUpNext: !isUpNow && index === upIndex };
  });
}
