import { createRoom, expect, joinAsPlayer, pickTeam, startAndWinTurn, startGame, submitPrompt, test } from "./helpers.js";

test("host can skip a clue-giver who hasn't started, handing off to the next player on the SAME team", async ({
  newActorPage,
}) => {
  const host = await newActorPage();
  const joinCode = await createRoom(host);

  // Two players on team-1 so the hand-off actually moves to someone else,
  // not just reopening the same (only) player's turn.
  const carol = await newActorPage();
  await joinAsPlayer(carol, joinCode, "Aunt Carol");
  await pickTeam(carol, "team-1");
  await submitPrompt(carol, "A rubber chicken");

  const joe = await newActorPage();
  await joinAsPlayer(joe, joinCode, "Grandpa Joe");
  await pickTeam(joe, "team-1");

  const bob = await newActorPage();
  await joinAsPlayer(bob, joinCode, "Uncle Bob");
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
  // "scoreboard" is only rendered once the whole game's over — mid-game,
  // the per-team side panel is where the running score actually lives.
  await expect(host.getByTestId("team-score-team-1")).toContainText("1");

  await host.getByTestId("cancel-game-button").click();
});
