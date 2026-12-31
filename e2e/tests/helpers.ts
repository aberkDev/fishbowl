import type { Browser, Page } from "@playwright/test";

export type Team = "team-1" | "team-2";

/** Creates a fresh room as the host and returns its join code. */
export async function createRoom(page: Page): Promise<string> {
  await page.goto("/host");
  await page.getByTestId("start-button").click();
  const code = await page.getByTestId("join-code").textContent();
  if (!code) throw new Error("no join code rendered after starting a room");
  return code.trim();
}

/** Opens a brand-new browser context (its own cookies/storage, like a separate phone) and joins the room as a named player. */
export async function joinAsPlayer(browser: Browser, joinCode: string, displayName: string): Promise<Page> {
  const page = await (await browser.newContext()).newPage();
  await page.goto("/play");
  await page.getByTestId("join-code-input").fill(joinCode);
  await page.getByTestId("display-name-input").fill(displayName);
  await page.getByTestId("join-button").click();
  await page.getByTestId("join-team-1").waitFor();
  return page;
}

export async function pickTeam(page: Page, team: Team): Promise<void> {
  await page.getByTestId(team === "team-1" ? "join-team-1" : "join-team-2").click();
}

export async function submitPrompt(page: Page, text: string): Promise<void> {
  await page.getByTestId("prompt-input").fill(text);
  await page.getByTestId("submit-prompt-button").click();
}

/** Only the first player to join may start the game, and the UI warns (a native confirm()) if not everyone's submitted all 3 prompts — these tests deliberately keep prompts minimal, so this always needs accepting. */
export async function startGame(page: Page): Promise<void> {
  page.once("dialog", (dialog) => dialog.accept());
  await page.getByTestId("start-game-button").click();
}

/** Starts the current (already-revealed) turn and immediately marks its prompt correct. With only one prompt submitted in these tests, every round's queue is exhausted by the first correct guess, so this always ends the round it's called in. */
export async function startAndWinTurn(page: Page): Promise<void> {
  await page.getByTestId("start-turn-button").click();
  await page.getByTestId("got-it-button").click();
}
