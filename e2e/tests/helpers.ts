import { test as base, expect, type BrowserContext, type Page } from "@playwright/test";

export type Team = "team-1" | "team-2";

/**
 * Every journey here needs several simultaneous "devices" (the host's TV
 * plus one phone per player), each its own browser context so sessions
 * don't share cookies/storage. `browser.newContext()` isn't tracked by
 * Playwright's own fixture teardown the way the default `page`/`context`
 * fixtures are — left alone, every context (and the real WebSocket
 * connection it holds open against the single deployed instance) leaks
 * for the rest of the worker process. `newActorPage` is a drop-in
 * replacement that's closed automatically once the test ends.
 */
export const test = base.extend<{ newActorPage: () => Promise<Page> }>({
  newActorPage: async ({ browser }, use) => {
    const contexts: BrowserContext[] = [];
    await use(async () => {
      const context = await browser.newContext();
      contexts.push(context);
      return context.newPage();
    });
    await Promise.all(contexts.map((context) => context.close()));
  },
});

export { expect };

/** Creates a fresh room as the host and returns its join code. */
export async function createRoom(page: Page): Promise<string> {
  await page.goto("/host");
  await page.getByTestId("start-button").click();
  const code = await page.getByTestId("join-code").textContent();
  if (!code) throw new Error("no join code rendered after starting a room");
  return code.trim();
}

/** Joins the room as a named player on an already-created page. */
export async function joinAsPlayer(page: Page, joinCode: string, displayName: string): Promise<void> {
  await page.goto("/play");
  await page.getByTestId("join-code-input").fill(joinCode);
  await page.getByTestId("display-name-input").fill(displayName);
  await page.getByTestId("join-button").click();
  await page.getByTestId("join-team-1").waitFor();
}

/** Clicking only sends the pick-team message — it doesn't wait for the server to actually process and broadcast it back, so a caller racing straight on (e.g. into startGame) could act before this player is really on the team server-side. Waiting for the button's own active state is proof the room-state round-trip landed, not just that the click fired. */
export async function pickTeam(page: Page, team: Team): Promise<void> {
  const button = page.getByTestId(team === "team-1" ? "join-team-1" : "join-team-2");
  await button.click();
  await expect(button).toHaveClass(/teamButtonActive/);
}

/** Waits for the server's own ack (the prompt counter bumping) rather than just firing the click — a caller moving straight on to starting the game needs this prompt to actually already be in the room's pool, not just in flight. */
export async function submitPrompt(page: Page, text: string): Promise<void> {
  await page.getByTestId("prompt-input").fill(text);
  await page.getByTestId("submit-prompt-button").click();
  await expect(page.getByText("Your prompts: 1/3")).toBeVisible();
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
