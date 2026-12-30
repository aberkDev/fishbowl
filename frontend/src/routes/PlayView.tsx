import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { resolveJoinCode, submitPrompt } from "../api/client";
import { connectToRoom, send } from "../ws/socket";
import { useFishbowlStore } from "../state/store";
import { useCountdown } from "../hooks/useCountdown";
import { playerName, roundLabel, teamLabel } from "../lib/labels";
import { clearPlayerSession, loadPlayerSession, savePlayerSession } from "../state/playerSession";
import { PROMPTS_PER_PLAYER, type ServerToClientMessage, type TeamId } from "../../../shared/contracts/wsMessages";
import styles from "./PlayView.module.css";

const RESTORE_TIMEOUT_MS = 5000;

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
  const { roomId, playerId, players, status, currentRound, scores, activeTurn, setRoom, setPlayerId, applyRoomState, leaveRoom } =
    useFishbowlStore();
  const [codeInput, setCodeInput] = useState("");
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
  const socketRef = useRef<WebSocket | null>(null);
  const restoreAttempted = useRef(false);
  const secondsRemaining = useCountdown(activeTurn?.endsAt ?? null);

  useEffect(() => {
    if (!activeTurn) setCurrentPrompt(null);
  }, [activeTurn]);

  /** Shared by the normal join flow and session restore: reacts to the messages every socket can receive regardless of how it was opened. Returns true if it fully handled the message. */
  function handleCommonMessage(message: ServerToClientMessage, socket: WebSocket): boolean {
    if (message.type === "room-state") {
      applyRoomState(message.state);
      return true;
    }
    if (message.type === "your-prompt") {
      setCurrentPrompt({ turnId: message.turnId, promptId: message.promptId, text: message.text });
      return true;
    }
    if (message.type === "room-cancelled") {
      socket.close();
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
      if (ok) setPlayerId(session.playerId);
      else {
        clearPlayerSession();
        leaveRoom();
      }
      setRestoring(false);
    };

    const socket = connectToRoom(session.roomId, (message) => {
      if (handleCommonMessage(message, socket)) {
        if (!settled && message.type === "room-state") {
          finishRestore(message.state.players.some((p) => p.playerId === session.playerId));
        } else if (!settled) {
          finishRestore(false);
        }
        return;
      }
      if (!settled) finishRestore(false);
    });
    socketRef.current = socket;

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
      const socket = connectToRoom(resolved.roomId, (message) => {
        if (message.type === "joined") {
          setPlayerId(message.playerId);
          savePlayerSession({
            roomId: resolved.roomId,
            joinCode,
            playerId: message.playerId,
            displayName: trimmedName,
          });
          return;
        }
        handleCommonMessage(message, socket);
      });
      socketRef.current = socket;
      socket.addEventListener(
        "open",
        () => send(socket, { type: "join-room", roomId: resolved.roomId, displayName: trimmedName }),
        { once: true },
      );
    } catch (err) {
      setError(`Could not join: ${String(err)}`);
    } finally {
      setJoining(false);
    }
  }

  function onPickTeam(teamId: TeamId): void {
    if (!socketRef.current || !roomId || !playerId) return;
    send(socketRef.current, { type: "join-team", roomId, playerId, teamId });
  }

  function onLeave(): void {
    if (socketRef.current && roomId && playerId) {
      send(socketRef.current, { type: "leave-room", roomId, playerId });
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
    if (!socketRef.current || !roomId || !playerId) return;

    const notReady = players.filter((p) => p.promptCount < PROMPTS_PER_PLAYER);
    if (notReady.length > 0) {
      const names = notReady.map((p) => p.displayName).join(", ");
      const warning = `${names} ${notReady.length === 1 ? "hasn't" : "haven't"} submitted all ${PROMPTS_PER_PLAYER} prompts yet. Start the game anyway?`;
      if (!window.confirm(warning)) return;
    }

    send(socketRef.current, { type: "start-game", roomId, playerId });
  }

  function onStartTurn(): void {
    if (!socketRef.current || !roomId || !playerId) return;
    send(socketRef.current, { type: "start-turn", roomId, playerId });
  }

  function onMarkCorrect(): void {
    if (!socketRef.current || !roomId || !playerId || !activeTurn) return;
    send(socketRef.current, { type: "mark-correct", roomId, playerId, turnId: activeTurn.turnId });
  }

  function onSkip(): void {
    if (!socketRef.current || !roomId || !playerId || !activeTurn) return;
    send(socketRef.current, { type: "mark-skip", roomId, playerId, turnId: activeTurn.turnId });
  }

  if (restoring) {
    return (
      <main className={styles.container}>
        <h1>fishbowl</h1>
        <p data-testid="restoring-session">Reconnecting you to your game…</p>
      </main>
    );
  }

  if (!roomId || !playerId) {
    return (
      <main className={styles.container}>
        <h1>fishbowl</h1>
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
    const winner =
      scores["team-1"] === scores["team-2"] ? "It's a tie!" : scores["team-1"] > scores["team-2"] ? "Team 1 wins!" : "Team 2 wins!";
    return (
      <main className={styles.container}>
        <h1>fishbowl</h1>
        <p data-testid="game-over">Game over — {winner}</p>
        <p data-testid="final-scores">
          Team 1: {scores["team-1"]} — Team 2: {scores["team-2"]}
        </p>
        <button className={styles.leaveButton} onClick={onLeave} data-testid="leave-button">
          Leave game
        </button>
      </main>
    );
  }

  if (status === "in-progress") {
    const isClueGiver = activeTurn?.clueGiverPlayerId === playerId;
    const turnStarted = activeTurn?.startedAt != null;

    return (
      <main className={styles.container}>
        <h1>fishbowl</h1>
        {currentRound && <p data-testid="round-label">{roundLabel(currentRound)}</p>}
        <p data-testid="scoreboard">
          Team 1: {scores["team-1"]} — Team 2: {scores["team-2"]}
        </p>

        {!activeTurn ? (
          <p data-testid="waiting-for-turn">Waiting for the next turn…</p>
        ) : isClueGiver && !turnStarted ? (
          <>
            <p data-testid="your-turn">It's your turn! ({teamLabel(activeTurn.teamId)})</p>
            <button className={styles.startGameButton} onClick={onStartTurn} data-testid="start-turn-button">
              Start ({activeTurn.secondsAllotted}s)
            </button>
          </>
        ) : isClueGiver && turnStarted ? (
          <div className={styles.turnPanel} data-testid="clue-giver-panel">
            <p className={styles.countdown} data-testid="countdown">
              {secondsRemaining ?? activeTurn.secondsAllotted}s
            </p>
            <p className={styles.promptText} data-testid="current-prompt">
              {currentPrompt?.text ?? "Loading your prompt…"}
            </p>
            <div className={styles.turnButtons}>
              <button onClick={onMarkCorrect} data-testid="got-it-button">
                Got it!
              </button>
              <button onClick={onSkip} disabled={activeTurn.skipsRemaining <= 0} data-testid="skip-button">
                Skip {activeTurn.skipsRemaining > 0 ? `(${activeTurn.skipsRemaining} left)` : "(none left)"}
              </button>
            </div>
          </div>
        ) : (
          <p data-testid="waiting-for-clue-giver">
            {playerName(players, activeTurn.clueGiverPlayerId)} ({teamLabel(activeTurn.teamId)}) is up
            {turnStarted ? ` — ${secondsRemaining ?? activeTurn.secondsAllotted}s left` : ", about to start"}.
          </p>
        )}

        <ul className={styles.roster} data-testid="player-roster">
          {players.map((p) => (
            <li key={p.playerId}>
              {p.displayName}
              {p.teamId ? ` — ${p.teamId === "team-1" ? "Team 1" : "Team 2"}` : ""}
              {p.playerId === playerId ? " (you)" : ""}
            </li>
          ))}
        </ul>
        <button className={styles.leaveButton} onClick={onLeave} data-testid="leave-button">
          Leave game
        </button>
      </main>
    );
  }

  return (
    <main className={styles.container}>
      <h1>fishbowl</h1>
      <p data-testid="lobby-status">
        You're in! {me ? `Playing as ${me.displayName}.` : null}
      </p>
      <p className={styles.teamPrompt}>Pick a team:</p>
      <div className={styles.teamButtons}>
        <button
          className={me?.teamId === "team-1" ? styles.teamButtonActive : styles.teamButton}
          onClick={() => onPickTeam("team-1")}
          data-testid="join-team-1"
        >
          Team 1
        </button>
        <button
          className={me?.teamId === "team-2" ? styles.teamButtonActive : styles.teamButton}
          onClick={() => onPickTeam("team-2")}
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
        <button className={styles.startGameButton} onClick={onStartGame} data-testid="start-game-button">
          Start game
        </button>
      )}

      <ul className={styles.roster} data-testid="player-roster">
        {players.map((p) => (
          <li key={p.playerId}>
            {p.displayName}
            {p.teamId ? ` — ${p.teamId === "team-1" ? "Team 1" : "Team 2"}` : ""}
            {p.playerId === playerId ? " (you)" : ""}
            {` — ${p.promptCount}/${PROMPTS_PER_PLAYER} prompts`}
          </li>
        ))}
      </ul>

      <button className={styles.leaveButton} onClick={onLeave} data-testid="leave-button">
        Leave game
      </button>
    </main>
  );
}
