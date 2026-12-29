import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import { PlayView } from "../src/routes/PlayView";

/**
 * Functional tier: through the real component tree (RTL), real backend
 * neighbor faked (MSW) — no real network call.
 */
const server = setupServer(
  http.get("http://localhost:3000/hello", () =>
    HttpResponse.json({ message: "Hello, fishbowl!" }),
  ),
);

beforeAll(() => server.listen());
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

describe("PlayView", () => {
  it("renders the greeting fetched from the backend", async () => {
    render(
      <MemoryRouter>
        <PlayView />
      </MemoryRouter>,
    );
    await waitFor(() =>
      expect(screen.getByTestId("hello-message")).toHaveTextContent("Hello, fishbowl!"),
    );
  });

  it("includes a manual switch-to-host link", () => {
    render(
      <MemoryRouter>
        <PlayView />
      </MemoryRouter>,
    );
    expect(screen.getByRole("link", { name: /switch to host view/i })).toHaveAttribute(
      "href",
      "/host",
    );
  });
});
