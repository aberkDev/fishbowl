import { ROUND_TYPES, type PlayerProjection, type RoundOrdinal, type TeamId } from "../../../shared/contracts/wsMessages";

const ROUND_TYPE_LABELS: Record<string, string> = {
  taboo: "Taboo",
  charades: "Charades",
  "one-word": "One word",
};

export function roundLabel(round: RoundOrdinal): string {
  return `Round ${round} — ${ROUND_TYPE_LABELS[ROUND_TYPES[round]]}`;
}

export function teamLabel(teamId: TeamId | null): string {
  if (teamId === "team-1") return "Team 1";
  if (teamId === "team-2") return "Team 2";
  return "no team";
}

export function playerName(players: PlayerProjection[], playerId: string): string {
  return players.find((p) => p.playerId === playerId)?.displayName ?? "Someone";
}
