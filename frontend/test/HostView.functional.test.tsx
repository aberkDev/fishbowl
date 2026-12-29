import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { HostView } from "../src/routes/HostView";

// @react-oauth/google needs a real Google script loaded in a browser;
// stub it for the functional tier so we can assert our own render logic
// (heading, sign-in affordance present) without a real OAuth round-trip —
// that's covered separately in the full-integration/Playwright tier.
vi.mock("@react-oauth/google", () => ({
  GoogleOAuthProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  GoogleLogin: () => <button>Sign in with Google (stub)</button>,
}));

// The 3D backdrop needs a real WebGL context — stubbed here for the same
// reason as HomeView's old test; see src/three/** coverage exclude notes.
vi.mock("../src/three/FishbowlScene", () => ({
  FishbowlScene: () => <div data-testid="fishbowl-scene-stub" />,
}));

describe("HostView", () => {
  it("renders the host heading and a sign-in affordance", () => {
    render(
      <MemoryRouter>
        <HostView />
      </MemoryRouter>,
    );
    expect(screen.getByRole("heading", { name: /fishbowl — host/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /sign in with google/i })).toBeInTheDocument();
  });

  it("includes a manual switch-to-player link", () => {
    render(
      <MemoryRouter>
        <HostView />
      </MemoryRouter>,
    );
    expect(screen.getByRole("link", { name: /switch to player view/i })).toHaveAttribute(
      "href",
      "/play",
    );
  });
});
