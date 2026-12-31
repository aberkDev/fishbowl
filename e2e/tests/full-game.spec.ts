import { test, expect } from "@playwright/test";
import { createRoom, joinAsPlayer, pickTeam, startAndWinTurn, startGame, submitPrompt } from "./helpers.js";

test("plays a full game from room creation through all 3 rounds to a final winner", async ({ browser }) => {
  const host = await (await browser.newContext()).newPage();
  const joinCode = await createRoom(host);

  const carol = await joinAsPlayer(browser, joinCode, "Aunt Carol");
  await pickTeam(carol, "team-1");
  // Every round reshuffles and reuses the same submitted-prompt pool
  // (see gameEngine.ts's beginRound), so a single prompt is enough for
  // each round to end on the very first correct guess — which, since a
  // round always ends mid-turn, also means the same clue-giver (whoever
  // was up when the prompts ran out) carries through all 3 rounds here.
  await submitPrompt(carol, "A rubber chicken");

  const bob = await joinAsPlayer(browser, joinCode, "Uncle Bob");
  await pickTeam(bob, "team-2");

  await startGame(carol);

  await expect(host.getByTestId("up-now-banner")).toContainText("Aunt Carol");

  for (const round of [1, 2, 3]) {
    await expect(host.getByTestId("round-corner")).toContainText(`Round ${round}`);
    await expect(carol.getByTestId("start-turn-button")).toBeVisible();
    await startAndWinTurn(carol);
  }

  await expect(host.getByTestId("game-status")).toContainText("Game over");
  await expect(host.getByTestId("scoreboard")).toContainText("Team 1: 3");
  await expect(carol.getByTestId("game-over")).toBeVisible();
  await expect(carol.getByTestId("final-scores")).toContainText("3");
  // Uncle Bob never clue-gave a single turn in this minimal setup, but
  // he was there the whole time — his screen should agree on the result.
  await expect(bob.getByTestId("final-scores")).toContainText("3");
});
