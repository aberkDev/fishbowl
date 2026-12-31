import { describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { GameSummaryDashboard } from "../src/components/GameSummaryDashboard";
import type { GameSummaryProjection } from "../../shared/contracts/wsMessages";

const { fetchGameSummaryMock } = vi.hoisted(() => ({ fetchGameSummaryMock: vi.fn() }));

vi.mock("../src/api/client", () => ({
  fetchGameSummary: fetchGameSummaryMock,
}));

function summary(overrides: Partial<GameSummaryProjection> = {}): GameSummaryProjection {
  return {
    roomId: "room-1",
    scores: { "team-1": 2, "team-2": 1 },
    winningTeamId: "team-1",
    mvp: { playerId: "p1", displayName: "Aunt Carol", teamId: "team-1", points: 200, acceptedPrompts: 2, propsReceived: 0 },
    standings: [
      { playerId: "p1", displayName: "Aunt Carol", teamId: "team-1", points: 200, acceptedPrompts: 2, propsReceived: 0 },
      { playerId: "p2", displayName: "Uncle Bob", teamId: "team-2", points: 300, acceptedPrompts: 1, propsReceived: 10 },
    ],
    funniestPrompt: {
      promptId: "prompt-1",
      text: "A rubber chicken",
      authorPlayerId: "p1",
      authorDisplayName: "Aunt Carol",
      reactionCounts: { "😂": 3, "👍": 0, "👎": 0, "😍": 0, "😴": 0 },
    },
    mostDislikedPrompt: {
      promptId: "prompt-2",
      text: "A disco ball",
      authorPlayerId: "p2",
      authorDisplayName: "Uncle Bob",
      reactionCounts: { "😂": 0, "👍": 0, "👎": 2, "😍": 0, "😴": 0 },
    },
    fastestStart: { playerId: "p2", displayName: "Uncle Bob", teamId: "team-2", seconds: 1.2 },
    ...overrides,
  };
}

describe("GameSummaryDashboard", () => {
  it("shows a loading hint, then nothing, when the room has no summary to show", async () => {
    fetchGameSummaryMock.mockResolvedValueOnce(null);
    render(<GameSummaryDashboard roomId="room-1" />);

    expect(screen.getByTestId("summary-loading")).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByTestId("summary-loading")).not.toBeInTheDocument());
    expect(screen.queryByTestId("game-summary-dashboard")).not.toBeInTheDocument();
  });

  it("renders the MVP, both teams' rankings, prompt highlights with authors, and the fastest-start callout", async () => {
    fetchGameSummaryMock.mockResolvedValueOnce(summary());
    render(<GameSummaryDashboard roomId="room-1" />);

    await waitFor(() => expect(screen.getByTestId("game-summary-dashboard")).toBeInTheDocument());

    const mvpCard = screen.getByTestId("mvp-card");
    expect(mvpCard).toHaveTextContent("Aunt Carol");
    expect(mvpCard).toHaveTextContent("Team 1");
    expect(mvpCard).toHaveTextContent("200");

    const standings = screen.getByTestId("standings-list");
    expect(standings).toHaveTextContent("Aunt Carol");
    expect(standings).toHaveTextContent("Uncle Bob");
    expect(standings).toHaveTextContent("300"); // Bob still shows his own (higher) point total, even though he isn't MVP

    expect(screen.getByTestId("funniest-prompt-card")).toHaveTextContent("A rubber chicken");
    expect(screen.getByTestId("funniest-prompt-card")).toHaveTextContent("Aunt Carol");
    expect(screen.getByTestId("most-disliked-prompt-card")).toHaveTextContent("A disco ball");
    expect(screen.getByTestId("most-disliked-prompt-card")).toHaveTextContent("Uncle Bob");

    expect(screen.getByTestId("fastest-start-card")).toHaveTextContent("Uncle Bob");
    expect(screen.getByTestId("fastest-start-card")).toHaveTextContent("1.2s");
  });

  it("omits the highlights section entirely when no prompt ever got a reaction", async () => {
    fetchGameSummaryMock.mockResolvedValueOnce(summary({ funniestPrompt: null, mostDislikedPrompt: null }));
    render(<GameSummaryDashboard roomId="room-1" />);

    await waitFor(() => expect(screen.getByTestId("game-summary-dashboard")).toBeInTheDocument());
    expect(screen.queryByTestId("funniest-prompt-card")).not.toBeInTheDocument();
    expect(screen.queryByTestId("most-disliked-prompt-card")).not.toBeInTheDocument();
  });

  it("omits the fastest-start callout when no turn ever actually started", async () => {
    fetchGameSummaryMock.mockResolvedValueOnce(summary({ fastestStart: null }));
    render(<GameSummaryDashboard roomId="room-1" />);

    await waitFor(() => expect(screen.getByTestId("game-summary-dashboard")).toBeInTheDocument());
    expect(screen.queryByTestId("fastest-start-card")).not.toBeInTheDocument();
  });

  it("falls back to the top scorer overall for MVP when the game tied, even though they're on the \"losing\" side of no winner", async () => {
    fetchGameSummaryMock.mockResolvedValueOnce(
      summary({
        winningTeamId: null,
        mvp: { playerId: "p2", displayName: "Uncle Bob", teamId: "team-2", points: 300, acceptedPrompts: 1, propsReceived: 10 },
      }),
    );
    render(<GameSummaryDashboard roomId="room-1" />);

    await waitFor(() => expect(screen.getByTestId("game-summary-dashboard")).toBeInTheDocument());
    expect(screen.getByTestId("mvp-card")).toHaveTextContent("Uncle Bob");
    expect(screen.getByTestId("mvp-card")).toHaveTextContent("Team 2");
  });
});
