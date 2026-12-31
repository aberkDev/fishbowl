import { test, expect } from "@playwright/test";
import { createRoom, joinAsPlayer, pickTeam } from "./helpers.js";

test("host cancelling the game kicks a connected player back to the join screen", async ({ browser }) => {
  const host = await (await browser.newContext()).newPage();
  const joinCode = await createRoom(host);

  const carol = await joinAsPlayer(browser, joinCode, "Aunt Carol");
  await pickTeam(carol, "team-1");

  await host.getByTestId("cancel-game-button").click();

  await expect(carol.getByTestId("join-code-input")).toBeVisible();
  await expect(carol.getByTestId("join-error")).toContainText(/cancelled/i);

  // The host is left free to start a fresh room, not stuck on a dead one.
  await expect(host.getByTestId("start-button")).toBeVisible();
});
