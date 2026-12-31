import { afterEach, describe, expect, it, vi } from "vitest";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { HostView } from "../src/routes/HostView";
import { useFishbowlStore } from "../src/state/store";
import { useMuteStore } from "../src/host/muteStore";
import { adjustScore, cancelRoom, createRoom, resolveJoinCode, skipWaitingTurn } from "../src/api/client";
import { connectToRoomResilient } from "../src/ws/socket";
import type { ServerToClientMessage } from "../../shared/contracts/wsMessages";

// The 3D backdrop needs a real WebGL context — stubbed here for the same
// reason as other components; see src/three/** coverage exclude notes.
vi.mock("../src/three/FishbowlScene", () => ({
  FishbowlScene: () => <div data-testid="fishbowl-scene-stub" />,
}));

// Plays real <audio> clips (and falls back to window.speechSynthesis) —
// neither is meaningfully implemented in jsdom, and this test file isn't
// exercising the fish-voice behavior anyway; see FishHostDirector's own
// tests (if/when added) for that.
vi.mock("../src/host/FishHostDirector", () => ({
  FishHostDirector: () => null,
}));

// Real QR generation is covered by joinQrCode's own unit tests — stubbed
// here so this file isn't waiting on (or coupled to) the qrcode library's
// own async encoding timing.
vi.mock("../src/host/joinQrCode", () => ({
  generateJoinQrDataUrl: vi.fn(async (origin: string, joinCode: string) => `data:image/png;base64,FAKE(${origin}/play?code=${joinCode})`),
}));

const { startGameShowMusic, stopGameShowMusic } = vi.hoisted(() => ({
  startGameShowMusic: vi.fn(),
  stopGameShowMusic: vi.fn(),
}));
vi.mock("../src/host/gameShowMusic", () => ({ startGameShowMusic, stopGameShowMusic }));

vi.mock("../src/api/client", () => ({
  createRoom: vi.fn(async () => ({ roomId: "room-1", joinCode: "ABCD" })),
  cancelRoom: vi.fn(async () => undefined),
  resolveJoinCode: vi.fn(async () => null),
  skipWaitingTurn: vi.fn(async () => undefined),
  adjustScore: vi.fn(async () => ({ scores: { "team-1": 0, "team-2": 0 } })),
  // The end-of-game dashboard's own fetch — null keeps it a no-op here,
  // same as a room with nothing to recap; GameSummaryDashboard.test.tsx
  // covers its actual rendering.
  fetchGameSummary: vi.fn(async () => null),
}));

// connectToRoomResilient opens a real WebSocket under the hood — not
// available/needed for this component-level test, which only asserts on
// createRoom()'s result and on messages/status changes it's fed directly.
vi.mock("../src/ws/socket", () => ({
  connectToRoomResilient: vi.fn(() => ({ close: vi.fn() })),
  send: vi.fn(),
}));

describe("HostView", () => {
  afterEach(() => {
    useFishbowlStore.setState({
      roomId: null,
      joinCode: null,
      playerId: null,
      players: [],
      status: "lobby",
      currentRound: null,
      scores: { "team-1": 0, "team-2": 0 },
      activeTurn: null,
      teamNextIndex: { "team-1": 0, "team-2": 0 },
      latestEventNumber: null,
      acceptedPromptsThisRound: [],
    });
    startGameShowMusic.mockClear();
    stopGameShowMusic.mockClear();
    useMuteStore.setState({ muted: false });
    vi.mocked(resolveJoinCode).mockReset();
    vi.mocked(resolveJoinCode).mockResolvedValue(null);
    vi.mocked(adjustScore).mockClear();
    vi.mocked(adjustScore).mockResolvedValue({ scores: { "team-1": 0, "team-2": 0 } });
  });

  it("shows a title screen with a Start button before a room exists", () => {
    render(
      <MemoryRouter>
        <HostView />
      </MemoryRouter>,
    );
    expect(screen.getByTestId("host-title")).toHaveTextContent("fishbowl");
    expect(screen.getByTestId("start-button")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /sign in with google/i })).not.toBeInTheDocument();
  });

  it("shows a mute button, always, that toggles its own icon/label on click", async () => {
    render(
      <MemoryRouter>
        <HostView />
      </MemoryRouter>,
    );

    const muteButton = screen.getByTestId("mute-button");
    expect(muteButton).toHaveTextContent("🔊");
    expect(muteButton).toHaveAttribute("aria-pressed", "false");

    await userEvent.click(muteButton);
    expect(muteButton).toHaveTextContent("🔇");
    expect(muteButton).toHaveAttribute("aria-pressed", "true");

    await userEvent.click(muteButton);
    expect(muteButton).toHaveTextContent("🔊");
    expect(muteButton).toHaveAttribute("aria-pressed", "false");
  });

  it("recovers an existing game by join code, re-attaching this screen without creating a new room", async () => {
    vi.mocked(resolveJoinCode).mockResolvedValueOnce({ roomId: "room-99" });
    render(
      <MemoryRouter>
        <HostView />
      </MemoryRouter>,
    );

    expect(screen.queryByTestId("recover-game-form")).not.toBeInTheDocument();
    await userEvent.click(screen.getByTestId("recover-game-link"));

    await userEvent.type(screen.getByTestId("recover-code-input"), "wxyz");
    await userEvent.click(screen.getByTestId("recover-submit-button"));

    await waitFor(() => expect(resolveJoinCode).toHaveBeenCalledWith("WXYZ"));
    // Recovering never starts the music/fish speech itself — it's almost
    // always re-attaching to a game already in progress, where neither
    // should be playing — it only ever stops them, defensively.
    expect(startGameShowMusic).not.toHaveBeenCalled();
    expect(stopGameShowMusic).toHaveBeenCalled();
    await waitFor(() => expect(screen.getByTestId("join-code")).toHaveTextContent("WXYZ"));
    expect(screen.getByTestId("roster")).toBeInTheDocument();
    expect(createRoom).not.toHaveBeenCalled();
  });

  it("shows an error and doesn't start music if the recovery code doesn't match any room", async () => {
    vi.mocked(resolveJoinCode).mockResolvedValueOnce(null);
    render(
      <MemoryRouter>
        <HostView />
      </MemoryRouter>,
    );

    await userEvent.click(screen.getByTestId("recover-game-link"));
    await userEvent.type(screen.getByTestId("recover-code-input"), "NOPE");
    await userEvent.click(screen.getByTestId("recover-submit-button"));

    await waitFor(() => expect(screen.getByTestId("host-error")).toHaveTextContent("NOPE"));
    expect(screen.getByTestId("start-button")).toBeInTheDocument(); // still on the title screen
    expect(stopGameShowMusic).toHaveBeenCalled();
  });

  it("lets the recovery form be dismissed without submitting anything", async () => {
    render(
      <MemoryRouter>
        <HostView />
      </MemoryRouter>,
    );

    await userEvent.click(screen.getByTestId("recover-game-link"));
    expect(screen.getByTestId("recover-game-form")).toBeInTheDocument();

    await userEvent.click(screen.getByTestId("recover-close-button"));
    expect(screen.queryByTestId("recover-game-form")).not.toBeInTheDocument();
    expect(resolveJoinCode).not.toHaveBeenCalled();
  });

  it("creates a room and shows the join code + roster once Start is clicked", async () => {
    render(
      <MemoryRouter>
        <HostView />
      </MemoryRouter>,
    );
    await userEvent.click(screen.getByTestId("start-button"));

    await waitFor(() => expect(screen.getByTestId("join-code")).toHaveTextContent("ABCD"));
    expect(screen.getByTestId("roster")).toBeInTheDocument();
    expect(startGameShowMusic).toHaveBeenCalled();
  });

  it("shows Team 1 and Team 2 as side panels, each with its own roster and prompt progress, during the lobby", async () => {
    render(
      <MemoryRouter>
        <HostView />
      </MemoryRouter>,
    );
    await userEvent.click(screen.getByTestId("start-button"));
    await waitFor(() => expect(screen.getByTestId("join-code")).toHaveTextContent("ABCD"));

    useFishbowlStore.getState().applyRoomState({
      roomId: "room-1",
      joinCode: "ABCD",
      status: "lobby",
      players: [
        { playerId: "player-1", displayName: "Aunt Carol", teamId: "team-1", promptCount: 2 },
        { playerId: "player-2", displayName: "Uncle Bob", teamId: "team-2", promptCount: 0 },
        { playerId: "player-3", displayName: "Grandpa Joe", teamId: null, promptCount: 0 },
      ],
      currentRound: null,
      scores: { "team-1": 0, "team-2": 0 },
      activeTurn: null,
      teamNextIndex: { "team-1": 0, "team-2": 0 },
    });

    await waitFor(() => expect(screen.getByTestId("team-panel-team-1")).toHaveTextContent("Aunt Carol"));
    expect(screen.getByTestId("team-panel-team-1")).toHaveTextContent("2/3");
    expect(screen.getByTestId("team-panel-team-2")).toHaveTextContent("Uncle Bob");
    expect(screen.queryByTestId("team-score-team-1")).not.toBeInTheDocument(); // no score yet — nothing's been played
    expect(screen.getByTestId("unassigned-players")).toHaveTextContent("Grandpa Joe");
  });

  it("shows each team's live score and calls out whoever's up now in its side panel once the game is underway", async () => {
    render(
      <MemoryRouter>
        <HostView />
      </MemoryRouter>,
    );
    await userEvent.click(screen.getByTestId("start-button"));
    await waitFor(() => expect(screen.getByTestId("join-code")).toHaveTextContent("ABCD"));

    useFishbowlStore.getState().applyRoomState({
      roomId: "room-1",
      joinCode: "ABCD",
      status: "in-progress",
      players: [
        { playerId: "player-1", displayName: "Aunt Carol", teamId: "team-1", promptCount: 3 },
        { playerId: "player-2", displayName: "Uncle Bob", teamId: "team-2", promptCount: 3 },
      ],
      currentRound: 1,
      scores: { "team-1": 4, "team-2": 2 },
      activeTurn: {
        turnId: "turn-1",
        round: 1,
        teamId: "team-1",
        clueGiverPlayerId: "player-1",
        startedAt: new Date().toISOString(),
        endsAt: new Date(Date.now() + 30_000).toISOString(),
        secondsAllotted: 45,
        skipsRemaining: 1,
        promptsRemainingInRound: 3,
      },
      teamNextIndex: { "team-1": 0, "team-2": 0 },
    });

    await waitFor(() => expect(screen.getByTestId("team-score-team-1")).toHaveTextContent("4"));
    expect(screen.getByTestId("team-score-team-2")).toHaveTextContent("2");
    expect(screen.getByTestId("up-now-team-1")).toBeInTheDocument();
    expect(screen.getByTestId("team-panel-team-2")).not.toHaveTextContent("Up now");
    // Prompt counts are only meaningful pre-game — gone once scores are live.
    expect(screen.getByTestId("team-panel-team-1")).not.toHaveTextContent("/3");
  });

  describe("manual score correction (-1 Penalty / hidden +1)", () => {
    async function renderInProgress(): Promise<void> {
      render(
        <MemoryRouter>
          <HostView />
        </MemoryRouter>,
      );
      await userEvent.click(screen.getByTestId("start-button"));
      await waitFor(() => expect(screen.getByTestId("join-code")).toHaveTextContent("ABCD"));
      useFishbowlStore.getState().applyRoomState({
        roomId: "room-1",
        joinCode: "ABCD",
        status: "in-progress",
        players: [
          { playerId: "player-1", displayName: "Aunt Carol", teamId: "team-1", promptCount: 3 },
          { playerId: "player-2", displayName: "Uncle Bob", teamId: "team-2", promptCount: 3 },
        ],
        currentRound: 1,
        scores: { "team-1": 4, "team-2": 2 },
        activeTurn: null,
        teamNextIndex: { "team-1": 0, "team-2": 0 },
      });
      await waitFor(() => expect(screen.getByTestId("team-score-team-1")).toHaveTextContent("4"));
    }

    it("shows the -1 Penalty button and a +1 toggle only once the game is in progress, not in the lobby or once it's completed", async () => {
      render(
        <MemoryRouter>
          <HostView />
        </MemoryRouter>,
      );
      await userEvent.click(screen.getByTestId("start-button"));
      await waitFor(() => expect(screen.getByTestId("join-code")).toHaveTextContent("ABCD"));
      // Still the lobby — no score, no correction buttons either.
      expect(screen.queryByTestId("score-penalty-team-1")).not.toBeInTheDocument();

      useFishbowlStore.getState().applyRoomState({
        roomId: "room-1",
        joinCode: "ABCD",
        status: "in-progress",
        players: [],
        currentRound: 1,
        scores: { "team-1": 0, "team-2": 0 },
        activeTurn: null,
        teamNextIndex: { "team-1": 0, "team-2": 0 },
      });
      await waitFor(() => expect(screen.getByTestId("score-penalty-team-1")).toBeInTheDocument());
      expect(screen.getByTestId("score-bonus-toggle-team-1")).toBeInTheDocument();
      // The "+1" itself stays hidden until its toggle is clicked.
      expect(screen.queryByTestId("score-bonus-team-1")).not.toBeInTheDocument();

      useFishbowlStore.getState().applyRoomState({
        roomId: "room-1",
        joinCode: "ABCD",
        status: "completed",
        players: [],
        currentRound: 3,
        scores: { "team-1": 1, "team-2": 0 },
        activeTurn: null,
        teamNextIndex: { "team-1": 0, "team-2": 0 },
      });
      // The final score is still shown, but it's no longer correctable.
      await waitFor(() => expect(screen.getByTestId("team-score-team-1")).toHaveTextContent("1"));
      expect(screen.queryByTestId("score-penalty-team-1")).not.toBeInTheDocument();
      expect(screen.queryByTestId("score-bonus-toggle-team-1")).not.toBeInTheDocument();
    });

    it("sends a -1 penalty for the clicked team's own score, and shows a rejection as an error", async () => {
      await renderInProgress();

      await userEvent.click(screen.getByTestId("score-penalty-team-2"));
      await waitFor(() => expect(adjustScore).toHaveBeenCalledWith("room-1", "team-2", -1));

      vi.mocked(adjustScore).mockRejectedValueOnce(new Error("409"));
      await userEvent.click(screen.getByTestId("score-penalty-team-1"));
      await waitFor(() => expect(screen.getByTestId("host-error")).toHaveTextContent("Could not adjust Team 1's score"));
    });

    it("keeps the +1 hidden behind its toggle, reveals it on click, sends the correction, and collapses it again afterward", async () => {
      await renderInProgress();

      expect(screen.getByTestId("score-bonus-toggle-team-1")).toHaveAttribute("aria-expanded", "false");
      await userEvent.click(screen.getByTestId("score-bonus-toggle-team-1"));
      expect(screen.getByTestId("score-bonus-toggle-team-1")).toHaveAttribute("aria-expanded", "true");
      expect(screen.getByTestId("score-bonus-team-1")).toBeInTheDocument();
      // Revealing one team's +1 doesn't reveal the other's.
      expect(screen.queryByTestId("score-bonus-team-2")).not.toBeInTheDocument();

      await userEvent.click(screen.getByTestId("score-bonus-team-1"));
      await waitFor(() => expect(adjustScore).toHaveBeenCalledWith("room-1", "team-1", 1));
      // Used once, it goes back out of sight rather than staying exposed.
      await waitFor(() => expect(screen.queryByTestId("score-bonus-team-1")).not.toBeInTheDocument());
      expect(screen.getByTestId("score-bonus-toggle-team-1")).toHaveAttribute("aria-expanded", "false");
    });

    it("disables a team's own buttons while its adjustment is in flight, without affecting the other team's", async () => {
      await renderInProgress();
      let resolveAdjust!: (value: { scores: { "team-1": number; "team-2": number } }) => void;
      vi.mocked(adjustScore).mockReturnValueOnce(
        new Promise((resolve) => {
          resolveAdjust = resolve;
        }),
      );

      await userEvent.click(screen.getByTestId("score-penalty-team-1"));
      await waitFor(() => expect(screen.getByTestId("score-penalty-team-1")).toBeDisabled());
      // Team 2's own penalty button is untouched by team 1's in-flight request.
      expect(screen.getByTestId("score-penalty-team-2")).not.toBeDisabled();

      resolveAdjust({ scores: { "team-1": 3, "team-2": 2 } });
      await waitFor(() => expect(screen.getByTestId("score-penalty-team-1")).not.toBeDisabled());
    });
  });

  it("shows a scannable join QR code while people are joining, pointing at /play?code=<the join code>", async () => {
    render(
      <MemoryRouter>
        <HostView />
      </MemoryRouter>,
    );
    await userEvent.click(screen.getByTestId("start-button"));

    await waitFor(() => expect(screen.getByTestId("join-qr-code")).toBeInTheDocument());
    expect(screen.getByTestId("join-qr-code")).toHaveAttribute("src", expect.stringContaining("/play?code=ABCD"));

    useFishbowlStore.getState().applyRoomState({
      roomId: "room-1",
      joinCode: "ABCD",
      status: "in-progress",
      players: [],
      currentRound: 1,
      scores: { "team-1": 0, "team-2": 0 },
      activeTurn: null,
      teamNextIndex: { "team-1": 0, "team-2": 0 },
    });

    // No point scanning to join a game that's already started.
    await waitFor(() => expect(screen.queryByTestId("join-qr-code")).not.toBeInTheDocument());
  });

  it("cancels the game and returns to the title screen", async () => {
    render(
      <MemoryRouter>
        <HostView />
      </MemoryRouter>,
    );
    await userEvent.click(screen.getByTestId("start-button"));
    await waitFor(() => expect(screen.getByTestId("cancel-game-button")).toBeInTheDocument());

    await userEvent.click(screen.getByTestId("cancel-game-button"));

    await waitFor(() => expect(cancelRoom).toHaveBeenCalledWith("room-1"));
    await waitFor(() => expect(screen.getByTestId("start-button")).toBeInTheDocument());
    expect(stopGameShowMusic).toHaveBeenCalled();
  });

  it("shows a game-in-progress indicator once the first player starts the game", async () => {
    render(
      <MemoryRouter>
        <HostView />
      </MemoryRouter>,
    );
    await userEvent.click(screen.getByTestId("start-button"));
    await waitFor(() => expect(screen.getByTestId("join-code")).toHaveTextContent("ABCD"));

    useFishbowlStore.getState().applyRoomState({
      roomId: "room-1",
      joinCode: "ABCD",
      status: "in-progress",
      players: [{ playerId: "player-1", displayName: "Aunt Carol", teamId: "team-1", promptCount: 3 }],
      currentRound: 1,
      scores: { "team-1": 0, "team-2": 0 },
      activeTurn: null,
      teamNextIndex: { "team-1": 0, "team-2": 0 },
    });

    await waitFor(() => expect(screen.getByTestId("game-status")).toBeInTheDocument());
    expect(screen.getByTestId("waiting-for-turn")).toBeInTheDocument();
    expect(screen.queryByTestId("countdown")).not.toBeInTheDocument();
    expect(screen.queryByTestId("up-now-banner")).not.toBeInTheDocument();
  });

  it("shows the round and pending clue-giver by name, with no correct prompts yet — never any prompt text", async () => {
    render(
      <MemoryRouter>
        <HostView />
      </MemoryRouter>,
    );
    await userEvent.click(screen.getByTestId("start-button"));
    await waitFor(() => expect(screen.getByTestId("join-code")).toHaveTextContent("ABCD"));

    useFishbowlStore.getState().applyRoomState({
      roomId: "room-1",
      joinCode: "ABCD",
      status: "in-progress",
      players: [{ playerId: "player-1", displayName: "Aunt Carol", teamId: "team-1", promptCount: 3 }],
      currentRound: 1,
      scores: { "team-1": 0, "team-2": 0 },
      activeTurn: {
        turnId: "turn-1",
        round: 1,
        teamId: "team-1",
        clueGiverPlayerId: "player-1",
        startedAt: null,
        endsAt: null,
        secondsAllotted: 45,
        skipsRemaining: 1,
        promptsRemainingInRound: 5,
      },
      teamNextIndex: { "team-1": 0, "team-2": 0 },
    });

    await waitFor(() => expect(screen.getByTestId("up-now-banner")).toHaveTextContent("Aunt Carol"));
    expect(screen.getByTestId("round-corner")).toHaveTextContent("Round 1 — Taboo");
    expect(screen.getByTestId("correct-prompts-empty")).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/elephant|prompt text/i);
    // Nothing's actually ticking yet — the big top-center timer only
    // shows up once the clue-giver has started their turn.
    expect(screen.queryByTestId("countdown")).not.toBeInTheDocument();
    // The one window where skipping the waiting player is even an option.
    expect(screen.getByTestId("skip-waiting-turn-button")).toBeInTheDocument();
  });

  it("doesn't show the round corner before the game starts or after it ends", async () => {
    render(
      <MemoryRouter>
        <HostView />
      </MemoryRouter>,
    );
    await userEvent.click(screen.getByTestId("start-button"));
    await waitFor(() => expect(screen.getByTestId("join-code")).toHaveTextContent("ABCD"));
    expect(screen.queryByTestId("round-corner")).not.toBeInTheDocument(); // still in the lobby

    useFishbowlStore.getState().applyRoomState({
      roomId: "room-1",
      joinCode: "ABCD",
      status: "completed",
      players: [{ playerId: "player-1", displayName: "Aunt Carol", teamId: "team-1", promptCount: 3 }],
      currentRound: 3,
      scores: { "team-1": 10, "team-2": 4 },
      activeTurn: null,
      teamNextIndex: { "team-1": 0, "team-2": 0 },
    });

    await waitFor(() => expect(screen.getByTestId("game-status")).toHaveTextContent("Game over"));
    expect(screen.queryByTestId("round-corner")).not.toBeInTheDocument();
  });

  it("moves the join code from the centered lobby display to a small top-left corner once the game is on", async () => {
    render(
      <MemoryRouter>
        <HostView />
      </MemoryRouter>,
    );
    await userEvent.click(screen.getByTestId("start-button"));
    await waitFor(() => expect(screen.getByTestId("join-code")).toHaveTextContent("ABCD"));
    expect(screen.getByText(/join code/i)).toBeInTheDocument();

    useFishbowlStore.getState().applyRoomState({
      roomId: "room-1",
      joinCode: "ABCD",
      status: "in-progress",
      players: [{ playerId: "player-1", displayName: "Aunt Carol", teamId: "team-1", promptCount: 3 }],
      currentRound: 1,
      scores: { "team-1": 0, "team-2": 0 },
      activeTurn: null,
      teamNextIndex: { "team-1": 0, "team-2": 0 },
    });

    await waitFor(() => expect(screen.queryByText(/join code/i)).not.toBeInTheDocument());
    // Still findable (same testid), just relabeled and tucked into the corner now.
    expect(screen.getByTestId("join-code")).toHaveTextContent("ABCD");
  });

  it("shows a live countdown and prompts-remaining count once a turn has started", async () => {
    render(
      <MemoryRouter>
        <HostView />
      </MemoryRouter>,
    );
    await userEvent.click(screen.getByTestId("start-button"));
    await waitFor(() => expect(screen.getByTestId("join-code")).toHaveTextContent("ABCD"));

    useFishbowlStore.getState().applyRoomState({
      roomId: "room-1",
      joinCode: "ABCD",
      status: "in-progress",
      players: [{ playerId: "player-1", displayName: "Aunt Carol", teamId: "team-1", promptCount: 3 }],
      currentRound: 1,
      scores: { "team-1": 2, "team-2": 1 },
      activeTurn: {
        turnId: "turn-1",
        round: 1,
        teamId: "team-1",
        clueGiverPlayerId: "player-1",
        startedAt: new Date().toISOString(),
        endsAt: new Date(Date.now() + 30_000).toISOString(),
        secondsAllotted: 45,
        skipsRemaining: 1,
        promptsRemainingInRound: 3,
      },
      teamNextIndex: { "team-1": 0, "team-2": 0 },
    });

    await waitFor(() => expect(screen.getByTestId("countdown")).toBeInTheDocument());
    expect(screen.getByTestId("up-now-banner")).toHaveTextContent("Aunt Carol");
    expect(screen.getByTestId("game-status")).toHaveTextContent("3 left this round");
    expect(screen.getByTestId("correct-prompts-empty")).toBeInTheDocument();
    // Once a turn's actually running, skipping the current *prompt* is
    // mark-skip's job (the clue-giver's own button) — not this one's.
    expect(screen.queryByTestId("skip-waiting-turn-button")).not.toBeInTheDocument();
  });

  it("skips the waiting player's turn on click, telling the backend which room — not applying any change locally", async () => {
    render(
      <MemoryRouter>
        <HostView />
      </MemoryRouter>,
    );
    await userEvent.click(screen.getByTestId("start-button"));
    await waitFor(() => expect(screen.getByTestId("join-code")).toHaveTextContent("ABCD"));

    useFishbowlStore.getState().applyRoomState({
      roomId: "room-1",
      joinCode: "ABCD",
      status: "in-progress",
      players: [{ playerId: "player-1", displayName: "Aunt Carol", teamId: "team-1", promptCount: 3 }],
      currentRound: 1,
      scores: { "team-1": 0, "team-2": 0 },
      activeTurn: {
        turnId: "turn-1",
        round: 1,
        teamId: "team-1",
        clueGiverPlayerId: "player-1",
        startedAt: null,
        endsAt: null,
        secondsAllotted: 45,
        skipsRemaining: 1,
        promptsRemainingInRound: 5,
      },
      teamNextIndex: { "team-1": 0, "team-2": 0 },
    });

    await waitFor(() => expect(screen.getByTestId("skip-waiting-turn-button")).toBeInTheDocument());
    await userEvent.click(screen.getByTestId("skip-waiting-turn-button"));

    await waitFor(() => expect(skipWaitingTurn).toHaveBeenCalledWith("room-1"));
  });

  it("shows an error, and leaves the button usable again, when skipping the waiting turn fails", async () => {
    vi.mocked(skipWaitingTurn).mockRejectedValueOnce(new Error("already started"));
    render(
      <MemoryRouter>
        <HostView />
      </MemoryRouter>,
    );
    await userEvent.click(screen.getByTestId("start-button"));
    await waitFor(() => expect(screen.getByTestId("join-code")).toHaveTextContent("ABCD"));

    useFishbowlStore.getState().applyRoomState({
      roomId: "room-1",
      joinCode: "ABCD",
      status: "in-progress",
      players: [{ playerId: "player-1", displayName: "Aunt Carol", teamId: "team-1", promptCount: 3 }],
      currentRound: 1,
      scores: { "team-1": 0, "team-2": 0 },
      activeTurn: {
        turnId: "turn-1",
        round: 1,
        teamId: "team-1",
        clueGiverPlayerId: "player-1",
        startedAt: null,
        endsAt: null,
        secondsAllotted: 45,
        skipsRemaining: 1,
        promptsRemainingInRound: 5,
      },
      teamNextIndex: { "team-1": 0, "team-2": 0 },
    });

    await waitFor(() => expect(screen.getByTestId("skip-waiting-turn-button")).toBeInTheDocument());
    await userEvent.click(screen.getByTestId("skip-waiting-turn-button"));

    await waitFor(() => expect(screen.getByText(/could not skip that turn/i)).toBeInTheDocument());
    expect(screen.getByTestId("skip-waiting-turn-button")).not.toBeDisabled();
  });

  it("builds up a live list of prompts accepted this round (across turns), with live reaction tallies, resetting on the next round", async () => {
    render(
      <MemoryRouter>
        <HostView />
      </MemoryRouter>,
    );
    await userEvent.click(screen.getByTestId("start-button"));
    await waitFor(() => expect(screen.getByTestId("join-code")).toHaveTextContent("ABCD"));

    // .at(-1), not [0] — connectToRoomResilient's mock call history isn't
    // reset between tests, so earlier tests' calls are still in there too.
    const calls = vi.mocked(connectToRoomResilient).mock.calls;
    const onMessage = calls[calls.length - 1][1];
    function send(message: ServerToClientMessage): void {
      act(() => onMessage(message));
    }

    useFishbowlStore.getState().applyRoomState({
      roomId: "room-1",
      joinCode: "ABCD",
      status: "in-progress",
      players: [{ playerId: "player-1", displayName: "Aunt Carol", teamId: "team-1", promptCount: 3 }],
      currentRound: 1,
      scores: { "team-1": 0, "team-2": 0 },
      activeTurn: {
        turnId: "turn-1",
        round: 1,
        teamId: "team-1",
        clueGiverPlayerId: "player-1",
        startedAt: new Date().toISOString(),
        endsAt: new Date(Date.now() + 30_000).toISOString(),
        secondsAllotted: 45,
        skipsRemaining: 1,
        promptsRemainingInRound: 3,
      },
      teamNextIndex: { "team-1": 0, "team-2": 0 },
    });
    await waitFor(() => expect(screen.getByTestId("correct-prompts-empty")).toBeInTheDocument());

    send({ type: "prompt-resolved", roomId: "room-1", turnId: "turn-1", promptId: "p1", outcome: "correct", text: "Elephant" });
    // A skip shouldn't show up in the correct-prompts feed at all.
    send({ type: "prompt-resolved", roomId: "room-1", turnId: "turn-1", promptId: "p2", outcome: "skipped" });
    // A different turn within the *same* round still counts — this feed
    // is round-scoped, not turn-scoped.
    send({ type: "prompt-resolved", roomId: "room-1", turnId: "turn-2", promptId: "p4", outcome: "correct", text: "Giraffe" });
    send({ type: "prompt-reaction-updated", roomId: "room-1", promptId: "p1", counts: { "😂": 2, "👍": 1, "👎": 0, "😍": 0, "😴": 0 } });

    await waitFor(() => expect(screen.getByTestId("correct-prompts-list")).toHaveTextContent("Elephant"));
    const list = screen.getByTestId("correct-prompts-list");
    expect(list).toHaveTextContent("Giraffe");
    expect(screen.queryByTestId("correct-prompts-empty")).not.toBeInTheDocument();
    expect(screen.getByTestId("prompt-reactions-p1")).toHaveTextContent("😂 2");
    expect(screen.getByTestId("prompt-reactions-p1")).toHaveTextContent("👍 1");
    expect(screen.queryByTestId("prompt-reactions-p4")).not.toBeInTheDocument(); // nothing reacted to yet

    // The next round starting (currentRound changes) clears the feed.
    useFishbowlStore.getState().applyRoomState({
      roomId: "room-1",
      joinCode: "ABCD",
      status: "in-progress",
      players: [{ playerId: "player-1", displayName: "Aunt Carol", teamId: "team-1", promptCount: 3 }],
      currentRound: 2,
      scores: { "team-1": 2, "team-2": 0 },
      activeTurn: {
        turnId: "turn-3",
        round: 2,
        teamId: "team-2",
        clueGiverPlayerId: "player-2",
        startedAt: null,
        endsAt: null,
        secondsAllotted: 45,
        skipsRemaining: 1,
        promptsRemainingInRound: 10,
      },
      teamNextIndex: { "team-1": 0, "team-2": 0 },
    });

    await waitFor(() => expect(screen.getByTestId("correct-prompts-empty")).toBeInTheDocument());
    expect(screen.queryByTestId("correct-prompts-list")).not.toBeInTheDocument();
  });

  it("shows who's up now and who's up next, right under the timer, once a turn is active", async () => {
    render(
      <MemoryRouter>
        <HostView />
      </MemoryRouter>,
    );
    await userEvent.click(screen.getByTestId("start-button"));
    await waitFor(() => expect(screen.getByTestId("join-code")).toHaveTextContent("ABCD"));

    useFishbowlStore.getState().applyRoomState({
      roomId: "room-1",
      joinCode: "ABCD",
      status: "in-progress",
      players: [
        { playerId: "player-1", displayName: "Aunt Carol", teamId: "team-1", promptCount: 3 },
        { playerId: "player-2", displayName: "Uncle Bob", teamId: "team-2", promptCount: 3 },
        { playerId: "player-3", displayName: "Grandpa Joe", teamId: "team-2", promptCount: 3 },
      ],
      currentRound: 1,
      scores: { "team-1": 2, "team-2": 1 },
      activeTurn: {
        turnId: "turn-1",
        round: 1,
        teamId: "team-1",
        clueGiverPlayerId: "player-1",
        startedAt: null,
        endsAt: null,
        secondsAllotted: 45,
        skipsRemaining: 1,
        promptsRemainingInRound: 7,
      },
      // team-2's next index of 1 means "Grandpa Joe" (the second-joined
      // team-2 player) is up for them next, not "Uncle Bob".
      teamNextIndex: { "team-1": 0, "team-2": 1 },
    });

    await waitFor(() => expect(screen.getByTestId("up-now-banner")).toHaveTextContent("Aunt Carol"));
    const banner = screen.getByTestId("up-now-banner");
    expect(banner).toHaveTextContent("Aunt Carol");
    expect(banner).toHaveTextContent("Team 1");
    expect(banner).toHaveTextContent("Grandpa Joe");
    expect(banner).toHaveTextContent("Team 2");
    expect(banner).not.toHaveTextContent("Uncle Bob");
    // Shown as soon as the turn's assigned, even before the clue-giver
    // has tapped Start — there's no countdown yet, but there is a turn.
    expect(screen.queryByTestId("countdown")).not.toBeInTheDocument();
  });

  it("shows final results once the game is completed", async () => {
    render(
      <MemoryRouter>
        <HostView />
      </MemoryRouter>,
    );
    await userEvent.click(screen.getByTestId("start-button"));
    await waitFor(() => expect(screen.getByTestId("join-code")).toHaveTextContent("ABCD"));

    useFishbowlStore.getState().applyRoomState({
      roomId: "room-1",
      joinCode: "ABCD",
      status: "completed",
      players: [{ playerId: "player-1", displayName: "Aunt Carol", teamId: "team-1", promptCount: 3 }],
      currentRound: null,
      scores: { "team-1": 10, "team-2": 4 },
      activeTurn: null,
      teamNextIndex: { "team-1": 0, "team-2": 0 },
    });

    await waitFor(() => expect(screen.getByTestId("game-status")).toHaveTextContent("Team 1 wins"));
    expect(screen.getByTestId("scoreboard")).toHaveTextContent("Team 1: 10");
  });

  it("floods a player's tile with an applaud animation when they're given props, and only that player's tile", async () => {
    render(
      <MemoryRouter>
        <HostView />
      </MemoryRouter>,
    );
    await userEvent.click(screen.getByTestId("start-button"));
    await waitFor(() => expect(screen.getByTestId("join-code")).toHaveTextContent("ABCD"));

    useFishbowlStore.getState().applyRoomState({
      roomId: "room-1",
      joinCode: "ABCD",
      status: "in-progress",
      players: [
        { playerId: "player-1", displayName: "Aunt Carol", teamId: "team-1", promptCount: 3 },
        { playerId: "player-2", displayName: "Uncle Bob", teamId: "team-1", promptCount: 3 },
      ],
      currentRound: 1,
      scores: { "team-1": 0, "team-2": 0 },
      activeTurn: null,
      teamNextIndex: { "team-1": 0, "team-2": 0 },
    });
    await waitFor(() => expect(screen.getByTestId("team-panel-team-1")).toHaveTextContent("Aunt Carol"));

    // .at(-1), not [0] — see the note on the correct-prompts test above;
    // the mock's call history isn't reset between tests in this file.
    const calls = vi.mocked(connectToRoomResilient).mock.calls;
    const onMessage = calls[calls.length - 1][1];

    act(() => onMessage({ type: "props-given", roomId: "room-1", playerId: "player-2" }));

    expect(screen.getByTestId("props-flood-player-2")).toBeInTheDocument();
    expect(screen.queryByTestId("props-flood-player-1")).not.toBeInTheDocument();
  });

  it("shows a reconnecting banner only while connectToRoomResilient reports a disconnect, and hides it again once reconnected", async () => {
    render(
      <MemoryRouter>
        <HostView />
      </MemoryRouter>,
    );
    await userEvent.click(screen.getByTestId("start-button"));
    await waitFor(() => expect(screen.getByTestId("join-code")).toHaveTextContent("ABCD"));

    // .at(-1), not [0] — see the note on the correct-prompts test above;
    // the mock's call history isn't reset between tests in this file.
    const calls = vi.mocked(connectToRoomResilient).mock.calls;
    const onStatusChange = calls[calls.length - 1][2];
    expect(onStatusChange).toBeTypeOf("function");

    expect(screen.queryByTestId("connection-status-banner")).not.toBeInTheDocument();

    act(() => onStatusChange?.("disconnected"));
    expect(screen.getByTestId("connection-status-banner")).toBeInTheDocument();

    act(() => onStatusChange?.("connected"));
    expect(screen.queryByTestId("connection-status-banner")).not.toBeInTheDocument();
  });

  it("includes a manual switch-to-player link", () => {
    render(
      <MemoryRouter>
        <HostView />
      </MemoryRouter>,
    );
    expect(screen.getByRole("link", { name: /switch to player view/i })).toHaveAttribute("href", "/play");
  });
});
