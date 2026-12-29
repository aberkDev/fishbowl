import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { PlayView } from "../src/routes/PlayView";
import { useFishbowlStore } from "../src/state/store";
import { submitPrompt } from "../src/api/client";

vi.mock("../src/api/client", () => ({
  resolveJoinCode: vi.fn(async (code: string) =>
    code.toUpperCase() === "ABCD" ? { roomId: "room-1" } : null,
  ),
  submitPrompt: vi.fn(async () => ({ ok: true, promptId: "prompt-1" })),
}));

let lastOnMessage: ((message: unknown) => void) | null = null;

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
  send: vi.fn(),
}));

describe("PlayView", () => {
  afterEach(() => {
    useFishbowlStore.setState({ roomId: null, joinCode: null, playerId: null, players: [] });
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

  it("includes a manual switch-to-host link", () => {
    render(
      <MemoryRouter>
        <PlayView />
      </MemoryRouter>,
    );
    expect(screen.getByRole("link", { name: /switch to host view/i })).toHaveAttribute("href", "/host");
  });
});
