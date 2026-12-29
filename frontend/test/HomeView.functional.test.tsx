import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { HomeView } from "../src/routes/HomeView";

// The 3D scene needs a real WebGL context, which jsdom doesn't provide.
// Stub it here (visual/behavioral correctness is verified by eye and by
// the full-integration tier) so this test can assert HomeView's own
// render logic: heading and navigation to /host and /play.
vi.mock("../src/three/FishbowlScene", () => ({
  FishbowlScene: () => <div data-testid="fishbowl-scene-stub" />,
}));

describe("HomeView", () => {
  it("renders the heading and links to both entry points", () => {
    render(
      <MemoryRouter>
        <HomeView />
      </MemoryRouter>,
    );
    expect(screen.getByRole("heading", { name: /fishbowl/i })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /host on tv/i })).toHaveAttribute("href", "/host");
    expect(screen.getByRole("link", { name: /join on phone/i })).toHaveAttribute("href", "/play");
  });
});
