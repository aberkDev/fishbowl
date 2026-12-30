import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { HostView } from "../src/routes/HostView";
import { useFishbowlStore } from "../src/state/store";
import { cancelRoom } from "../src/api/client";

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
}));

// connectToRoom opens a real WebSocket — not available/needed for this
// component-level test, which only asserts on createRoom()'s result.
vi.mock("../src/ws/socket", () => ({
  connectToRoom: vi.fn(() => ({ close: vi.fn() })),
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
    });
    startGameShowMusic.mockClear();
    stopGameShowMusic.mockClear();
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
  });

  it("shows the round, score, and pending clue-giver by name — never any prompt text", async () => {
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

    await waitFor(() => expect(screen.getByTestId("turn-pending")).toHaveTextContent("Aunt Carol"));
    expect(screen.getByText("Round 1 — Taboo")).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/elephant|prompt text/i);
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

    await waitFor(() => expect(screen.getByTestId("turn-in-progress")).toHaveTextContent("Aunt Carol"));
    expect(screen.getByTestId("turn-in-progress")).toHaveTextContent("3 prompts left");
    expect(screen.getByTestId("countdown")).toBeInTheDocument();
    expect(screen.getByTestId("scoreboard")).toHaveTextContent("Team 1: 2");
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

  it("includes a manual switch-to-player link", () => {
    render(
      <MemoryRouter>
        <HostView />
      </MemoryRouter>,
    );
    expect(screen.getByRole("link", { name: /switch to player view/i })).toHaveAttribute("href", "/play");
  });
});
