import { Suspense, lazy, useEffect, useRef, useState, type CSSProperties, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { adjustScore, cancelRoom, createRoom, resolveJoinCode, skipWaitingTurn } from "../api/client";
import { connectToRoomResilient, type ConnectionStatus, type ResilientConnection } from "../ws/socket";
import { useFishbowlStore } from "../state/store";
import { useCountdown } from "../hooks/useCountdown";
import { useRoundPromptFeed } from "../hooks/useRoundPromptFeed";
import { playerName, roundLabel, teamLabel } from "../lib/labels";
import { computeTeamOrder } from "../lib/teamOrder";
import { FishHostDirector } from "../host/FishHostDirector";
import { startGameShowMusic, stopGameShowMusic } from "../host/gameShowMusic";
import { cancelSpeech } from "../host/fishVoices";
import { useFishVoiceStore } from "../host/fishVoiceStore";
import { useMuteStore } from "../host/muteStore";
import { generateJoinQrDataUrl } from "../host/joinQrCode";
import { GameSummaryDashboard } from "../components/GameSummaryDashboard";
import {
  PROMPT_REACTIONS,
  PROMPTS_PER_PLAYER,
  type ActiveTurnProjection,
  type PlayerProjection,
  type ServerToClientMessage,
  type TeamId,
} from "../../../shared/contracts/wsMessages";
import styles from "./HostView.module.css";

// Three.js + drei is ~1MB of the bundle — code-split it so /play never
// pays for it, and so this component's own logic stays unit-testable
// without a real WebGL context (see test/HostView.functional.test.tsx).
const FishbowlScene = lazy(() =>
  import("../three/FishbowlScene").then((m) => ({ default: m.FishbowlScene })),
);

/** Under this many seconds left, the big top-center timer turns urgent (red + pulsing) rather than its normal calm gold. */
const URGENT_SECONDS = 10;

/**
 * The TV host view (`/host`) — the "main screen" everyone in the room
 * looks at. Fullscreen fishbowl animation as a backdrop throughout;
 * before a room exists it's a title screen with a single Start button,
 * and after Start it becomes the live lobby — join code plus every
 * player's name, grouped by the team they've self-organized into.
 *
 * Host sign-in is currently disabled server-side (see the "auth-disabled"
 * flag in backend/src/auth/googleAuth.ts, pending a real Google OAuth
 * client) — createRoom() below simply doesn't send a token, which the
 * backend accepts while that flag is on.
 */
export function HostView(): JSX.Element {
  const {
    roomId,
    joinCode,
    players,
    status,
    currentRound,
    scores,
    activeTurn,
    teamNextIndex,
    acceptedPromptsThisRound,
    setRoom,
    applyRoomState,
    leaveRoom,
  } = useFishbowlStore();
  const [error, setError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [skippingTurn, setSkippingTurn] = useState(false);
  const [joinQrDataUrl, setJoinQrDataUrl] = useState<string | null>(null);
  const [showRecoverForm, setShowRecoverForm] = useState(false);
  const [recoverCode, setRecoverCode] = useState("");
  const [recovering, setRecovering] = useState(false);
  // Which team's "-1 Penalty"/"+1" request is currently in flight — disables
  // that team's own buttons so a slow network can't turn a double-tap into
  // a double adjustment, without blocking the other team's.
  const [adjustingScore, setAdjustingScore] = useState<Record<TeamId, boolean>>({ "team-1": false, "team-2": false });
  // The "+1" correction is deliberately not a plain visible button (see
  // onToggleBonusReveal) — a small toggle next to the score reveals it per
  // team, and using it collapses it again rather than leaving it exposed.
  const [bonusRevealed, setBonusRevealed] = useState<Record<TeamId, boolean>>({ "team-1": false, "team-2": false });
  // The prompts accepted so far *this round*, plus their live reaction
  // tallies — see useRoundPromptFeed. Seeded from the store's own
  // acceptedPromptsThisRound (itself from the latest room-state), so a
  // host that recovers mid-round (see onRecover) sees the full list
  // right away instead of only what's broadcast from here on.
  const { prompts: roundPrompts, handleMessage: handleRoundPromptMessage } = useRoundPromptFeed(
    currentRound,
    acceptedPromptsThisRound,
  );
  // The accepted-prompts list (below) caps its own height and scrolls
  // once it's got enough entries to overflow it — keep it pinned to the
  // newest (bottom-most) entry as more come in, same as a chat log,
  // instead of leaving the host staring at the first prompts of the
  // round while new ones land out of view underneath.
  const correctPromptsListRef = useRef<HTMLUListElement>(null);
  useEffect(() => {
    const list = correctPromptsListRef.current;
    if (list) list.scrollTop = list.scrollHeight;
  }, [roundPrompts]);
  // A behind-the-scenes connectivity check: connectToRoomResilient (see
  // ws/socket.ts) watches the socket's close/error events plus a
  // periodic readyState poll, and reconnects on its own the moment
  // either one trips — reconnecting is itself the "get the latest
  // status" step, since every fresh connection gets the room's current
  // state pushed to it immediately. This is only surfaced in the UI
  // (connectionBanner below) while actually disconnected, so it stays
  // invisible the rest of the time.
  const [connectionStatus, setConnectionStatus] = useState<ConnectionStatus>("connected");
  // A player's tile floods with applauding emoji for a couple seconds
  // whenever they're given props (see "props-given" in handleSocketMessage
  // below) — keyed by an incrementing trigger id per player rather than a
  // plain boolean, so two "Give Props" taps in quick succession each
  // restart the animation instead of the second one being a no-op.
  const [propsFlood, setPropsFlood] = useState<Record<string, number>>({});
  const propsFloodTimeoutsRef = useRef<Record<string, ReturnType<typeof setTimeout>>>({});
  const socketRef = useRef<ResilientConnection | null>(null);
  const secondsRemaining = useCountdown(activeTurn?.endsAt ?? null);
  const muted = useMuteStore((s) => s.muted);
  const toggleMuted = useMuteStore((s) => s.toggleMuted);

  function triggerPropsFlood(targetPlayerId: string): void {
    setPropsFlood((prev) => ({ ...prev, [targetPlayerId]: (prev[targetPlayerId] ?? 0) + 1 }));
    const existingTimeout = propsFloodTimeoutsRef.current[targetPlayerId];
    if (existingTimeout) clearTimeout(existingTimeout);
    propsFloodTimeoutsRef.current[targetPlayerId] = setTimeout(() => {
      setPropsFlood((prev) => {
        const next = { ...prev };
        delete next[targetPlayerId];
        return next;
      });
      delete propsFloodTimeoutsRef.current[targetPlayerId];
    }, 2200);
  }

  /** Cuts off the music bed and whatever the fish are saying, immediately — used on recover (never start either while re-attaching) and whenever the game stops being in the lobby (see the status effect below). */
  function stopAllTalking(): void {
    stopGameShowMusic();
    cancelSpeech();
    useFishVoiceStore.getState().setSpeaking(null);
  }

  useEffect(() => {
    const propsFloodTimeouts = propsFloodTimeoutsRef.current;
    return () => {
      socketRef.current?.close();
      stopAllTalking();
      for (const timeout of Object.values(propsFloodTimeouts)) clearTimeout(timeout);
    };
  }, []);

  // Once the game's actually under way (or over), nobody needs the fish
  // hosts rambling or the waiting-room music bed any more — see
  // <FishHostDirector /> below, which is only ever mounted during
  // "lobby" in the first place, so this mainly just covers the music.
  useEffect(() => {
    if (status !== "lobby") stopAllTalking();
  }, [status]);

  // Only worth showing while people are still joining — once the game's
  // underway the code's no use to a new scanner, and once it's over
  // there's no lobby to join either.
  useEffect(() => {
    if (!joinCode || status !== "lobby") {
      setJoinQrDataUrl(null);
      return;
    }
    let cancelled = false;
    generateJoinQrDataUrl(window.location.origin, joinCode)
      .then((dataUrl) => {
        if (!cancelled) setJoinQrDataUrl(dataUrl);
      })
      .catch(() => {
        if (!cancelled) setJoinQrDataUrl(null);
      });
    return () => {
      cancelled = true;
    };
  }, [joinCode, status]);

  /**
   * One handler for every message this screen's socket can receive,
   * shared by onStart and onRecover below. Besides the usual room-state
   * pushes, this is also where the live "accepted this round" prompt
   * feed (with reactions) and the props-flood animation both get driven
   * — neither "prompt-resolved"/"prompt-reaction-updated" nor
   * "props-given" ever land in RoomStateProjection, only here.
   */
  function handleSocketMessage(message: ServerToClientMessage): void {
    if (message.type === "room-state") {
      applyRoomState(message.state);
    } else if (message.type === "props-given") {
      triggerPropsFlood(message.playerId);
    } else {
      handleRoundPromptMessage(message);
    }
  }

  async function onStart(): Promise<void> {
    // Started synchronously, inside this click handler's own call stack
    // and before any `await` — browsers only allow audio to start from a
    // real user gesture like this one.
    startGameShowMusic();
    setError(null);
    setStarting(true);
    try {
      const room = await createRoom("Host");
      setRoom(room.roomId, room.joinCode);
      setConnectionStatus("connected");
      socketRef.current = connectToRoomResilient(room.roomId, handleSocketMessage, setConnectionStatus);
    } catch (err) {
      setError(`Could not start a room: ${String(err)}`);
    } finally {
      setStarting(false);
    }
  }

  /**
   * Re-attaches this screen to an already-existing room by its join
   * code, instead of creating a new one — for when the host's browser
   * reloaded or crashed mid-game. Reuses the same join-code lookup a
   * phone uses to join (GET /rooms/by-code), then just opens the same
   * watching WebSocket onStart() does; the very next room-state push
   * brings this screen fully back into whatever state the game's
   * actually in (lobby, mid-round, completed — whatever it was).
   *
   * Never starts the music/fish speech itself — recovering is almost
   * always re-attaching to a game already *in progress* (that's the
   * whole point of this form), where neither should be playing at all;
   * stopAllTalking() below covers the rest defensively either way.
   */
  async function onRecover(event: FormEvent): Promise<void> {
    event.preventDefault();
    const code = recoverCode.trim().toUpperCase();
    if (!code) return;

    stopAllTalking();
    setError(null);
    setRecovering(true);
    try {
      const resolved = await resolveJoinCode(code);
      if (!resolved) {
        setError(`No game found with code ${code}.`);
        return;
      }
      setRoom(resolved.roomId, code);
      setConnectionStatus("connected");
      socketRef.current = connectToRoomResilient(resolved.roomId, handleSocketMessage, setConnectionStatus);
      setShowRecoverForm(false);
      setRecoverCode("");
    } catch (err) {
      stopGameShowMusic();
      setError(`Could not recover that game: ${String(err)}`);
    } finally {
      setRecovering(false);
    }
  }

  async function onCancel(): Promise<void> {
    if (!roomId) return;
    setCancelling(true);
    try {
      await cancelRoom(roomId);
    } catch (err) {
      setError(`Could not cancel the game: ${String(err)}`);
      return;
    } finally {
      setCancelling(false);
    }
    socketRef.current?.close();
    socketRef.current = null;
    stopGameShowMusic();
    leaveRoom();
  }

  /** Only shown/usable before the designated clue-giver has tapped "Start" — see skip-waiting-turn's own 409 if that race ever loses anyway. The room-state broadcast the backend sends on success is how this screen (and every phone) actually finds out who's up now; nothing here applies that change locally. */
  async function onSkipWaitingTurn(): Promise<void> {
    if (!roomId) return;
    setSkippingTurn(true);
    try {
      await skipWaitingTurn(roomId);
    } catch (err) {
      setError(`Could not skip that turn: ${String(err)}`);
    } finally {
      setSkippingTurn(false);
    }
  }

  /** A manual correction for whatever a host can't fix any other way — a "-1 Penalty", or undoing one with "+1". The backend clamps at zero and rejects it outside "in-progress"; the room-state broadcast it sends on success is how this (and every other) screen actually sees the new score, same as skip-waiting-turn. */
  async function onAdjustScore(teamId: TeamId, delta: 1 | -1): Promise<void> {
    if (!roomId) return;
    setAdjustingScore((prev) => ({ ...prev, [teamId]: true }));
    try {
      await adjustScore(roomId, teamId, delta);
    } catch (err) {
      setError(`Could not adjust ${teamLabel(teamId)}'s score: ${String(err)}`);
      return;
    } finally {
      setAdjustingScore((prev) => ({ ...prev, [teamId]: false }));
    }
    // Collapse the "+1" back out of sight once it's actually been used —
    // it's meant to stay out of the way, not linger exposed.
    if (delta === 1) setBonusRevealed((prev) => ({ ...prev, [teamId]: false }));
  }

  function onToggleBonusReveal(teamId: TeamId): void {
    setBonusRevealed((prev) => ({ ...prev, [teamId]: !prev[teamId] }));
  }

  const byTeam = (teamId: TeamId | null): PlayerProjection[] => players.filter((p) => p.teamId === teamId);

  /**
   * Whoever's up right after the current turn — always the *other* team
   * from whoever's clue-giving now (teams strictly alternate every turn;
   * see gameEngine.ts), at that team's own next-up rotation position.
   * Same computeTeamOrder logic the side panels' own "Up next" badge
   * uses, so this banner and the panels never disagree.
   */
  function upNextPlayer(turn: ActiveTurnProjection): PlayerProjection | null {
    const otherTeamId: TeamId = turn.teamId === "team-1" ? "team-2" : "team-1";
    const order = computeTeamOrder(players, otherTeamId, teamNextIndex[otherTeamId], turn);
    return order.find((entry) => entry.isUpNext)?.player ?? null;
  }

  const nextUpPlayer = activeTurn ? upNextPlayer(activeTurn) : null;
  const nextUpTeamId: TeamId | null = activeTurn ? (activeTurn.teamId === "team-1" ? "team-2" : "team-1") : null;

  return (
    <>
      <Suspense fallback={null}>
        <FishbowlScene lobby={status === "lobby"} />
      </Suspense>

      {/* Always present, regardless of what's on screen — the one place
          to kill the music bed/fish voices instantly without having to
          find the system volume control on a TV across the room. */}
      <button
        type="button"
        className={styles.muteButton}
        onClick={toggleMuted}
        data-testid="mute-button"
        aria-label={muted ? "Unmute" : "Mute"}
        aria-pressed={muted}
      >
        {muted ? "🔇" : "🔊"}
      </button>

      {!roomId ? (
        <>
          <main className={styles.titleScreen}>
            <h1 className={styles.bigTitle} data-testid="host-title">
              fishbowl
            </h1>
            <p className={styles.tagline}>the party game that lives in a fishbowl</p>
            <button className={styles.startButton} onClick={onStart} disabled={starting} data-testid="start-button">
              {starting ? "Starting…" : "Start"}
            </button>
            {error && (
              <p className={styles.result} data-testid="host-error">
                {error}
              </p>
            )}
          </main>

          {/* Tucked into the corner, out of the way of the Start button —
              this is a recovery path (browser reload/crash mid-game), not
              part of the normal happy path. */}
          <div className={styles.recoverWidget}>
            {!showRecoverForm ? (
              <button
                className={styles.recoverLink}
                onClick={() => setShowRecoverForm(true)}
                data-testid="recover-game-link"
              >
                Recovering a game in progress?
              </button>
            ) : (
              <form className={styles.recoverForm} onSubmit={onRecover} data-testid="recover-game-form">
                <input
                  className={styles.recoverCodeInput}
                  value={recoverCode}
                  onChange={(e) => setRecoverCode(e.target.value)}
                  placeholder="Game code"
                  maxLength={12}
                  autoFocus
                  data-testid="recover-code-input"
                />
                <button
                  type="submit"
                  className={styles.recoverSubmitButton}
                  disabled={recovering || !recoverCode.trim()}
                  data-testid="recover-submit-button"
                >
                  {recovering ? "Looking…" : "Resume"}
                </button>
                <button
                  type="button"
                  className={styles.recoverCancelButton}
                  onClick={() => {
                    setShowRecoverForm(false);
                    setRecoverCode("");
                    setError(null);
                  }}
                  data-testid="recover-close-button"
                >
                  ✕
                </button>
              </form>
            )}
          </div>
        </>
      ) : (
        <div data-testid="roster">
          {/* The connectivity check itself runs continuously and silently
              (see connectToRoomResilient) — this only ever appears while
              it's actually found something wrong, and disappears the
              moment a fresh connection is back up and has re-synced. */}
          {connectionStatus === "disconnected" && (
            <div className={styles.connectionBanner} data-testid="connection-status-banner">
              Reconnecting…
            </div>
          )}
          <TeamPanel
            side="left"
            teamId="team-1"
            label="Team 1"
            players={players}
            isLive={status !== "lobby"}
            score={scores["team-1"]}
            activeTurn={activeTurn}
            nextIndex={teamNextIndex["team-1"]}
            propsFlood={propsFlood}
            canAdjustScore={status === "in-progress"}
            adjustingScore={adjustingScore["team-1"]}
            bonusRevealed={bonusRevealed["team-1"]}
            onToggleBonusReveal={() => onToggleBonusReveal("team-1")}
            onAdjustScore={(delta) => onAdjustScore("team-1", delta)}
          />

          <main className={styles.lobby}>
            {/* Pure side-effect: recites the welcome script through the 3
                fish, then idle sarcastic chatter — nothing to render here.
                Only mounted during the lobby: once the game's actually
                under way (or recovered straight into one already under
                way) it unmounts, which runs its own cleanup and cancels
                whatever it was saying — see the status effect above too,
                which also stops the music bed at that same transition. */}
            {status === "lobby" && <FishHostDirector />}
            {/* Pinned to the very top of the screen for as long as a room
                exists — the game's title always, and the live countdown
                front-and-center the moment a turn is actually running
                (not during "about to start" — nothing's ticking yet). */}
            <div className={styles.topBar}>
              <h1 className={styles.lobbyTitle}>fishbowl</h1>
              {status === "in-progress" && activeTurn?.startedAt != null && (
                <div
                  className={
                    (secondsRemaining ?? activeTurn.secondsAllotted) <= URGENT_SECONDS
                      ? `${styles.bigTimer} ${styles.bigTimerUrgent}`
                      : styles.bigTimer
                  }
                  data-testid="countdown"
                >
                  <span className={styles.bigTimerValue}>{secondsRemaining ?? activeTurn.secondsAllotted}</span>
                  <span className={styles.bigTimerUnit}>sec</span>
                </div>
              )}
              {/* Who's up (even before they've hit Start) and who's up
                  right after them — the same info the side panels tag
                  with these badges, surfaced here too since it's easy to
                  miss across the room on a big screen. */}
              {status === "in-progress" && activeTurn && (
                <div className={styles.upNowBanner} data-testid="up-now-banner">
                  <p className={styles.upNowLine}>
                    <span className={styles.teamPanelBadgeNow}>Up now</span>
                    {playerName(players, activeTurn.clueGiverPlayerId)} ({teamLabel(activeTurn.teamId)})
                  </p>
                  {nextUpPlayer && (
                    <p className={styles.upNextLine}>
                      <span className={styles.teamPanelBadgeNext}>Up next</span>
                      {nextUpPlayer.displayName} ({teamLabel(nextUpTeamId)})
                    </p>
                  )}
                  {/* Only while they haven't tapped Start — once a turn's
                      actually running, skipping the current *prompt* is
                      mark-skip's job (the clue-giver's own button), not
                      this (which skips the *player*). */}
                  {activeTurn.startedAt == null && (
                    <button
                      className={styles.skipWaitingTurnButton}
                      onClick={onSkipWaitingTurn}
                      disabled={skippingTurn}
                      data-testid="skip-waiting-turn-button"
                    >
                      {skippingTurn ? "Skipping…" : "Skip this player's turn"}
                    </button>
                  )}
                </div>
              )}
            </div>
            {/* Prominent and centered while people are actually joining;
                once the game's on, it's just a quiet reference tucked
                into the corner — nobody needs it front-and-center
                anymore, but a latecomer or a "wait, what was the code?"
                moment still needs it somewhere. */}
            {status === "lobby" ? (
              <p className={styles.joinCode}>
                Join code <strong data-testid="join-code">{joinCode}</strong>
              </p>
            ) : (
              <div className={styles.joinCodeCorner}>
                Code <strong data-testid="join-code">{joinCode}</strong>
              </div>
            )}
            {/* Which round, and what it is — tucked into the opposite
                corner from the join code, out of the way of the
                centered content but always visible at a glance. */}
            {status === "in-progress" && currentRound && (
              <div className={styles.roundCorner} data-testid="round-corner">
                {roundLabel(currentRound)}
              </div>
            )}
            {status === "lobby" && (
              <>
                <p className={styles.hint}>Open the player view on your phone and enter this code to join.</p>
                {joinQrDataUrl && (
                  <div className={styles.joinQr}>
                    <img src={joinQrDataUrl} alt={`QR code to join with code ${joinCode}`} data-testid="join-qr-code" />
                    <p className={styles.joinQrHint}>...or just scan to join</p>
                  </div>
                )}
                {byTeam(null).length > 0 && (
                  <div className={styles.unassigned} data-testid="unassigned-players">
                    <p className={styles.unassignedLabel}>Still picking a team:</p>
                    <p>{byTeam(null).map((p) => p.displayName).join(", ")}</p>
                  </div>
                )}
              </>
            )}
            {status === "completed" && (
              <div data-testid="game-status" className={`${styles.turnStatus} ${styles.turnStatusCompleted}`}>
                <p className={styles.result}>
                  Game over —{" "}
                  {scores["team-1"] === scores["team-2"]
                    ? "it's a tie!"
                    : scores["team-1"] > scores["team-2"]
                      ? "Team 1 wins!"
                      : "Team 2 wins!"}
                </p>
                <p data-testid="scoreboard">
                  Team 1: {scores["team-1"]} — Team 2: {scores["team-2"]}
                </p>
                {roomId && <GameSummaryDashboard roomId={roomId} />}
              </div>
            )}
            {/* Who's up, the timer, and each team's score all live
                elsewhere now (the top bar and the side panels) — this
                center spot is just a live recap of what's actually been
                guessed right so far this turn, which isn't shown
                anywhere else. */}
            {status === "in-progress" && (
              <div data-testid="game-status" className={styles.turnStatus}>
                {!activeTurn ? (
                  <p data-testid="waiting-for-turn">Waiting for the next turn…</p>
                ) : (
                  <>
                    <p className={styles.correctPromptsHeading}>
                      Accepted this round
                      {activeTurn.promptsRemainingInRound != null && (
                        <span className={styles.correctPromptsRemaining}>
                          {" "}
                          · {activeTurn.promptsRemainingInRound} left this round
                        </span>
                      )}
                    </p>
                    {roundPrompts.length === 0 ? (
                      <p className={styles.correctPromptsEmpty} data-testid="correct-prompts-empty">
                        Nothing yet…
                      </p>
                    ) : (
                      <ul className={styles.correctPromptsList} data-testid="correct-prompts-list" ref={correctPromptsListRef}>
                        {roundPrompts.map((entry) => {
                          const reacted = PROMPT_REACTIONS.filter((reaction) => entry.reactionCounts[reaction] > 0);
                          return (
                            <li key={entry.promptId} className={styles.correctPromptsItem}>
                              <span className={styles.correctPromptsItemText}>{entry.text}</span>
                              {reacted.length > 0 && (
                                <span
                                  className={styles.correctPromptsItemReactions}
                                  data-testid={`prompt-reactions-${entry.promptId}`}
                                >
                                  {reacted.map((reaction) => (
                                    <span key={reaction} className={styles.reactionBadge}>
                                      {reaction} {entry.reactionCounts[reaction]}
                                    </span>
                                  ))}
                                </span>
                              )}
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </>
                )}
              </div>
            )}
            <button className={styles.cancelButton} onClick={onCancel} disabled={cancelling} data-testid="cancel-game-button">
              {cancelling ? "Cancelling…" : "Cancel game"}
            </button>
            {error && (
              <p className={styles.result} data-testid="host-error">
                {error}
              </p>
            )}
          </main>

          <TeamPanel
            side="right"
            teamId="team-2"
            label="Team 2"
            players={players}
            isLive={status !== "lobby"}
            score={scores["team-2"]}
            activeTurn={activeTurn}
            nextIndex={teamNextIndex["team-2"]}
            propsFlood={propsFlood}
            canAdjustScore={status === "in-progress"}
            adjustingScore={adjustingScore["team-2"]}
            bonusRevealed={bonusRevealed["team-2"]}
            onToggleBonusReveal={() => onToggleBonusReveal("team-2")}
            onAdjustScore={(delta) => onAdjustScore("team-2", delta)}
          />
        </div>
      )}

      <Link to="/play" className={styles.switchLink}>
        Joining from this device instead? Switch to player view
      </Link>
    </>
  );
}

/**
 * A gameshow-style team podium, pinned to one side of the screen for the
 * whole time a room exists. Shows the roster + prompt progress during
 * the lobby; once the game's live, swaps to the team's score plus turn
 * order with "Up now"/"Up next" call-outs — same logic PlayView's own
 * team tabs use (see lib/teamOrder.ts), so both screens always agree.
 */
function TeamPanel({
  side,
  teamId,
  label,
  players,
  isLive,
  score,
  activeTurn,
  nextIndex,
  propsFlood,
  canAdjustScore,
  adjustingScore,
  bonusRevealed,
  onToggleBonusReveal,
  onAdjustScore,
}: {
  side: "left" | "right";
  teamId: TeamId;
  label: string;
  players: PlayerProjection[];
  isLive: boolean;
  score: number;
  activeTurn: ActiveTurnProjection | null;
  nextIndex: number;
  /** playerId -> an incrementing trigger id; see triggerPropsFlood in HostView. */
  propsFlood: Record<string, number>;
  /** Only while the game is actually "in-progress" — the backend itself also rejects an adjustment in the lobby or after "completed", but there's no reason to show buttons for an action that'll just 409. */
  canAdjustScore: boolean;
  adjustingScore: boolean;
  /** Whether this team's hidden "+1" correction is currently revealed — see onToggleBonusReveal in HostView. */
  bonusRevealed: boolean;
  onToggleBonusReveal: () => void;
  onAdjustScore: (delta: 1 | -1) => void;
}): JSX.Element {
  const order = computeTeamOrder(players, teamId, nextIndex, activeTurn);
  const sideClass = side === "left" ? styles.teamPanelLeft : styles.teamPanelRight;
  const accentClass = teamId === "team-1" ? styles.teamPanelAccent1 : styles.teamPanelAccent2;

  return (
    <aside className={`${styles.teamPanel} ${sideClass} ${accentClass}`} data-testid={`team-panel-${teamId}`}>
      <h2 className={styles.teamPanelLabel}>{label}</h2>
      {isLive && (
        <>
          <p className={styles.teamPanelScore} data-testid={`team-score-${teamId}`}>
            {score}
          </p>
          {canAdjustScore && (
            <div className={styles.scoreAdjustRow}>
              <button
                type="button"
                className={styles.scorePenaltyButton}
                onClick={() => onAdjustScore(-1)}
                disabled={adjustingScore}
                data-testid={`score-penalty-${teamId}`}
              >
                −1 Penalty
              </button>
              <button
                type="button"
                className={styles.scoreBonusToggle}
                onClick={onToggleBonusReveal}
                aria-expanded={bonusRevealed}
                aria-label={`${bonusRevealed ? "Hide" : "Show"} +1 correction for ${label}`}
                data-testid={`score-bonus-toggle-${teamId}`}
              >
                ⋯
              </button>
              {bonusRevealed && (
                <button
                  type="button"
                  className={styles.scoreBonusButton}
                  onClick={() => onAdjustScore(1)}
                  disabled={adjustingScore}
                  data-testid={`score-bonus-${teamId}`}
                >
                  +1
                </button>
              )}
            </div>
          )}
        </>
      )}
      <ol className={styles.teamPanelList}>
        {order.length === 0 ? (
          <li className={styles.teamPanelEmpty}>Waiting for players…</li>
        ) : (
          order.map(({ player, isUpNow, isUpNext }) => {
            const floodTrigger = propsFlood[player.playerId];
            return (
              <li
                key={player.playerId}
                className={
                  isUpNow ? styles.teamPanelItemUpNow : isUpNext ? styles.teamPanelItemUpNext : styles.teamPanelItem
                }
              >
                <span className={styles.teamPanelName}>{player.displayName}</span>
                {isLive ? (
                  <>
                    {isUpNow && (
                      <span className={styles.teamPanelBadgeNow} data-testid={`up-now-${teamId}`}>
                        Up now
                      </span>
                    )}
                    {isUpNext && <span className={styles.teamPanelBadgeNext}>Up next</span>}
                  </>
                ) : (
                  <span className={styles.teamPanelPromptCount}>
                    {player.promptCount}/{PROMPTS_PER_PLAYER}
                  </span>
                )}
                {/* Keyed by the trigger id itself (not just the playerId)
                    so a second "Give Props" tap remounts this and restarts
                    the animation, even if it arrives while the first
                    flood's still fading out. */}
                {floodTrigger != null && (
                  <div key={floodTrigger} className={styles.propsFlood} data-testid={`props-flood-${player.playerId}`} aria-hidden="true">
                    {Array.from({ length: 6 }).map((_, i) => (
                      <span key={i} className={styles.propsFloodEmoji} style={{ "--i": i } as CSSProperties}>
                        👏
                      </span>
                    ))}
                  </div>
                )}
              </li>
            );
          })
        )}
      </ol>
    </aside>
  );
}
