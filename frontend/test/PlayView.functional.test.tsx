import { afterEach, describe, expect, it, vi } from "vitest";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { PlayView } from "../src/routes/PlayView";
import { useFishbowlStore } from "../src/state/store";
import { submitPrompt } from "../src/api/client";
import { loadPlayerSession, savePlayerSession } from "../src/state/playerSession";
import { connectToRoom, connectToRoomResilient, send } from "../src/ws/socket";

vi.mock("../src/api/client", () => ({
  resolveJoinCode: vi.fn(async (code: string) =>
    code.toUpperCase() === "ABCD" ? { roomId: "room-1" } : null,
  ),
  submitPrompt: vi.fn(async () => ({ ok: true, promptId: "prompt-1" })),
  // The end-of-game dashboard's own fetch — null keeps it a no-op here,
  // same as a room with nothing to recap; GameSummaryDashboard.test.tsx
  // covers its actual rendering.
  fetchGameSummary: vi.fn(async () => null),
}));

let lastOnMessage: ((message: unknown) => void) | null = null;
let lastOnStatusChange: ((status: "connected" | "disconnected") => void) | null = null;
// Every post-join action goes through whatever connectToRoomResilient
// handed back (see PlayView's bootstrap-then-resilient handoff) rather
// than the bare `send` export directly — routing the resilient
// connection's own `.send` through this same mock keeps every existing
// `expect(send).toHaveBeenCalledWith(...)` assertion below meaningful
// without having to know which connection a given action went over.
// vi.hoisted (not a plain const) because the mock factory below is
// itself hoisted above normal module-scope initialization.
const { sendMock } = vi.hoisted(() => ({ sendMock: vi.fn() }));

vi.mock("../src/ws/socket", () => ({
  connectToRoom: vi.fn((_roomId: string, onMessage: (message: unknown) => void) => {
    lastOnMessage = onMessage;
    const listeners: Record<string, () => void> = {};
    return {
      addEventListener: (event: string, cb: () => void) => {
        listeners[event] = cb;
        cb(); // simulate the socket opening immediately
      },
      close: vi.fn(),
    };
  }),
  connectToRoomResilient: vi.fn(
    (
      _roomId: string,
      onMessage: (message: unknown) => void,
      onStatusChange?: (status: "connected" | "disconnected") => void,
    ) => {
      lastOnMessage = onMessage;
      lastOnStatusChange = onStatusChange ?? null;
      onStatusChange?.("connected");
      return {
        send: (message: unknown) => sendMock("resilient-connection", message),
        close: vi.fn(),
      };
    },
  ),
  send: sendMock,
}));

describe("PlayView", () => {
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
    });
    sessionStorage.clear();
    lastOnMessage = null;
    lastOnStatusChange = null;
    vi.clearAllMocks(); // clears call history only — vi.fn()'s own mocked implementations above are untouched
  });

  it("shows a join form before joining a room", () => {
    render(
      <MemoryRouter>
        <PlayView />
      </MemoryRouter>,
    );
    expect(screen.getByTestId("join-code-input")).toBeInTheDocument();
    expect(screen.getByTestId("display-name-input")).toBeInTheDocument();
  });

  it("prefills the join code from a scanned QR code's ?code= query param", () => {
    window.history.pushState({}, "", "/play?code=ABCD");
    try {
      render(
        <MemoryRouter>
          <PlayView />
        </MemoryRouter>,
      );
      expect(screen.getByTestId("join-code-input")).toHaveValue("ABCD");
    } finally {
      window.history.pushState({}, "", "/play"); // leave no trace for later tests
    }
  });

  it("shows an error for an unknown join code", async () => {
    render(
      <MemoryRouter>
        <PlayView />
      </MemoryRouter>,
    );
    await userEvent.type(screen.getByTestId("join-code-input"), "ZZZZ");
    await userEvent.type(screen.getByTestId("display-name-input"), "Aunt Carol");
    await userEvent.click(screen.getByTestId("join-button"));

    await waitFor(() => expect(screen.getByTestId("join-error")).toBeInTheDocument());
  });

  it("joins the lobby and shows team-pick buttons once a playerId is assigned", async () => {
    render(
      <MemoryRouter>
        <PlayView />
      </MemoryRouter>,
    );
    await userEvent.type(screen.getByTestId("join-code-input"), "ABCD");
    await userEvent.type(screen.getByTestId("display-name-input"), "Aunt Carol");
    await userEvent.click(screen.getByTestId("join-button"));

    // The real "joined" WS message would set this; simulate it directly
    // since the socket itself is mocked out above.
    useFishbowlStore.getState().setPlayerId("player-1");

    await waitFor(() => expect(screen.getByTestId("join-team-1")).toBeInTheDocument());
    expect(screen.getByTestId("join-team-2")).toBeInTheDocument();
    // Small reminder of the room's join code, always visible once in — not part of the join form itself.
    expect(screen.getByTestId("join-code-footer")).toHaveTextContent("ABCD");
  });

  it("lets a joined player submit a prompt and shows the roster's per-player counts", async () => {
    useFishbowlStore.setState({
      roomId: "room-1",
      joinCode: "ABCD",
      playerId: "player-1",
      players: [
        { playerId: "player-1", displayName: "Aunt Carol", teamId: null, promptCount: 0 },
        { playerId: "player-2", displayName: "Uncle Bob", teamId: "team-1", promptCount: 2 },
      ],
    });

    render(
      <MemoryRouter>
        <PlayView />
      </MemoryRouter>,
    );

    expect(screen.getByTestId("prompt-input")).toBeInTheDocument();
    await userEvent.type(screen.getByTestId("prompt-input"), "A rubber chicken");
    await userEvent.click(screen.getByTestId("submit-prompt-button"));

    await waitFor(() => expect(submitPrompt).toHaveBeenCalledWith("room-1", "player-1", "A rubber chicken"));
    expect(screen.getByText(/2\/3 prompts/)).toBeInTheDocument();
  });

  it("expands one lobby roster row at a time and lets you give that player props", async () => {
    render(
      <MemoryRouter>
        <PlayView />
      </MemoryRouter>,
    );
    await joinThenSetRoster([
      { playerId: "player-1", displayName: "Aunt Carol", teamId: null, promptCount: 0 },
      { playerId: "player-2", displayName: "Uncle Bob", teamId: "team-1", promptCount: 2 },
    ]);

    expect(screen.queryByTestId("give-props-button-player-1")).not.toBeInTheDocument();
    expect(screen.queryByTestId("give-props-button-player-2")).not.toBeInTheDocument();

    // I'm player-1 — my own row expands, but has no Give Props button
    // (nothing else to show there either, so the panel itself is absent).
    await userEvent.click(screen.getByTestId("player-row-player-1"));
    expect(screen.queryByTestId("player-row-expanded-player-1")).not.toBeInTheDocument();
    expect(screen.queryByTestId("give-props-button-player-1")).not.toBeInTheDocument();

    // Opening a second row closes the first — only one at a time.
    await userEvent.click(screen.getByTestId("player-row-player-2"));
    expect(screen.queryByTestId("give-props-button-player-1")).not.toBeInTheDocument();
    expect(screen.getByTestId("give-props-button-player-2")).toBeInTheDocument();

    await userEvent.click(screen.getByTestId("give-props-button-player-2"));
    expect(send).toHaveBeenCalledWith(expect.anything(), { type: "give-props", roomId: "room-1", playerId: "player-2" });
    expect(screen.getByTestId("give-props-button-player-2")).toHaveTextContent("Sent!");
    expect(screen.getByTestId("give-props-button-player-2")).toBeDisabled();

    // Clicking the row's own header again (not just a second row) closes it too.
    await userEvent.click(screen.getByTestId("player-row-player-2"));
    expect(screen.queryByTestId("give-props-button-player-2")).not.toBeInTheDocument();
  });

  it("shows a done message once a player has submitted all 3 prompts", () => {
    useFishbowlStore.setState({
      roomId: "room-1",
      joinCode: "ABCD",
      playerId: "player-1",
      players: [{ playerId: "player-1", displayName: "Aunt Carol", teamId: null, promptCount: 3 }],
    });

    render(
      <MemoryRouter>
        <PlayView />
      </MemoryRouter>,
    );

    expect(screen.getByTestId("prompts-done")).toBeInTheDocument();
    expect(screen.queryByTestId("prompt-input")).not.toBeInTheDocument();
  });

  it("returns to the join form with a message when the host cancels the game", async () => {
    render(
      <MemoryRouter>
        <PlayView />
      </MemoryRouter>,
    );
    await userEvent.type(screen.getByTestId("join-code-input"), "ABCD");
    await userEvent.type(screen.getByTestId("display-name-input"), "Aunt Carol");
    await userEvent.click(screen.getByTestId("join-button"));
    useFishbowlStore.getState().setPlayerId("player-1");
    await waitFor(() => expect(screen.getByTestId("join-team-1")).toBeInTheDocument());

    lastOnMessage?.({ type: "room-cancelled", roomId: "room-1" });

    await waitFor(() => expect(screen.getByTestId("join-code-input")).toBeInTheDocument());
    expect(screen.getByTestId("join-error")).toHaveTextContent(/cancelled/i);
  });

  it("lets a joined player leave, clearing their session and returning to the join form", async () => {
    render(
      <MemoryRouter>
        <PlayView />
      </MemoryRouter>,
    );
    await userEvent.type(screen.getByTestId("join-code-input"), "ABCD");
    await userEvent.type(screen.getByTestId("display-name-input"), "Aunt Carol");
    await userEvent.click(screen.getByTestId("join-button"));
    lastOnMessage?.({ type: "joined", roomId: "room-1", playerId: "player-1" });
    await waitFor(() => expect(screen.getByTestId("leave-button")).toBeInTheDocument());

    await userEvent.click(screen.getByTestId("leave-button"));

    expect(send).toHaveBeenCalledWith(expect.anything(), { type: "leave-room", roomId: "room-1", playerId: "player-1" });
    expect(screen.getByTestId("join-code-input")).toBeInTheDocument();
    expect(loadPlayerSession()).toBeNull();
  });

  it("saves a session once joined, so a refresh can restore it", async () => {
    render(
      <MemoryRouter>
        <PlayView />
      </MemoryRouter>,
    );
    await userEvent.type(screen.getByTestId("join-code-input"), "ABCD");
    await userEvent.type(screen.getByTestId("display-name-input"), "Aunt Carol");
    await userEvent.click(screen.getByTestId("join-button"));

    lastOnMessage?.({ type: "joined", roomId: "room-1", playerId: "player-1" });

    await waitFor(() =>
      expect(loadPlayerSession()).toEqual({
        roomId: "room-1",
        joinCode: "ABCD",
        playerId: "player-1",
        displayName: "Aunt Carol",
      }),
    );
  });

  it("restores a saved session on mount, skipping the join form", async () => {
    savePlayerSession({ roomId: "room-1", joinCode: "ABCD", playerId: "player-1", displayName: "Aunt Carol" });

    render(
      <MemoryRouter>
        <PlayView />
      </MemoryRouter>,
    );
    expect(screen.getByTestId("restoring-session")).toBeInTheDocument();

    lastOnMessage?.({
      type: "room-state",
      roomId: "room-1",
      state: {
        roomId: "room-1",
        joinCode: "ABCD",
        status: "lobby",
        players: [{ playerId: "player-1", displayName: "Aunt Carol", teamId: null, promptCount: 1 }],
        currentRound: null,
        scores: { "team-1": 0, "team-2": 0 },
        activeTurn: null,
      },
    });

    await waitFor(() => expect(screen.getByTestId("join-team-1")).toBeInTheDocument());
    expect(screen.queryByTestId("restoring-session")).not.toBeInTheDocument();
  });

  it("falls back to the join form and clears the session if the restored player is no longer in the room", async () => {
    savePlayerSession({ roomId: "room-1", joinCode: "ABCD", playerId: "player-1", displayName: "Aunt Carol" });

    render(
      <MemoryRouter>
        <PlayView />
      </MemoryRouter>,
    );

    lastOnMessage?.({
      type: "room-state",
      roomId: "room-1",
      state: {
        roomId: "room-1",
        joinCode: "ABCD",
        status: "lobby",
        players: [],
        currentRound: null,
        scores: { "team-1": 0, "team-2": 0 },
        activeTurn: null,
      },
    });

    await waitFor(() => expect(screen.getByTestId("join-code-input")).toBeInTheDocument());
    expect(loadPlayerSession()).toBeNull();
  });

  it("falls back to the join form if the restored room no longer exists", async () => {
    savePlayerSession({ roomId: "room-1", joinCode: "ABCD", playerId: "player-1", displayName: "Aunt Carol" });

    render(
      <MemoryRouter>
        <PlayView />
      </MemoryRouter>,
    );

    lastOnMessage?.({ type: "error", message: "no such room" });

    await waitFor(() => expect(screen.getByTestId("join-code-input")).toBeInTheDocument());
    expect(loadPlayerSession()).toBeNull();
  });

  /** Joins (establishing the real socketRef start-game is sent over, same as the "leave" tests do), then overrides the roster to whatever the test needs. */
  async function joinThenSetRoster(players: Array<{ playerId: string; displayName: string; teamId: string | null; promptCount: number }>): Promise<void> {
    await userEvent.type(screen.getByTestId("join-code-input"), "ABCD");
    await userEvent.type(screen.getByTestId("display-name-input"), "Aunt Carol");
    await userEvent.click(screen.getByTestId("join-button"));
    lastOnMessage?.({ type: "joined", roomId: "room-1", playerId: "player-1" });
    lastOnMessage?.({
      type: "room-state",
      roomId: "room-1",
      state: {
        roomId: "room-1",
        joinCode: "ABCD",
        status: "lobby",
        players,
        currentRound: null,
        scores: { "team-1": 0, "team-2": 0 },
        activeTurn: null,
      },
    });
    await waitFor(() => expect(screen.getByTestId("join-team-1")).toBeInTheDocument());
  }

  it("lets the first player to join start the game straight away once everyone's prompts are in", async () => {
    const confirmSpy = vi.spyOn(window, "confirm");
    render(
      <MemoryRouter>
        <PlayView />
      </MemoryRouter>,
    );
    await joinThenSetRoster([
      { playerId: "player-1", displayName: "Aunt Carol", teamId: null, promptCount: 3 },
      { playerId: "player-2", displayName: "Uncle Bob", teamId: "team-1", promptCount: 3 },
    ]);

    await userEvent.click(screen.getByTestId("start-game-button"));

    expect(confirmSpy).not.toHaveBeenCalled(); // nobody's incomplete, so no warning needed
    expect(send).toHaveBeenCalledWith(expect.anything(), { type: "start-game", roomId: "room-1", playerId: "player-1" });
    confirmSpy.mockRestore();
  });

  it("warns the first player before starting if someone hasn't submitted all their prompts, and respects cancelling that warning", async () => {
    const confirmSpy = vi.spyOn(window, "confirm").mockReturnValue(false);
    render(
      <MemoryRouter>
        <PlayView />
      </MemoryRouter>,
    );
    await joinThenSetRoster([
      { playerId: "player-1", displayName: "Aunt Carol", teamId: null, promptCount: 3 },
      { playerId: "player-2", displayName: "Uncle Bob", teamId: "team-1", promptCount: 1 },
    ]);

    await userEvent.click(screen.getByTestId("start-game-button"));

    expect(confirmSpy).toHaveBeenCalledWith(expect.stringMatching(/Uncle Bob.*hasn't submitted/));
    expect(send).not.toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ type: "start-game" }));

    confirmSpy.mockReturnValue(true);
    await userEvent.click(screen.getByTestId("start-game-button"));
    expect(send).toHaveBeenCalledWith(expect.anything(), { type: "start-game", roomId: "room-1", playerId: "player-1" });

    confirmSpy.mockRestore();
  });

  it("doesn't show the Start game button to anyone except the first player to join", () => {
    useFishbowlStore.setState({
      roomId: "room-1",
      joinCode: "ABCD",
      playerId: "player-2",
      status: "lobby",
      players: [
        { playerId: "player-1", displayName: "Aunt Carol", teamId: null, promptCount: 0 },
        { playerId: "player-2", displayName: "Uncle Bob", teamId: null, promptCount: 0 },
      ],
    });

    render(
      <MemoryRouter>
        <PlayView />
      </MemoryRouter>,
    );

    expect(screen.queryByTestId("start-game-button")).not.toBeInTheDocument();
  });

  it("switches to the in-progress view once the game has started", () => {
    useFishbowlStore.setState({
      roomId: "room-1",
      joinCode: "ABCD",
      playerId: "player-1",
      status: "in-progress",
      players: [{ playerId: "player-1", displayName: "Aunt Carol", teamId: "team-1", promptCount: 3 }],
      currentRound: 1,
      scores: { "team-1": 0, "team-2": 0 },
      activeTurn: null,
    });

    render(
      <MemoryRouter>
        <PlayView />
      </MemoryRouter>,
    );

    expect(screen.getByTestId("round-label")).toHaveTextContent("Round 1");
    expect(screen.getByTestId("waiting-for-turn")).toBeInTheDocument();
    expect(screen.queryByTestId("join-team-1")).not.toBeInTheDocument();
    expect(screen.queryByTestId("start-game-button")).not.toBeInTheDocument();
    expect(screen.getByTestId("leave-button")).toBeInTheDocument();
  });

  it("shows a Start button for the designated clue-giver before their turn starts, and sends start-turn on click", async () => {
    render(
      <MemoryRouter>
        <PlayView />
      </MemoryRouter>,
    );
    await joinThenSetRoster([
      { playerId: "player-1", displayName: "Aunt Carol", teamId: "team-1", promptCount: 3 },
      { playerId: "player-2", displayName: "Uncle Bob", teamId: "team-2", promptCount: 3 },
    ]);

    lastOnMessage?.({
      type: "room-state",
      roomId: "room-1",
      state: {
        roomId: "room-1",
        joinCode: "ABCD",
        status: "in-progress",
        players: [
          { playerId: "player-1", displayName: "Aunt Carol", teamId: "team-1", promptCount: 3 },
          { playerId: "player-2", displayName: "Uncle Bob", teamId: "team-2", promptCount: 3 },
        ],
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
      },
    });

    await waitFor(() => expect(screen.getByTestId("start-turn-button")).toBeInTheDocument());
    await userEvent.click(screen.getByTestId("start-turn-button"));

    expect(send).toHaveBeenCalledWith(expect.anything(), { type: "start-turn", roomId: "room-1", playerId: "player-1" });
  });

  it("reveals the private prompt, a live countdown, and Got it!/Skip once my turn has started", async () => {
    render(
      <MemoryRouter>
        <PlayView />
      </MemoryRouter>,
    );
    await joinThenSetRoster([{ playerId: "player-1", displayName: "Aunt Carol", teamId: "team-1", promptCount: 3 }]);

    lastOnMessage?.({
      type: "room-state",
      roomId: "room-1",
      state: {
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
          endsAt: new Date(Date.now() + 45_000).toISOString(),
          secondsAllotted: 45,
          skipsRemaining: 1,
          promptsRemainingInRound: 5,
        },
      },
    });
    lastOnMessage?.({ type: "your-prompt", roomId: "room-1", turnId: "turn-1", promptId: "prompt-1", text: "Elephant" });

    await waitFor(() => expect(screen.getByTestId("current-prompt")).toHaveTextContent("Elephant"));
    expect(screen.getByTestId("countdown")).toBeInTheDocument();

    await userEvent.click(screen.getByTestId("got-it-button"));
    expect(send).toHaveBeenCalledWith(expect.anything(), {
      type: "mark-correct",
      roomId: "room-1",
      playerId: "player-1",
      turnId: "turn-1",
    });

    await userEvent.click(screen.getByTestId("skip-button"));
    expect(send).toHaveBeenCalledWith(expect.anything(), {
      type: "mark-skip",
      roomId: "room-1",
      playerId: "player-1",
      turnId: "turn-1",
    });
  });

  it("shows who's up without revealing any prompt when it's someone else's turn", async () => {
    render(
      <MemoryRouter>
        <PlayView />
      </MemoryRouter>,
    );
    await joinThenSetRoster([
      { playerId: "player-1", displayName: "Aunt Carol", teamId: "team-1", promptCount: 3 },
      { playerId: "player-2", displayName: "Uncle Bob", teamId: "team-2", promptCount: 3 },
    ]);

    lastOnMessage?.({
      type: "room-state",
      roomId: "room-1",
      state: {
        roomId: "room-1",
        joinCode: "ABCD",
        status: "in-progress",
        players: [
          { playerId: "player-1", displayName: "Aunt Carol", teamId: "team-1", promptCount: 3 },
          { playerId: "player-2", displayName: "Uncle Bob", teamId: "team-2", promptCount: 3 },
        ],
        currentRound: 1,
        scores: { "team-1": 0, "team-2": 0 },
        activeTurn: {
          turnId: "turn-1",
          round: 1,
          teamId: "team-2",
          clueGiverPlayerId: "player-2",
          startedAt: null,
          endsAt: null,
          secondsAllotted: 45,
          skipsRemaining: 1,
          promptsRemainingInRound: 5,
        },
      },
    });

    await waitFor(() => expect(screen.getByTestId("waiting-for-clue-giver")).toHaveTextContent("Uncle Bob"));
    expect(screen.queryByTestId("current-prompt")).not.toBeInTheDocument();
    expect(screen.queryByTestId("start-turn-button")).not.toBeInTheDocument();
  });

  it("shows each team's turn order in tabs, tagging who's up now and who's up next, and lets you switch tabs", async () => {
    render(
      <MemoryRouter>
        <PlayView />
      </MemoryRouter>,
    );
    await joinThenSetRoster([
      { playerId: "player-1", displayName: "Aunt Carol", teamId: "team-1", promptCount: 3 },
      { playerId: "player-2", displayName: "Uncle Bob", teamId: "team-2", promptCount: 3 },
    ]);

    lastOnMessage?.({
      type: "room-state",
      roomId: "room-1",
      state: {
        roomId: "room-1",
        joinCode: "ABCD",
        status: "in-progress",
        players: [
          { playerId: "player-1", displayName: "Aunt Carol", teamId: "team-1", promptCount: 3 },
          { playerId: "player-2", displayName: "Uncle Bob", teamId: "team-2", promptCount: 3 },
          { playerId: "player-3", displayName: "Grandpa Joe", teamId: "team-1", promptCount: 3 },
        ],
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
      },
    });

    // Defaults to my own team's tab (I'm player-1, on team-1).
    await waitFor(() => expect(screen.getByTestId("team-order-list")).toHaveTextContent("Aunt Carol"));
    expect(within(screen.getByTestId("team-order-list")).getByText("Aunt Carol (you)")).toBeInTheDocument();
    expect(screen.getByTestId("order-badge-up-now")).toBeInTheDocument();
    expect(screen.queryByTestId("order-badge-up-next")).not.toBeInTheDocument(); // only 1 team-1 player is "up" anything right now

    await userEvent.click(screen.getByTestId("team-tab-2"));
    await waitFor(() => expect(screen.getByTestId("team-order-list")).toHaveTextContent("Uncle Bob"));
    expect(screen.queryByTestId("order-badge-up-now")).not.toBeInTheDocument(); // it's not team-2's turn
    expect(screen.getByTestId("order-badge-up-next")).toBeInTheDocument(); // but Uncle Bob is next up for team-2
  });

  it("also lets you expand a row and give props from the in-progress team-order list", async () => {
    render(
      <MemoryRouter>
        <PlayView />
      </MemoryRouter>,
    );
    await joinThenSetRoster([
      { playerId: "player-1", displayName: "Aunt Carol", teamId: "team-1", promptCount: 3 },
      { playerId: "player-2", displayName: "Uncle Bob", teamId: "team-2", promptCount: 3 },
    ]);

    lastOnMessage?.({
      type: "room-state",
      roomId: "room-1",
      state: {
        roomId: "room-1",
        joinCode: "ABCD",
        status: "in-progress",
        players: [
          { playerId: "player-1", displayName: "Aunt Carol", teamId: "team-1", promptCount: 3 },
          { playerId: "player-2", displayName: "Uncle Bob", teamId: "team-2", promptCount: 3 },
        ],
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
      },
    });

    // I'm player-1 — switch to team-2's tab to give props to someone
    // other than myself (my own row never has a Give Props button).
    await waitFor(() => expect(screen.getByTestId("team-order-list")).toHaveTextContent("Aunt Carol"));
    await userEvent.click(screen.getByTestId("team-tab-2"));
    await waitFor(() => expect(screen.getByTestId("team-order-list")).toHaveTextContent("Uncle Bob"));
    await userEvent.click(screen.getByTestId("player-row-player-2"));
    await userEvent.click(screen.getByTestId("give-props-button-player-2"));

    expect(send).toHaveBeenCalledWith(expect.anything(), { type: "give-props", roomId: "room-1", playerId: "player-2" });
  });

  it("shows prompts accepted this round with live reaction tallies, lets you react, and resets on the next round", async () => {
    render(
      <MemoryRouter>
        <PlayView />
      </MemoryRouter>,
    );
    await joinThenSetRoster([{ playerId: "player-1", displayName: "Aunt Carol", teamId: "team-1", promptCount: 3 }]);

    lastOnMessage?.({
      type: "room-state",
      roomId: "room-1",
      state: {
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
        teamNextIndex: { "team-1": 0 },
      },
    });

    // Settle the in-progress render (and the hook's own currentRound-change
    // reset effect) before sending anything else — otherwise that reset
    // effect can fire after the next message's update, wiping it out.
    await waitFor(() => expect(screen.getByTestId("team-order-list")).toBeInTheDocument());

    // Nothing's been accepted yet — the feed doesn't render at all.
    expect(screen.queryByTestId("round-prompts-feed")).not.toBeInTheDocument();

    lastOnMessage?.({ type: "prompt-resolved", roomId: "room-1", turnId: "turn-1", promptId: "p1", outcome: "correct", text: "Elephant" });

    await waitFor(() => expect(screen.getByTestId("round-prompt-p1")).toHaveTextContent("Elephant"));
    expect(screen.queryByTestId("react-p1-😂")).not.toHaveTextContent(/\d/); // no count shown yet

    await userEvent.click(screen.getByTestId("react-p1-😂"));
    expect(send).toHaveBeenCalledWith(expect.anything(), {
      type: "react-to-prompt",
      roomId: "room-1",
      promptId: "p1",
      playerId: "player-1",
      reaction: "😂",
    });
    expect(screen.getByTestId("react-p1-😂")).toHaveAttribute("aria-pressed", "true"); // toggled on locally, before the server even replies

    lastOnMessage?.({
      type: "prompt-reaction-updated",
      roomId: "room-1",
      promptId: "p1",
      counts: { "😂": 1, "👍": 0, "👎": 0, "😍": 0, "😴": 0 },
    });
    await waitFor(() => expect(screen.getByTestId("react-p1-😂")).toHaveTextContent("1"));

    // Tapping the same reaction again toggles it back off, locally and
    // on the next message sent.
    await userEvent.click(screen.getByTestId("react-p1-😂"));
    expect(screen.getByTestId("react-p1-😂")).toHaveAttribute("aria-pressed", "false");
    expect(send).toHaveBeenLastCalledWith(expect.anything(), {
      type: "react-to-prompt",
      roomId: "room-1",
      promptId: "p1",
      playerId: "player-1",
      reaction: "😂",
    });

    // A new round resets the feed, same as the host screen.
    lastOnMessage?.({
      type: "room-state",
      roomId: "room-1",
      state: {
        roomId: "room-1",
        joinCode: "ABCD",
        status: "in-progress",
        players: [{ playerId: "player-1", displayName: "Aunt Carol", teamId: "team-1", promptCount: 3 }],
        currentRound: 2,
        scores: { "team-1": 1, "team-2": 0 },
        activeTurn: {
          turnId: "turn-2",
          round: 2,
          teamId: "team-1",
          clueGiverPlayerId: "player-1",
          startedAt: null,
          endsAt: null,
          secondsAllotted: 45,
          skipsRemaining: 1,
          promptsRemainingInRound: 5,
        },
        teamNextIndex: { "team-1": 0 },
      },
    });
    await waitFor(() => expect(screen.queryByTestId("round-prompts-feed")).not.toBeInTheDocument());
  });

  it("shows final scores and declares a winner once the game is completed", () => {
    useFishbowlStore.setState({
      roomId: "room-1",
      joinCode: "ABCD",
      playerId: "player-1",
      status: "completed",
      players: [{ playerId: "player-1", displayName: "Aunt Carol", teamId: "team-1", promptCount: 3 }],
      currentRound: null,
      scores: { "team-1": 7, "team-2": 5 },
      activeTurn: null,
    });

    render(
      <MemoryRouter>
        <PlayView />
      </MemoryRouter>,
    );

    expect(screen.getByTestId("game-over")).toHaveTextContent("Team 1 wins!");
    expect(screen.getByTestId("final-scores")).toHaveTextContent("Team 1: 7");
    expect(screen.getByTestId("final-scores")).toHaveTextContent("Team 2: 5");
  });

  it("includes a manual switch-to-host link", () => {
    render(
      <MemoryRouter>
        <PlayView />
      </MemoryRouter>,
    );
    expect(screen.getByRole("link", { name: /switch to host view/i })).toHaveAttribute("href", "/host");
  });

  /**
   * Regression coverage for a real party-night bug: a mobile player's
   * connection went stale mid-game, and because PlayView used a plain
   * connectToRoom (no reconnect, no staleness detection — see ws/socket.ts)
   * for the player's whole session, their "Start" button press was
   * silently swallowed by a dead socket. Everyone else's screens, HostView
   * included, were already on connectToRoomResilient for exactly this
   * reason; PlayView just hadn't been.
   */
  describe("connection resilience (regression: a stale socket must not silently eat player actions)", () => {
    it("hands the session off to the self-healing connection once joined, not a plain socket with no reconnect", async () => {
      render(
        <MemoryRouter>
          <PlayView />
        </MemoryRouter>,
      );
      await userEvent.type(screen.getByTestId("join-code-input"), "ABCD");
      await userEvent.type(screen.getByTestId("display-name-input"), "Aunt Carol");
      await userEvent.click(screen.getByTestId("join-button"));

      expect(connectToRoom).toHaveBeenCalledTimes(1); // the one-time join handshake only
      lastOnMessage?.({ type: "joined", roomId: "room-1", playerId: "player-1" });

      expect(connectToRoomResilient).toHaveBeenCalledTimes(1);
      expect(connectToRoomResilient).toHaveBeenCalledWith("room-1", expect.any(Function), expect.any(Function));
    });

    it("hands a restored session off to the self-healing connection too", async () => {
      savePlayerSession({ roomId: "room-1", joinCode: "ABCD", playerId: "player-1", displayName: "Aunt Carol" });

      render(
        <MemoryRouter>
          <PlayView />
        </MemoryRouter>,
      );
      lastOnMessage?.({
        type: "room-state",
        roomId: "room-1",
        state: {
          roomId: "room-1",
          joinCode: "ABCD",
          status: "lobby",
          players: [{ playerId: "player-1", displayName: "Aunt Carol", teamId: null, promptCount: 0 }],
          currentRound: null,
          scores: { "team-1": 0, "team-2": 0 },
          activeTurn: null,
        },
      });

      await waitFor(() => expect(connectToRoomResilient).toHaveBeenCalledTimes(1));
      expect(connectToRoomResilient).toHaveBeenCalledWith("room-1", expect.any(Function), expect.any(Function));
    });

    /**
     * Regression coverage for a real CI flake this suite caught: the lobby
     * renders team-pick buttons the instant playerId is set, which happens
     * in the very same tick as handing off from the bootstrap socket to a
     * brand-new resilient one — but that new connection's own handshake
     * hasn't necessarily finished yet. ResilientConnection.send is a
     * silent no-op (by design, see ws/socket.ts) until its socket is
     * actually OPEN, so a tap landing in that gap used to just vanish:
     * no error, no retry, nothing. Every other test above gets away with
     * this because the mocked connectToRoomResilient reports "connected"
     * eagerly; this one models the real gap by holding that back.
     */
    it("disables the team-pick buttons until the resilient connection is actually open, instead of silently dropping a tap that lands in the handoff gap", async () => {
      let capturedOnStatusChange: ((status: "connected" | "disconnected") => void) | null = null;
      vi.mocked(connectToRoomResilient).mockImplementationOnce((_roomId, onMessage, onStatusChange) => {
        lastOnMessage = onMessage as (message: unknown) => void;
        capturedOnStatusChange = onStatusChange ?? null;
        // Deliberately not calling onStatusChange("connected") here, unlike
        // the default mock above — this is the gap under test.
        return { send: (message: unknown) => sendMock("resilient-connection", message), close: vi.fn() };
      });

      render(
        <MemoryRouter>
          <PlayView />
        </MemoryRouter>,
      );
      await userEvent.type(screen.getByTestId("join-code-input"), "ABCD");
      await userEvent.type(screen.getByTestId("display-name-input"), "Aunt Carol");
      await userEvent.click(screen.getByTestId("join-button"));

      lastOnMessage?.({ type: "joined", roomId: "room-1", playerId: "player-1" });

      await waitFor(() => expect(screen.getByTestId("join-team-1")).toBeInTheDocument());
      expect(screen.getByTestId("join-team-1")).toBeDisabled();
      expect(screen.getByTestId("join-team-2")).toBeDisabled();

      // Playwright (and userEvent) refuse to click a disabled button, so
      // this proves there's no other path to sending while still disabled.
      expect(send).not.toHaveBeenCalledWith("resilient-connection", expect.anything());

      // The resilient connection's own handshake finishes...
      act(() => capturedOnStatusChange?.("connected"));
      expect(screen.getByTestId("join-team-1")).toBeEnabled();

      await userEvent.click(screen.getByTestId("join-team-1"));
      expect(send).toHaveBeenCalledWith("resilient-connection", {
        type: "join-team",
        roomId: "room-1",
        playerId: "player-1",
        teamId: "team-1",
      });
    });

    it("shows a reconnecting banner while the connection is down mid-game, and clears it once back", async () => {
      render(
        <MemoryRouter>
          <PlayView />
        </MemoryRouter>,
      );
      await joinThenSetRoster([
        { playerId: "player-1", displayName: "Aunt Carol", teamId: "team-1", promptCount: 3 },
        { playerId: "player-2", displayName: "Uncle Bob", teamId: "team-2", promptCount: 3 },
      ]);
      lastOnMessage?.({
        type: "room-state",
        roomId: "room-1",
        state: {
          roomId: "room-1",
          joinCode: "ABCD",
          status: "in-progress",
          players: [
            { playerId: "player-1", displayName: "Aunt Carol", teamId: "team-1", promptCount: 3 },
            { playerId: "player-2", displayName: "Uncle Bob", teamId: "team-2", promptCount: 3 },
          ],
          currentRound: "taboo",
          scores: { "team-1": 0, "team-2": 0 },
          activeTurn: null,
        },
      });
      await waitFor(() => expect(screen.getByTestId("waiting-for-turn")).toBeInTheDocument());

      expect(screen.queryByTestId("connection-status-banner")).not.toBeInTheDocument();

      act(() => lastOnStatusChange?.("disconnected"));
      expect(screen.getByTestId("connection-status-banner")).toBeInTheDocument();

      act(() => lastOnStatusChange?.("connected"));
      expect(screen.queryByTestId("connection-status-banner")).not.toBeInTheDocument();
    });

    it("still gets the designated clue-giver's start-turn through after the connection reports disconnected and recovers", async () => {
      render(
        <MemoryRouter>
          <PlayView />
        </MemoryRouter>,
      );
      await joinThenSetRoster([
        { playerId: "player-1", displayName: "Aunt Carol", teamId: "team-1", promptCount: 3 },
        { playerId: "player-2", displayName: "Uncle Bob", teamId: "team-2", promptCount: 3 },
      ]);
      lastOnMessage?.({
        type: "room-state",
        roomId: "room-1",
        state: {
          roomId: "room-1",
          joinCode: "ABCD",
          status: "in-progress",
          players: [
            { playerId: "player-1", displayName: "Aunt Carol", teamId: "team-1", promptCount: 3 },
            { playerId: "player-2", displayName: "Uncle Bob", teamId: "team-2", promptCount: 3 },
          ],
          currentRound: "taboo",
          scores: { "team-1": 0, "team-2": 0 },
          activeTurn: { turnId: "turn-1", teamId: "team-1", clueGiverPlayerId: "player-1", secondsAllotted: 60, startedAt: null, skipsRemaining: 3 },
        },
      });

      // The connection drops and comes back — same as a screen lock or a
      // wifi blip mid-game — entirely behind the scenes, same as it would
      // for real via connectToRoomResilient's own health check.
      act(() => lastOnStatusChange?.("disconnected"));
      act(() => lastOnStatusChange?.("connected"));

      await userEvent.click(screen.getByTestId("start-turn-button"));
      expect(send).toHaveBeenCalledWith("resilient-connection", { type: "start-turn", roomId: "room-1", playerId: "player-1" });
    });
  });

  /**
   * Regression coverage for the same party-night report, once it turned
   * out a refresh didn't fix it either: a refresh gets a brand new,
   * definitely-not-stale connection, so if the button still didn't work
   * afterward, the backend was genuinely rejecting the action (e.g.
   * "not-your-turn" — see backend/src/ws/gameSocket.ts's error replies)
   * rather than the message never arriving at all. The backend was
   * already sending that rejection back as a "error" message, and
   * PlayView was already capturing it into state — but nothing in the
   * lobby or in-progress views ever rendered it, only the join form did.
   * So a legitimate rejection looked identical to a dead button either
   * way: nothing visibly happens. This proves it's now actually shown.
   */
  describe("server-side action rejections (regression: 'not-your-turn' etc. must be visible, not silent)", () => {
    it("shows a rejected start-turn's error message instead of doing nothing, and clears it on the next attempt", async () => {
      render(
        <MemoryRouter>
          <PlayView />
        </MemoryRouter>,
      );
      await joinThenSetRoster([
        { playerId: "player-1", displayName: "Aunt Carol", teamId: "team-1", promptCount: 3 },
        { playerId: "player-2", displayName: "Uncle Bob", teamId: "team-2", promptCount: 3 },
      ]);
      lastOnMessage?.({
        type: "room-state",
        roomId: "room-1",
        state: {
          roomId: "room-1",
          joinCode: "ABCD",
          status: "in-progress",
          players: [
            { playerId: "player-1", displayName: "Aunt Carol", teamId: "team-1", promptCount: 3 },
            { playerId: "player-2", displayName: "Uncle Bob", teamId: "team-2", promptCount: 3 },
          ],
          currentRound: "taboo",
          scores: { "team-1": 0, "team-2": 0 },
          activeTurn: { turnId: "turn-1", teamId: "team-1", clueGiverPlayerId: "player-1", secondsAllotted: 60, startedAt: null, skipsRemaining: 3 },
        },
      });

      await waitFor(() => expect(screen.getByTestId("start-turn-button")).toBeInTheDocument());
      expect(screen.queryByTestId("action-error")).not.toBeInTheDocument();

      await userEvent.click(screen.getByTestId("start-turn-button"));
      // The server's actual reply to a rejected start-turn — same shape
      // startTurnErrorMessage() in gameSocket.ts sends for "not-your-turn".
      act(() => lastOnMessage?.({ type: "error", message: "It's not your turn to start." }));

      expect(screen.getByTestId("action-error")).toHaveTextContent("It's not your turn to start.");

      // Pressing again (e.g. once it legitimately is their turn) clears
      // the stale message rather than leaving it stuck on screen forever.
      await userEvent.click(screen.getByTestId("start-turn-button"));
      expect(screen.queryByTestId("action-error")).not.toBeInTheDocument();
    });

    it("shows a rejected start-game's error message in the lobby too", async () => {
      render(
        <MemoryRouter>
          <PlayView />
        </MemoryRouter>,
      );
      await joinThenSetRoster([{ playerId: "player-1", displayName: "Aunt Carol", teamId: "team-1", promptCount: 3 }]);

      expect(screen.queryByTestId("action-error")).not.toBeInTheDocument();

      await userEvent.click(screen.getByTestId("start-game-button"));
      act(() => lastOnMessage?.({ type: "error", message: "Not enough players yet." }));

      expect(screen.getByTestId("action-error")).toHaveTextContent("Not enough players yet.");
    });
  });
});
