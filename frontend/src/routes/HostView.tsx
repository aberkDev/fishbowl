import { Suspense, lazy, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { cancelRoom, createRoom } from "../api/client";
import { connectToRoom } from "../ws/socket";
import { useFishbowlStore } from "../state/store";
import { FishHostDirector } from "../host/FishHostDirector";
import { startGameShowMusic, stopGameShowMusic } from "../host/gameShowMusic";
import { PROMPTS_PER_PLAYER, type PlayerProjection, type TeamId } from "../../../shared/contracts/wsMessages";
import styles from "./HostView.module.css";

// Three.js + drei is ~1MB of the bundle — code-split it so /play never
// pays for it, and so this component's own logic stays unit-testable
// without a real WebGL context (see test/HostView.functional.test.tsx).
const FishbowlScene = lazy(() =>
  import("../three/FishbowlScene").then((m) => ({ default: m.FishbowlScene })),
);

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
  const { roomId, joinCode, players, status, setRoom, applyRoomState, leaveRoom } = useFishbowlStore();
  const [error, setError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const socketRef = useRef<WebSocket | null>(null);

  useEffect(() => {
    return () => {
      socketRef.current?.close();
      stopGameShowMusic();
    };
  }, []);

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
      socketRef.current = connectToRoom(room.roomId, (message) => {
        if (message.type === "room-state") applyRoomState(message.state);
      });
    } catch (err) {
      setError(`Could not start a room: ${String(err)}`);
    } finally {
      setStarting(false);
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

  const byTeam = (teamId: TeamId | null): PlayerProjection[] => players.filter((p) => p.teamId === teamId);

  return (
    <>
      <Suspense fallback={null}>
        <FishbowlScene />
      </Suspense>

      {!roomId ? (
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
      ) : (
        <main className={styles.lobby}>
          {/* Pure side-effect: recites the welcome script through the 3
              fish, then idle sarcastic chatter — nothing to render here. */}
          <FishHostDirector />
          {/* startGameShowMusic() plays for as long as this lobby screen
              is up (there's no later "round started" phase yet to stop it
              for — whoever builds that should call stopGameShowMusic()
              at that transition too, alongside cancel/unmount below). */}
          <h1 className={styles.lobbyTitle}>fishbowl</h1>
          <p className={styles.joinCode}>
            Join code <strong data-testid="join-code">{joinCode}</strong>
          </p>
          {status === "in-progress" ? (
            <p className={styles.hint} data-testid="game-status">
              The game is underway — started by the first player to join.
            </p>
          ) : (
            <p className={styles.hint}>Open the player view on your phone and enter this code to join.</p>
          )}
          <div className={styles.teams} data-testid="roster">
            <TeamColumn label="Team 1" players={byTeam("team-1")} />
            <TeamColumn label="Team 2" players={byTeam("team-2")} />
            <TeamColumn label="Unassigned" players={byTeam(null)} />
          </div>
          <button className={styles.cancelButton} onClick={onCancel} disabled={cancelling} data-testid="cancel-game-button">
            {cancelling ? "Cancelling…" : "Cancel game"}
          </button>
          {error && (
            <p className={styles.result} data-testid="host-error">
              {error}
            </p>
          )}
        </main>
      )}

      <Link to="/play" className={styles.switchLink}>
        Joining from this device instead? Switch to player view
      </Link>
    </>
  );
}

function TeamColumn({ label, players }: { label: string; players: PlayerProjection[] }): JSX.Element {
  return (
    <div className={styles.teamColumn}>
      <h2>
        {label} <span className={styles.teamCount}>({players.length})</span>
      </h2>
      <ul>
        {players.map((p) => (
          <li key={p.playerId}>
            {p.displayName}{" "}
            <span className={styles.promptCount}>
              ({p.promptCount}/{PROMPTS_PER_PLAYER} prompts)
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
