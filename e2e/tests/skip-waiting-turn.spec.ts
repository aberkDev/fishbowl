import { test, expect } from "@playwright/test";
import { createRoom, joinAsPlayer, pickTeam, startAndWinTurn, startGame, submitPrompt } from "./helpers.js";

test("host can skip a clue-giver who hasn't started, handing off to the next player on the SAME team", async ({
  browser,
}) => {
  const host = await (await browser.newContext()).newPage();
  const joinCode = await createRoom(host);

  // Two players on team-1 so the hand-off actually moves to someone else,
  // not just reopening the same (only) player's turn.
  const carol = await joinAsPlayer(browser, joinCode, "Aunt Carol");
  await pickTeam(carol, "team-1");
  await submitPrompt(carol, "A rubber chicken");

  const joe = await joinAsPlayer(browser, joinCode, "Grandpa Joe");
  await pickTeam(joe, "team-1");

  const bob = await joinAsPlayer(browser, joinCode, "Uncle Bob");
  await pickTeam(bob, "team-2");

  await startGame(carol);

  await expect(host.getByTestId("up-now-banner")).toContainText("Aunt Carol");
  await expect(host.getByTestId("up-now-banner")).not.toContainText("Grandpa Joe");

  await host.getByTestId("skip-waiting-turn-button").click();

  // Still team-1's turn (unlike a timeout, which hands off to the OTHER
  // team) — just the next player on it.
  await expect(host.getByTestId("up-now-banner")).toContainText("Grandpa Joe");
  await expect(host.getByTestId("up-now-banner")).toContainText("Team 1");

  // Prove the hand-off is functionally real, not just a display change:
  // the new clue-giver can actually start and win the turn.
  await expect(joe.getByTestId("start-turn-button")).toBeVisible();
  await expect(carol.getByTestId("start-turn-button")).not.toBeVisible();
  await startAndWinTurn(joe);
  await expect(host.getByTestId("scoreboard")).toContainText("Team 1: 1");

  await host.getByTestId("cancel-game-button").click();
});
