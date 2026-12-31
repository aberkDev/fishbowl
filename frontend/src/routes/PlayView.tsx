import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { resolveJoinCode, submitPrompt } from "../api/client";
import { connectToRoom, connectToRoomResilient, send, type ConnectionStatus, type ResilientConnection } from "../ws/socket";
import { useFishbowlStore } from "../state/store";
import { useCountdown } from "../hooks/useCountdown";
import { useRoundPromptFeed, type RoundPromptEntry } from "../hooks/useRoundPromptFeed";
import { playerName, roundLabel, teamLabel } from "../lib/labels";
import { computeTeamOrder } from "../lib/teamOrder";
import { clearPlayerSession, loadPlayerSession, savePlayerSession } from "../state/playerSession";
import { GameSummaryDashboard } from "../components/GameSummaryDashboard";
import {
  PROMPT_REACTIONS,
  PROMPTS_PER_PLAYER,
  type ActiveTurnProjection,
  type PlayerProjection,
  type PromptReaction,
  type ServerToClientMessage,
  type TeamId,
} from "../../../shared/contracts/wsMessages";
import styles from "./PlayView.module.css";

const RESTORE_TIMEOUT_MS = 5000;

/** Under this many seconds left, the countdown turns urgent (red + pulsing) rather than its normal calm color. */
const URGENT_SECONDS = 10;

/** A small, unobtrusive reminder of the room's join code, pinned to the bottom of every post-join screen — not meant to be prominent, just there if someone needs to tell another latecomer the code. */
function JoinCodeFooter({ joinCode }: { joinCode: string | null }): JSX.Element | null {
  if (!joinCode) return null;
  return (
    <p className={styles.joinCodeFooter} data-testid="join-code-footer">
      Game code: {joinCode}
    </p>
  );
}

/**
 * The prompts accepted so far *this round* — everyone's, not just the
 * clue-giver's own — popping up at the bottom of the page as they land,
 * each with 5 tappable emoji reactions (see PROMPT_REACTIONS). The
 * reactions are a live, anonymous, uncapped tally for now; a later
 * "who wrote the best/worst prompt" feature is what they're for, but
 * nothing computes that yet — see useRoundPromptFeed. Renders nothing
 * until there's at least one prompt to show.
 */
function RoundPromptsFeed({
  prompts,
  myReactions,
  onReact,
}: {
  prompts: RoundPromptEntry[];
  myReactions: Set<string>;
  onReact: (promptId: string, reaction: PromptReaction) => void;
}): JSX.Element | null {
  if (prompts.length === 0) return null;

  return (
    <div className={styles.roundPrompts} data-testid="round-prompts-feed">
      <p className={styles.roundPromptsHeading}>This round's prompts</p>
      <ul className={styles.roundPromptsList}>
        {prompts.map((entry) => (
          <li key={entry.promptId} className={styles.roundPromptsItem} data-testid={`round-prompt-${entry.promptId}`}>
            <p className={styles.roundPromptsText}>{entry.text}</p>
            <div className={styles.reactionRow}>
              {PROMPT_REACTIONS.map((reaction) => {
                const active = myReactions.has(`${entry.promptId}:${reaction}`);
                return (
                  <button
                    key={reaction}
                    type="button"
                    className={active ? `${styles.reactionButton} ${styles.reactionButtonActive}` : styles.reactionButton}
                    aria-pressed={active}
                    onClick={() => onReact(entry.promptId, reaction)}
                    data-testid={`react-${entry.promptId}-${reaction}`}
                  >
                    <span>{reaction}</span>
                    {entry.reactionCounts[reaction] > 0 && (
                      <span className={styles.reactionCount}>{entry.reactionCounts[reaction]}</span>
                    )}
                  </button>
                );
              })}
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * One player's name, expandable (one at a time — see `expandedPlayerId`
 * in PlayView) to reveal a "Give Props" button. Shared between the
 * lobby roster and the in-progress team-order list below, since both
 * are just different trailing decorations (team + prompt count vs.
 * position + up-now/up-next badges) around the same name/expand/props
 * behavior.
 */
function PlayerRow({
  player,
  myPlayerId,
  className,
  expanded,
  justSentProps,
  onToggle,
  onGiveProps,
  leading,
  trailing,
}: {
  player: PlayerProjection;
  myPlayerId: string | null;
  className: string;
  expanded: boolean;
  justSentProps: boolean;
  onToggle: () => void;
  onGiveProps: () => void;
  leading?: React.ReactNode;
  trailing?: React.ReactNode;
}): JSX.Element {
  return (
    <li className={className}>
      <button
        type="button"
        className={styles.playerRowHeader}
        onClick={onToggle}
        aria-expanded={expanded}
        data-testid={`player-row-${player.playerId}`}
      >
        {leading}
        <span className={styles.playerRowName}>
          {player.displayName}
          {player.playerId === myPlayerId ? " (you)" : ""}
        </span>
        {trailing}
      </button>
      {/* No props button on your own row — there's nothing else to show
          there yet, so your own row simply has nothing to expand into. */}
      {expanded && player.playerId !== myPlayerId && (
        <div className={styles.playerRowExpanded} data-testid={`player-row-expanded-${player.playerId}`}>
          <button
            type="button"
            className={styles.givePropsButton}
            onClick={onGiveProps}
            disabled={justSentProps}
            data-testid={`give-props-button-${player.playerId}`}
          >
            {justSentProps ? "👏 Sent!" : "👏 Give Props"}
          </button>
        </div>
      )}
    </li>
  );
}

/** Two tabs — one per team — each showing that team's turn order, with the current and next clue-giver called out. */
function TeamOrderTabs({
  players,
  teamNextIndex,
  activeTurn,
  myPlayerId,
  expandedPlayerId,
  propsJustSentTo,
  onToggleExpanded,
  onGiveProps,
}: {
  players: PlayerProjection[];
  teamNextIndex: Record<TeamId, number>;
  activeTurn: ActiveTurnProjection | null;
  myPlayerId: string | null;
  expandedPlayerId: string | null;
  propsJustSentTo: string | null;
  onToggleExpanded: (playerId: string) => void;
  onGiveProps: (playerId: string) => void;
}): JSX.Element {
  const [activeTab, setActiveTab] = useState<TeamId>(
    () => players.find((p) => p.playerId === myPlayerId)?.teamId ?? "team-1",
  );
  const order = computeTeamOrder(players, activeTab, teamNextIndex?.[activeTab] ?? 0, activeTurn);

  return (
    <div className={styles.teamTabs} data-testid="team-tabs">
      <div className={styles.tabButtons} role="tablist">
        {(["team-1", "team-2"] as const).map((teamId) => (
          <button
            key={teamId}
            role="tab"
            aria-selected={activeTab === teamId}
            className={activeTab === teamId ? styles.tabButtonActive : styles.tabButton}
            onClick={() => setActiveTab(teamId)}
            data-testid={teamId === "team-1" ? "team-tab-1" : "team-tab-2"}
          >
            {teamLabel(teamId)}
          </button>
        ))}
      </div>
      <ol className={styles.orderList} data-testid="team-order-list">
        {order.length === 0 ? (
          <li className={styles.orderEmpty}>Nobody's joined this team yet.</li>
        ) : (
          order.map(({ player, isUpNow, isUpNext }, index) => (
            <PlayerRow
              key={player.playerId}
              player={player}
              myPlayerId={myPlayerId}
              className={isUpNow ? styles.orderItemUpNow : isUpNext ? styles.orderItemUpNext : styles.orderItem}
              expanded={expandedPlayerId === player.playerId}
              justSentProps={propsJustSentTo === player.playerId}
              onToggle={() => onToggleExpanded(player.playerId)}
              onGiveProps={() => onGiveProps(player.playerId)}
              leading={<span className={styles.orderPosition}>{index + 1}</span>}
              trailing={
                <>
                  {isUpNow && (
                    <span className={styles.orderBadgeNow} data-testid="order-badge-up-now">
                      Up now
                    </span>
                  )}
                  {isUpNext && (
                    <span className={styles.orderBadgeNext} data-testid="order-badge-up-next">
                      Up next
                    </span>
                  )}
                </>
              }
            />
          ))
        )}
      </ol>
    </div>
  );
}

/**
 * The player's phone view (`/play`). Players never sign in — they enter
 * the join code shown on the TV plus their own name, then self-organize
 * onto Team 1 or Team 2 once they're in the lobby.
 *
 * A refresh wipes the in-memory store, but not sessionStorage (see
 * state/playerSession.ts) — on mount, if there's a saved session and
 * nothing already in memory, this reconnects and restores it instead of
 * showing the join form again, as long as the room still exists and that
 * player is still in it.
 */
export function PlayView(): JSX.Element {
  const {
    roomId,
    joinCode,
    playerId,
    players,
    status,
    currentRound,
    scores,
    activeTurn,
    teamNextIndex,
    acceptedPromptsThisRound,
    setRoom,
    setPlayerId,
    applyRoomState,
    leaveRoom,
  } = useFishbowlStore();
  // Prefills from a scanned host-screen QR code's ?code= param (see
  // host/joinQrCode.ts) — all that's left to do then is type a name.
  const [codeInput, setCodeInput] = useState(() => new URLSearchParams(window.location.search).get("code") ?? "");
  const [nameInput, setNameInput] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [joining, setJoining] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [promptInput, setPromptInput] = useState("");
  const [promptError, setPromptError] = useState<string | null>(null);
  const [submittingPrompt, setSubmittingPrompt] = useState(false);
  // The current prompt's text is only ever known here, privately — see
  // the "your-prompt" handling below — never put into the shared store,
  // which every client (including teammates and the TV) also reads.
  const [currentPrompt, setCurrentPrompt] = useState<{ turnId: string; promptId: string; text: string } | null>(null);
  // Only one player's row — in the lobby roster or the team-order list,
  // whichever's showing — is ever expanded at a time, shared across both
  // since they're never both on screen together anyway (lobby vs.
  // in-progress).
  const [expandedPlayerId, setExpandedPlayerId] = useState<string | null>(null);
  // Brief local confirmation that a "Give Props" tap actually sent —
  // there's no other feedback on the sender's own screen, since the
  // applaud animation itself only plays on the host's TV.
  const [propsJustSentTo, setPropsJustSentTo] = useState<string | null>(null);
  const propsSentTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // This player's own active reactions, keyed by `${promptId}:${reaction}`
  // — local-only (not seeded from the server, so it resets on a refresh),
  // since the server's broadcast tally is the same payload for everyone
  // and can't carry "is this one mine" per recipient. Toggled optimistically
  // the instant a reaction button is tapped; the server is still
  // authoritative for the actual counts and for capping each player at
  // one of each per prompt (see recordPromptReaction).
  const [myReactions, setMyReactions] = useState<Set<string>>(new Set());
  // The prompts accepted so far this round, plus their live reaction
  // tallies — see useRoundPromptFeed. Shared with HostView so both
  // screens always agree on exactly the same list. Seeded from the
  // store so a phone that refreshes or reconnects mid-round still has
  // it to react to, not just whatever's broadcast from here on.
  const { prompts: roundPrompts, handleMessage: handleRoundPromptMessage } = useRoundPromptFeed(
    currentRound,
    acceptedPromptsThisRound,
  );
  const socketRef = useRef<ResilientConnection | null>(null);
  const restoreAttempted = useRef(false);
  // Starts "connected" rather than "disconnected" — there's no socket at
  // all yet before the join/restore handshake finishes, and showing a
  // false "Reconnecting…" banner on the join form itself would be wrong.
  const [connectionStatus, setConnectionStatus] = useState<ConnectionStatus>("connected");
  const secondsRemaining = useCountdown(activeTurn?.endsAt ?? null);

  useEffect(() => {
    if (!activeTurn) setCurrentPrompt(null);
  }, [activeTurn]);

  useEffect(() => {
    return () => {
      if (propsSentTimeoutRef.current) clearTimeout(propsSentTimeoutRef.current);
    };
  }, []);

  /**
   * Shared by the normal join flow and session restore: reacts to the
   * messages every socket can receive regardless of how it was opened.
   * Returns true if it fully handled the message.
   *
   * `close` defaults to closing whatever's on socketRef — right for every
   * call site once that's the live connection. The one-time join/restore
   * handshake (still a bare, short-lived connectToRoom socket, before
   * socketRef is upgraded to the resilient one below) passes its own, so a
   * "room-cancelled" that arrives mid-handshake still closes the right
   * socket instead of silently no-op'ing against a still-null ref.
   */
  function handleCommonMessage(
    message: ServerToClientMessage,
    close: () => void = () => socketRef.current?.close(),
  ): boolean {
    // Doesn't affect this function's own true/false contract below — a
    // no-op for any message type it doesn't care about.
    handleRoundPromptMessage(message);
    if (message.type === "room-state") {
      applyRoomState(message.state);
      return true;
    }
    if (message.type === "your-prompt") {
      setCurrentPrompt({ turnId: message.turnId, promptId: message.promptId, text: message.text });
      return true;
    }
    if (message.type === "room-cancelled") {
      close();
      socketRef.current = null;
      clearPlayerSession();
      leaveRoom();
      setError("The host cancelled this game.");
      return true;
    }
    if (message.type === "error") {
      setError(message.message);
      return true;
    }
    return false;
  }

  useEffect(() => {
    if (restoreAttempted.current) return;
    restoreAttempted.current = true;
    if (roomId || playerId) return; // already mid-join this tab's lifetime

    const session = loadPlayerSession();
    if (!session) return;

    setRestoring(true);
    setRoom(session.roomId, session.joinCode);

    let settled = false;
    const finishRestore = (ok: boolean): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      bootstrapSocket.close();
      if (ok) {
        setPlayerId(session.playerId);
        // Same handoff gap as the fresh-join path below: this resilient
        // connection hasn't necessarily opened yet even though the UI's
        // about to render as if it's ready.
        setConnectionStatus("disconnected");
        // Hands off to a self-healing connection for the rest of this
        // session — restoring is itself proof the player's connection
        // already dropped once (a refresh), so this is exactly the
        // player most likely to need auto-reconnect going forward.
        socketRef.current = connectToRoomResilient(
          session.roomId,
          (msg) => handleCommonMessage(msg),
          setConnectionStatus,
        );
      } else {
        clearPlayerSession();
        leaveRoom();
      }
      setRestoring(false);
    };

    const bootstrapSocket = connectToRoom(session.roomId, (message) => {
      if (handleCommonMessage(message, () => bootstrapSocket.close())) {
        if (!settled && message.type === "room-state") {
          finishRestore(message.state.players.some((p) => p.playerId === session.playerId));
        } else if (!settled) {
          finishRestore(false);
        }
        return;
      }
      if (!settled) finishRestore(false);
    });

    const timeout = setTimeout(() => finishRestore(false), RESTORE_TIMEOUT_MS);

    return () => clearTimeout(timeout);
    // Intentionally one-shot (guarded by restoreAttempted) — re-running on
    // every roomId/playerId change would re-open a socket mid-session.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function onJoin(event: React.FormEvent): Promise<void> {
    event.preventDefault();
    setError(null);

    const trimmedCode = codeInput.trim();
    const trimmedName = nameInput.trim();
    if (!trimmedCode || !trimmedName) return;

    setJoining(true);
    try {
      const resolved = await resolveJoinCode(trimmedCode);
      if (!resolved) {
        setError("No room found for that code — check it with whoever's hosting.");
        return;
      }

      const joinCode = trimmedCode.toUpperCase();
      setRoom(resolved.roomId, joinCode);
      // A short-lived bootstrap connection just to register as a new
      // player and learn our playerId — once "joined" confirms that, it's
      // handed off to a self-healing connection (see connectToRoomResilient)
      // for the rest of the session, same as the restore path below.
      const bootstrapSocket = connectToRoom(resolved.roomId, (message) => {
        if (message.type === "joined") {
          setPlayerId(message.playerId);
          savePlayerSession({
            roomId: resolved.roomId,
            joinCode,
            playerId: message.playerId,
            displayName: trimmedName,
          });
          bootstrapSocket.close();
          // The lobby renders the instant playerId is set, before this
          // brand-new resilient connection's own handshake has necessarily
          // finished — ResilientConnection.send is a silent no-op until its
          // socket is actually OPEN, so without this, a tap that lands in
          // that gap (a fast player, or just a slow network) would vanish
          // with no error and no retry. Disabling the WS-driven lobby
          // actions below on connectionStatus closes that window.
          setConnectionStatus("disconnected");
          socketRef.current = connectToRoomResilient(
            resolved.roomId,
            (msg) => handleCommonMessage(msg),
            setConnectionStatus,
          );
          return;
        }
        handleCommonMessage(message, () => bootstrapSocket.close());
      });
      bootstrapSocket.addEventListener(
        "open",
        () => send(bootstrapSocket, { type: "join-room", roomId: resolved.roomId, displayName: trimmedName }),
        { once: true },
      );
    } catch (err) {
      setError(`Could not join: ${String(err)}`);
    } finally {
      setJoining(false);
    }
  }

  function onPickTeam(teamId: TeamId): void {
    if (!socketRef.current || !roomId || !playerId || connectionStatus !== "connected") return;
    setError(null);
    socketRef.current.send({ type: "join-team", roomId, playerId, teamId });
  }

  function onLeave(): void {
    if (socketRef.current && roomId && playerId) {
      socketRef.current.send({ type: "leave-room", roomId, playerId });
    }
    socketRef.current?.close();
    socketRef.current = null;
    clearPlayerSession();
    leaveRoom();
  }

  async function onSubmitPrompt(event: React.FormEvent): Promise<void> {
    event.preventDefault();
    setPromptError(null);
    const text = promptInput.trim();
    if (!text || !roomId || !playerId) return;

    setSubmittingPrompt(true);
    try {
      const result = await submitPrompt(roomId, playerId, text);
      if (!result.ok) {
        setPromptError(
          result.reason === "limit-reached"
            ? `You've already submitted ${PROMPTS_PER_PLAYER} prompts.`
            : "Could not submit that prompt — try again.",
        );
        return;
      }
      setPromptInput("");
      // The host/every other phone finds out via the room-state broadcast
      // the backend sends after a successful submission; our own count
      // updates the same way, over the socket we already have open.
    } catch (err) {
      setPromptError(`Could not submit: ${String(err)}`);
    } finally {
      setSubmittingPrompt(false);
    }
  }

  /** Only the first player to join sees the "Start game" control at all — the backend rejects it from anyone else too, this just saves everyone else a pointless click. */
  function onStartGame(): void {
    if (!socketRef.current || !roomId || !playerId || connectionStatus !== "connected") return;

    const notReady = players.filter((p) => p.promptCount < PROMPTS_PER_PLAYER);
    if (notReady.length > 0) {
      const names = notReady.map((p) => p.displayName).join(", ");
      const warning = `${names} ${notReady.length === 1 ? "hasn't" : "haven't"} submitted all ${PROMPTS_PER_PLAYER} prompts yet. Start the game anyway?`;
      if (!window.confirm(warning)) return;
    }

    setError(null);
    socketRef.current.send({ type: "start-game", roomId, playerId });
  }

  function onStartTurn(): void {
    if (!socketRef.current || !roomId || !playerId) return;
    setError(null);
    socketRef.current.send({ type: "start-turn", roomId, playerId });
  }

  function onMarkCorrect(): void {
    if (!socketRef.current || !roomId || !playerId || !activeTurn) return;
    setError(null);
    socketRef.current.send({ type: "mark-correct", roomId, playerId, turnId: activeTurn.turnId });
  }

  function onSkip(): void {
    if (!socketRef.current || !roomId || !playerId || !activeTurn) return;
    setError(null);
    socketRef.current.send({ type: "mark-skip", roomId, playerId, turnId: activeTurn.turnId });
  }

  function onToggleExpanded(targetPlayerId: string): void {
    setExpandedPlayerId((current) => (current === targetPlayerId ? null : targetPlayerId));
  }

  /** Anyone can give anyone (including themselves) props, any time — a crowd-reaction cue, not a turn action. The host's TV does the actual celebrating (an applaud flood on that player's tile); see shared/contracts/wsMessages.ts's "props-given". */
  function onGiveProps(targetPlayerId: string): void {
    if (!socketRef.current || !roomId) return;
    socketRef.current.send({ type: "give-props", roomId, playerId: targetPlayerId });
    setPropsJustSentTo(targetPlayerId);
    if (propsSentTimeoutRef.current) clearTimeout(propsSentTimeoutRef.current);
    propsSentTimeoutRef.current = setTimeout(() => setPropsJustSentTo(null), 1500);
  }

  function onReactToPrompt(promptId: string, reaction: PromptReaction): void {
    if (!socketRef.current || !roomId || !playerId) return;
    const key = `${promptId}:${reaction}`;
    setMyReactions((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
    socketRef.current.send({ type: "react-to-prompt", roomId, promptId, playerId, reaction });
  }

  if (restoring) {
    return (
      <main className={styles.container}>
        <h1 className={styles.bigTitle}>fishbowl</h1>
        <p data-testid="restoring-session">Reconnecting you to your game…</p>
      </main>
    );
  }

  if (!roomId || !playerId) {
    return (
      <main className={styles.container}>
        <h1 className={styles.bigTitle}>fishbowl</h1>
        <form onSubmit={onJoin} className={styles.joinForm}>
          <label className={styles.field}>
            Join code
            <input
              value={codeInput}
              onChange={(e) => setCodeInput(e.target.value)}
              placeholder="e.g. BARQ"
              maxLength={12}
              data-testid="join-code-input"
            />
          </label>
          <label className={styles.field}>
            Your name
            <input
              value={nameInput}
              onChange={(e) => setNameInput(e.target.value)}
              placeholder="e.g. Aunt Carol"
              maxLength={40}
              data-testid="display-name-input"
            />
          </label>
          <button type="submit" disabled={joining} data-testid="join-button">
            {joining ? "Joining…" : "Join"}
          </button>
        </form>
        {error && (
          <p className={styles.error} data-testid="join-error">
            {error}
          </p>
        )}
        <Link to="/host" className={styles.switchLink}>
          Hosting on this screen instead? Switch to host view
        </Link>
      </main>
    );
  }

  const me = players.find((p) => p.playerId === playerId);
  const isFirstPlayer = players.length > 0 && players[0].playerId === playerId;

  if (status === "completed") {
    const tie = scores["team-1"] === scores["team-2"];
    const winner = tie ? "It's a tie!" : scores["team-1"] > scores["team-2"] ? "Team 1 wins!" : "Team 2 wins!";
    return (
      <main className={styles.container}>
        <h1 className={styles.bigTitle}>fishbowl</h1>
        <div className={styles.winnerCard}>
          <p className={styles.winnerEmoji}>{tie ? "🤝" : "🏆"}</p>
          <p data-testid="game-over" className={styles.winnerText}>
            Game over — {winner}
          </p>
          <p data-testid="final-scores" className={styles.finalScoreLine}>
            Team 1: {scores["team-1"]} — Team 2: {scores["team-2"]}
          </p>
        </div>
        {roomId && <GameSummaryDashboard roomId={roomId} />}
        <button className={styles.leaveButton} onClick={onLeave} data-testid="leave-button">
          Leave game
        </button>
        <JoinCodeFooter joinCode={joinCode} />
      </main>
    );
  }

  if (status === "in-progress") {
    const isClueGiver = activeTurn?.clueGiverPlayerId === playerId;
    const turnStarted = activeTurn?.startedAt != null;
    const shownSeconds = secondsRemaining ?? activeTurn?.secondsAllotted ?? 0;
    const urgent = turnStarted && shownSeconds <= URGENT_SECONDS;

    return (
      <main className={styles.container}>
        <h1 className={styles.bigTitle}>fishbowl</h1>
        {connectionStatus === "disconnected" && (
          <div className={styles.connectionBanner} data-testid="connection-status-banner">
            Reconnecting…
          </div>
        )}
        {error && (
          <p className={styles.error} data-testid="action-error">
            {error}
          </p>
        )}
        <div className={styles.scoreHeader}>
          {currentRound && (
            <p className={styles.roundLabel} data-testid="round-label">
              {roundLabel(currentRound)}
            </p>
          )}
          <p className={styles.scoreboard} data-testid="scoreboard">
            <span className={styles.scorePill}>Team 1: {scores["team-1"]}</span>
            <span className={styles.scorePill}>Team 2: {scores["team-2"]}</span>
          </p>
        </div>

        {!activeTurn ? (
          <p className={styles.waitingBanner} data-testid="waiting-for-turn">
            Waiting for the next turn…
          </p>
        ) : isClueGiver && !turnStarted ? (
          <div className={styles.myTurnCard}>
            <p className={styles.myTurnHeadline} data-testid="your-turn">
              🎉 It's your turn! ({teamLabel(activeTurn.teamId)})
            </p>
            <button className={styles.startTurnButton} onClick={onStartTurn} data-testid="start-turn-button">
              Start ({activeTurn.secondsAllotted}s)
            </button>
          </div>
        ) : isClueGiver && turnStarted ? (
          <div className={styles.turnPanel} data-testid="clue-giver-panel">
            <p className={urgent ? styles.countdownUrgent : styles.countdown} data-testid="countdown">
              {shownSeconds}
            </p>
            <p className={styles.promptText} data-testid="current-prompt">
              {currentPrompt?.text ?? "Loading your prompt…"}
            </p>
            <div className={styles.turnButtons}>
              <button className={styles.gotItButton} onClick={onMarkCorrect} data-testid="got-it-button">
                ✅ Got it!
              </button>
              <button
                className={styles.skipButton}
                onClick={onSkip}
                disabled={activeTurn.skipsRemaining <= 0}
                data-testid="skip-button"
              >
                ⏭ Skip {activeTurn.skipsRemaining > 0 ? `(${activeTurn.skipsRemaining} left)` : "(none left)"}
              </button>
            </div>
          </div>
        ) : (
          <div className={styles.upNowBanner} data-testid="waiting-for-clue-giver">
            <p className={styles.upNowName}>
              {playerName(players, activeTurn.clueGiverPlayerId)}
              <span className={styles.upNowTeam}> · {teamLabel(activeTurn.teamId)}</span>
            </p>
            {turnStarted ? (
              <p className={urgent ? styles.countdownUrgentSmall : styles.countdownSmall} data-testid="countdown">
                {shownSeconds}s left
              </p>
            ) : (
              <p className={styles.upNowHint}>about to start…</p>
            )}
          </div>
        )}

        <TeamOrderTabs
          players={players}
          teamNextIndex={teamNextIndex}
          activeTurn={activeTurn}
          myPlayerId={playerId}
          expandedPlayerId={expandedPlayerId}
          propsJustSentTo={propsJustSentTo}
          onToggleExpanded={onToggleExpanded}
          onGiveProps={onGiveProps}
        />

        <RoundPromptsFeed prompts={roundPrompts} myReactions={myReactions} onReact={onReactToPrompt} />

        <button className={styles.leaveButton} onClick={onLeave} data-testid="leave-button">
          Leave game
        </button>
        <JoinCodeFooter joinCode={joinCode} />
      </main>
    );
  }

  return (
    <main className={styles.container}>
      <h1 className={styles.bigTitle}>fishbowl</h1>
      {connectionStatus === "disconnected" && (
        <div className={styles.connectionBanner} data-testid="connection-status-banner">
          Reconnecting…
        </div>
      )}
      {error && (
        <p className={styles.error} data-testid="action-error">
          {error}
        </p>
      )}
      <p className={styles.lobbyStatus} data-testid="lobby-status">
        You're in! {me ? `Playing as ${me.displayName}.` : null}
      </p>
      <p className={styles.teamPrompt}>Pick a team:</p>
      <div className={styles.teamButtons}>
        <button
          className={me?.teamId === "team-1" ? styles.teamButtonActive : styles.teamButton}
          onClick={() => onPickTeam("team-1")}
          disabled={connectionStatus !== "connected"}
          data-testid="join-team-1"
        >
          Team 1
        </button>
        <button
          className={me?.teamId === "team-2" ? styles.teamButtonActive : styles.teamButton}
          onClick={() => onPickTeam("team-2")}
          disabled={connectionStatus !== "connected"}
          data-testid="join-team-2"
        >
          Team 2
        </button>
      </div>

      <p className={styles.promptPrompt}>
        Your prompts: {me?.promptCount ?? 0}/{PROMPTS_PER_PLAYER}
      </p>
      {(me?.promptCount ?? 0) < PROMPTS_PER_PLAYER ? (
        <form onSubmit={onSubmitPrompt} className={styles.promptForm}>
          <input
            value={promptInput}
            onChange={(e) => setPromptInput(e.target.value)}
            placeholder="A person, place, or thing…"
            maxLength={140}
            data-testid="prompt-input"
          />
          <button type="submit" disabled={submittingPrompt} data-testid="submit-prompt-button">
            {submittingPrompt ? "Submitting…" : "Add prompt"}
          </button>
        </form>
      ) : (
        <p data-testid="prompts-done">All set — you've submitted your {PROMPTS_PER_PLAYER} prompts!</p>
      )}
      {promptError && (
        <p className={styles.error} data-testid="prompt-error">
          {promptError}
        </p>
      )}

      {isFirstPlayer && (
        <button
          className={styles.startGameButton}
          onClick={onStartGame}
          disabled={connectionStatus !== "connected"}
          data-testid="start-game-button"
        >
          Start game
        </button>
      )}

      <ul className={styles.roster} data-testid="player-roster">
        {players.map((p) => (
          <PlayerRow
            key={p.playerId}
            player={p}
            myPlayerId={playerId}
            className={styles.rosterRow}
            expanded={expandedPlayerId === p.playerId}
            justSentProps={propsJustSentTo === p.playerId}
            onToggle={() => onToggleExpanded(p.playerId)}
            onGiveProps={() => onGiveProps(p.playerId)}
            trailing={
              <>
                {p.teamId && (
                  <span className={styles.playerRowTeam}>{p.teamId === "team-1" ? "Team 1" : "Team 2"}</span>
                )}
                <span className={styles.playerRowPrompts}>
                  {p.promptCount}/{PROMPTS_PER_PLAYER} prompts
                </span>
              </>
            }
          />
        ))}
      </ul>

      <button className={styles.leaveButton} onClick={onLeave} data-testid="leave-button">
        Leave game
      </button>
      <JoinCodeFooter joinCode={joinCode} />
    </main>
  );
}
