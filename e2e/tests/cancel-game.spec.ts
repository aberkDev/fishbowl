import { createRoom, expect, joinAsPlayer, pickTeam, test } from "./helpers.js";

test("host cancelling the game kicks a connected player back to the join screen", async ({ newActorPage }) => {
  const host = await newActorPage();
  const joinCode = await createRoom(host);

  const carol = await newActorPage();
  await joinAsPlayer(carol, joinCode, "Aunt Carol");
  await pickTeam(carol, "team-1");

  await host.getByTestId("cancel-game-button").click();

  await expect(carol.getByTestId("join-code-input")).toBeVisible();
  await expect(carol.getByTestId("join-error")).toContainText(/cancelled/i);

  // The host is left free to start a fresh room, not stuck on a dead one.
  await expect(host.getByTestId("start-button")).toBeVisible();
});
