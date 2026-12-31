import { useEffect, useState } from "react";
import { fetchGameSummary } from "../api/client";
import { teamLabel } from "../lib/labels";
import type { GameSummaryProjection, PlayerStanding, TeamId } from "../../../shared/contracts/wsMessages";
import styles from "./GameSummaryDashboard.module.css";

const RANK_MEDALS = ["🥇", "🥈", "🥉"];

/**
 * The end-of-game recap — MVP, both teams' point rankings, the most-
 * laughed-at and most-disliked submitted prompts (with who wrote them),
 * and who started their turn fastest. See GET /rooms/:roomId/results /
 * roomService.ts's getGameSummary for where this data comes from.
 *
 * Deliberately self-contained: fetches on mount and renders nothing
 * (not even a visible error) while loading or if the room has no
 * summary to show, so dropping this into HostView/PlayView's existing
 * "Game over" screens can't break anything already there — this is
 * purely additive content underneath it.
 */
export function GameSummaryDashboard({ roomId }: { roomId: string }): JSX.Element | null {
  const [summary, setSummary] = useState<GameSummaryProjection | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setSummary(null);
    fetchGameSummary(roomId)
      .then((result) => {
        if (!cancelled) setSummary(result);
      })
      .catch(() => {
        // Non-critical recap content — a failed fetch just means nothing
        // extra renders, not an error state worth surfacing.
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [roomId]);

  if (loading) {
    return (
      <p className={styles.loading} data-testid="summary-loading">
        Tallying the results…
      </p>
    );
  }
  if (!summary) return null;

  const team1 = summary.standings.filter((s) => s.teamId === "team-1");
  const team2 = summary.standings.filter((s) => s.teamId === "team-2");
  const hasHighlights = summary.funniestPrompt || summary.mostDislikedPrompt;

  return (
    <div className={styles.dashboard} data-testid="game-summary-dashboard">
      {summary.mvp && (
        <section className={styles.mvpCard} data-testid="mvp-card">
          <p className={styles.mvpCrown}>👑</p>
          <p className={styles.mvpLabel}>Game MVP</p>
          <p className={styles.mvpName}>{summary.mvp.displayName}</p>
          <p className={styles.mvpTeam}>{teamLabel(summary.mvp.teamId)}</p>
          <p className={styles.mvpBreakdown}>
            {summary.mvp.points} pts · {summary.mvp.acceptedPrompts} prompt{summary.mvp.acceptedPrompts === 1 ? "" : "s"} nailed
            {summary.mvp.propsReceived > 0 && ` · ${summary.mvp.propsReceived} props`}
          </p>
        </section>
      )}

      <section className={styles.standings} data-testid="standings-list">
        <StandingsColumn teamId="team-1" players={team1} />
        <StandingsColumn teamId="team-2" players={team2} />
      </section>

      {hasHighlights && (
        <section className={styles.highlights}>
          {summary.funniestPrompt && (
            <div className={styles.highlightCard} data-testid="funniest-prompt-card">
              <p className={styles.highlightEmoji}>😂</p>
              <p className={styles.highlightLabel}>Crowd favorite</p>
              <p className={styles.highlightText}>&ldquo;{summary.funniestPrompt.text}&rdquo;</p>
              <p className={styles.highlightAuthor}>
                — {summary.funniestPrompt.authorDisplayName}, {summary.funniestPrompt.reactionCounts["😂"]} 😂
              </p>
            </div>
          )}
          {summary.mostDislikedPrompt && (
            <div className={styles.highlightCard} data-testid="most-disliked-prompt-card">
              <p className={styles.highlightEmoji}>👎</p>
              <p className={styles.highlightLabel}>Tough crowd</p>
              <p className={styles.highlightText}>&ldquo;{summary.mostDislikedPrompt.text}&rdquo;</p>
              <p className={styles.highlightAuthor}>
                — {summary.mostDislikedPrompt.authorDisplayName}, {summary.mostDislikedPrompt.reactionCounts["👎"]} 👎
              </p>
            </div>
          )}
        </section>
      )}

      {summary.fastestStart && (
        <section className={styles.fastestStart} data-testid="fastest-start-card">
          <span className={styles.fastestStartEmoji}>⚡</span>
          <span>
            <strong>{summary.fastestStart.displayName}</strong> ({teamLabel(summary.fastestStart.teamId)}) grabbed the clue
            fastest — {summary.fastestStart.seconds.toFixed(1)}s
          </span>
        </section>
      )}
    </div>
  );
}

function StandingsColumn({ teamId, players }: { teamId: TeamId; players: PlayerStanding[] }): JSX.Element {
  return (
    <div className={teamId === "team-1" ? `${styles.standingsColumn} ${styles.standingsColumnTeam1}` : `${styles.standingsColumn} ${styles.standingsColumnTeam2}`}>
      <p className={styles.standingsColumnTitle}>{teamLabel(teamId)}</p>
      {players.length === 0 ? (
        <p className={styles.standingsEmpty}>Nobody here</p>
      ) : (
        <ol className={styles.standingsOrderedList}>
          {players.map((player, index) => (
            <li key={player.playerId} className={styles.standingsRow}>
              <span className={styles.standingsRank}>{RANK_MEDALS[index] ?? index + 1}</span>
              <span className={styles.standingsName}>{player.displayName}</span>
              <span className={styles.standingsPoints}>{player.points}</span>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
