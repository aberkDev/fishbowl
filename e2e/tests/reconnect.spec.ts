import { test, expect, type WebSocketRoute } from "@playwright/test";
import { createRoom, pickTeam } from "./helpers.js";

/**
 * Regression coverage for the real bug this whole connection-resilience
 * arc started from: a mobile player's connection going stale (or a real
 * network drop) must not silently eat their next action. Vitest already
 * proves the resilient-connection and UI logic in isolation with a mock
 * socket; this is the one place that drops a real WebSocket out from
 * under a real browser tab talking to the real deployed backend.
 *
 * A real network drop (e.g. context.setOffline) turned out not to be a
 * reliable way to trigger this: an already-open WebSocket can sit there
 * reporting readyState OPEN under Chromium's offline emulation without
 * ever firing a close/error event, which is exactly the "quietly gone
 * stale" case the health-check in socket.ts exists for, but doesn't
 * reproduce on demand. page.routeWebSocket instead lets the test force
 * an actual close event on the page's own WebSocket — the same signal a
 * real dropped connection (or a server restart) would deliver.
 */
test("a player's connection recovers after dropping, and their actions still reach the server afterward", async ({
  browser,
}) => {
  const host = await (await browser.newContext()).newPage();
  const joinCode = await createRoom(host);

  const carol = await (await browser.newContext()).newPage();
  let latestServerSocket: WebSocketRoute | undefined;
  await carol.routeWebSocket(/\/ws\/rooms\//, (ws) => {
    latestServerSocket = ws.connectToServer();
  });

  await carol.goto("/play");
  await carol.getByTestId("join-code-input").fill(joinCode);
  await carol.getByTestId("display-name-input").fill("Aunt Carol");
  await carol.getByTestId("join-button").click();
  await carol.getByTestId("join-team-1").waitFor();
  await pickTeam(carol, "team-1");

  await expect(carol.getByTestId("connection-status-banner")).not.toBeVisible();

  // Close the upstream side — by default that forwards into a real
  // `close` event on the page's own WebSocket, same as a server-side
  // drop would.
  await latestServerSocket?.close();
  await expect(carol.getByTestId("connection-status-banner")).toBeVisible({ timeout: 10_000 });

  // The resilient connection reconnects on its own (see RECONNECT_DELAY_MS
  // in socket.ts) — wait for the banner to clear rather than a fixed delay.
  await expect(carol.getByTestId("connection-status-banner")).toBeHidden({ timeout: 10_000 });

  // The real proof it's not just cosmetic: an action taken after
  // reconnecting has to actually round-trip to the server and back — the
  // prompt counter only moves once the room-state broadcast confirming it
  // arrives; there's no local optimistic update.
  await carol.getByTestId("prompt-input").fill("A rubber chicken");
  await carol.getByTestId("submit-prompt-button").click();
  await expect(carol.getByText("Your prompts: 1/3")).toBeVisible();

  await host.getByTestId("cancel-game-button").click();
});
