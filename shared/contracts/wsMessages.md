# WebSocket message contract

Source of truth for shapes: [`wsMessages.ts`](./wsMessages.ts). This document explains *when* each
message fires. Both `frontend/` and `backend/` import the types directly; keep this file in sync
whenever a message type changes.

## Client -> Server

| Message | Fires when |
|---|---|
| `join-room` | A player's phone connects and submits a display name to join the lobby (the host also joins its own room this way, as the first "player"). |
| `join-team` | A player taps "Team 1" or "Team 2" to self-organize (can be sent again later to switch teams). |
| `leave-room` | A player taps "Leave game" on their own phone — only that player drops out of the roster; the room itself keeps going for everyone else (contrast `room-cancelled`, which is the host ending it for everyone). |
| `start-game` | The first player to join (`players[0]` in the roster, sorted by `joinedAt`) taps "Start game", closing the lobby and opening round 1. Rejected with an `error` if sent by anyone else, if the room isn't in `"lobby"`, or if either team still has zero players (`"both teams need at least one player before starting"`). The frontend also warns that first player client-side (a plain confirm dialog) if anyone's `promptCount` is still under `PROMPTS_PER_PLAYER`, but that's a nicety only — the server never blocks on it. |
| `start-turn` | The designated clue-giver (`RoomStateProjection.activeTurn.clueGiverPlayerId`) taps "Start" to begin their 45-second (or carried-over) turn. Rejected if sent by anyone else, if there's no active turn, or if that turn already started. |
| `mark-correct` | The clue-giver taps "Got it!" — the current prompt is permanently retired for the rest of this round, their team's score increments, and (unless that was the round's last prompt) a new prompt is dealt. The dealt prompt is claimed atomically (`gameEngine.ts`'s `resolvePrompt`), so a double-tap landing before the first tap's own response arrives can't resolve the same prompt twice — the loser is rejected with `error: "no current prompt to resolve"` instead of double-scoring or duplicating it in the accepted list. |
| `mark-skip` | The clue-giver taps "Skip" — allowed at most once per turn (`SKIPS_PER_TURN`); the current prompt goes to the back of this round's queue (never lost) and a new prompt is dealt. A second skip in the same turn, or one racing right behind the first, is rejected the same atomic way `mark-correct` is. |
| `give-props` | Any player taps "Give Props" on any other (or their own) expanded roster row, any time — not tied to a turn or a round. Rejected with an `error` if the target `playerId` isn't actually in the room. |
| `react-to-prompt` | Any player taps one of the 5 `PROMPT_REACTIONS` emoji on a prompt that's been accepted this round (shown at the bottom of their phone and, with live counts, on the TV). Toggled per player, capped at one of each per prompt — tapping the same reaction again removes it (see `roomService.ts`'s `recordPromptReaction` and its `promptReactions` collection). Rejected with an `error` if the room doesn't exist. |
| `status-check` | Sent on a timer by `connectToRoomResilient` (frontend/src/ws/socket.ts), not by any UI action — a lightweight ping so the sender can notice it's quietly fallen out of sync (see `status-check-result`). Rejected with an `error` if the room doesn't exist. |

## Server -> Client

| Message | Fires when |
|---|---|
| `joined` | Sent once, only to the socket that just sent `join-room`, carrying the `playerId` the server assigned it. |
| `room-state` | Sent to every client in the room right after any roster or game-state change — `join-room`, `join-team`, `leave-room`, `start-game`, `start-turn`, `mark-correct`/`mark-skip`, a turn timing out, or a prompt submission over REST — carrying the full `RoomStateProjection` (roster, `status`, `currentRound`, `scores`, `activeTurn`, `latestEventNumber`, and `acceptedPromptsThisRound`). **Never carries any prompt text** — see `your-prompt` below — so it's always safe for the TV too. |
| `turn-started` | Broadcast to everyone the moment a turn actually starts (right after a successful `start-turn`), with the authoritative `endsAt` every client renders its own countdown against. |
| `your-prompt` | Sent **only** to the clue-giver's own socket — the one place the actual prompt text goes out. Fires once right after `start-turn` succeeds, and again after every `mark-correct`/`mark-skip` that deals a new prompt. |
| `prompt-resolved` | Broadcast to everyone when a prompt is marked correct or skipped. `text` is included only for `"correct"` (the room already knows the answer, since the clue-giver's team just said it out loud) — omitted for `"skipped"` so it isn't spoiled before it resurfaces later in the same round. |
| `turn-ended` | Broadcast when a turn ends, either by `reason: "timeout"` (the 45s/carried-over clock ran out — possession passes to the other team's next player; whatever prompt was still dealt-but-unresolved at that moment is requeued at the back of the round, same as a skip, not lost — see `gameEngine.ts`'s `handleTimeout`) or `reason: "round-complete"` (the round's last prompt was just guessed correctly, mid-turn). |
| `round-ended` | Broadcast right after `turn-ended{reason:"round-complete"}`, once a round's prompt queue is fully exhausted. |
| `game-ended` | Broadcast after round 3's `round-ended`, once `status` flips to `"completed"`. |
| `room-cancelled` | Broadcast to every client in the room the moment the host cancels it, then every connected socket is dropped from the room's registry — see below. |
| `props-given` | Broadcast to everyone (including the TV) right after a `give-props` succeeds. `playerId` is who *received* the props — there's no record of who sent it, by design. Purely a live crowd-reaction cue for now: the host screen floods that player's roster tile with a brief applaud animation. Doesn't touch `scores` or any per-player total yet — that's future work. |
| `prompt-reaction-updated` | Broadcast to everyone right after a `react-to-prompt` succeeds, carrying that prompt's full updated tally (`counts`, one number per `PROMPT_REACTIONS` emoji) — persisted on the prompt's own document (`roomService.ts`'s `recordPromptReaction`), not just in memory. Both phones and the TV build their own "accepted this round" prompt list by merging live `prompt-resolved{outcome:"correct"}` and `prompt-reaction-updated` broadcasts (reset the moment `currentRound` changes) into state seeded from `RoomStateProjection.acceptedPromptsThisRound` — so a reconnecting or refreshed client (phone or TV) gets the same list back instead of starting from nothing; see `useRoundPromptFeed` on the frontend and `getAcceptedPromptsForRound` on the backend. |
| `status-check-result` | Reply to `status-check`, sent **only** to the socket that asked (never broadcast), carrying the room's current `latestEventNumber`. `connectToRoomResilient` compares it against the number from the last `room-state` it actually applied; if the server's is higher, this socket missed something despite still looking "open" (e.g. a one-way-broken connection) — it force-closes and reconnects, which re-syncs exactly like a normal drop-and-recover does. |
| `error` | Any rejected action (e.g. a non-clue-giver sending `start-turn`, or an unrecognized message type), sent only to the offending client. Also sent immediately on connect (before any message is sent) if the room doesn't exist or was cancelled, so a reconnecting client can tell that apart from "still a real room" without guessing from a timeout. |

Every message above is real and implemented — see `backend/src/ws/gameSocket.ts` (message
routing + the server-authoritative turn timer) and `backend/src/rooms/gameEngine.ts` (round/turn
state machine). An unrecognized `type` still gets a literal `NOT_IMPLEMENTED: <type>` `error`.

### Round-by-round mechanics, briefly

Three rounds, fixed order: round 1 is taboo, round 2 is charades, round 3 is one-word
(`ROUND_TYPES`). Each round reshuffles **every** prompt ever submitted in the room — nothing
carries a round's "already guessed" state into the next one. Within a round, a skip requeues the
prompt at the back (so it comes back around, never lost); a correct guess retires it for the rest
of that round only.

A round can only end by its queue running out on a correct guess — never by timeout, which only
ever ends a *turn* (handing off to the other team's next player for a fresh `TURN_SECONDS`-worth
of time). Because of that, every round transition (round 1 -> 2, round 2 -> 3) is always the exact
same clue-giver, same team, continuing with whatever time they had left on the clock when the
previous round's last prompt landed — they still have to tap "Start" again for the new round, but
`activeTurn` is pre-assigned to them with that carried-over `secondsAllotted`.

Scores accumulate across all three rounds in a single `scores` map (`{"team-1": n, "team-2": n}`)
on the room, never reset mid-game.

Prompt submission (`POST /rooms/:roomId/prompts`, up to `PROMPTS_PER_PLAYER` (3) per player, 409
past the limit) is a REST endpoint, not a socket message — see `backend/src/routes/prompts.ts` —
but a successful submission calls the same `broadcastRoomState` used by `join-room`/`join-team`,
so every connected client's roster (and each player's `promptCount`) updates live without polling.

Cancelling a room (`POST /rooms/:roomId/cancel`, host-only) is likewise a REST endpoint, not a
socket message — see `backend/src/routes/rooms.ts` — but triggers `broadcastRoomCancelled`, which
sends `room-cancelled` to every client currently in the room and then empties that room's socket
registry. The room itself is marked `cancelled` in Mongo rather than deleted (the event log keeps
a real end to the story), so it stops resolving by join code and a later `getRoomState`/connect
for that `roomId` behaves exactly like a room that never existed.
