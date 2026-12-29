import { useRef, useState } from "react";
import { Link } from "react-router-dom";
import { resolveJoinCode, submitPrompt } from "../api/client";
import { connectToRoom, send } from "../ws/socket";
import { useFishbowlStore } from "../state/store";
import { PROMPTS_PER_PLAYER, type TeamId } from "../../../shared/contracts/wsMessages";
import styles from "./PlayView.module.css";

/**
 * The player's phone view (`/play`). Players never sign in — they enter
 * the join code shown on the TV plus their own name, then self-organize
 * onto Team 1 or Team 2 once they're in the lobby.
 */
export function PlayView(): JSX.Element {
  const { roomId, playerId, players, setRoom, setPlayerId, applyRoomState, leaveRoom } = useFishbowlStore();
  const [codeInput, setCodeInput] = useState("");
  const [nameInput, setNameInput] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [joining, setJoining] = useState(false);
  const [promptInput, setPromptInput] = useState("");
  const [promptError, setPromptError] = useState<string | null>(null);
  const [submittingPrompt, setSubmittingPrompt] = useState(false);
  const socketRef = useRef<WebSocket | null>(null);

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

      setRoom(resolved.roomId, trimmedCode.toUpperCase());
      const socket = connectToRoom(resolved.roomId, (message) => {
        if (message.type === "joined") setPlayerId(message.playerId);
        else if (message.type === "room-state") applyRoomState(message.state);
        else if (message.type === "room-cancelled") {
          socket.close();
          socketRef.current = null;
          leaveRoom();
          setError("The host cancelled this game.");
        } else if (message.type === "error") setError(message.message);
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
    </main>
  );
}
