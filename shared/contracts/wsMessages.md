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
| `start-game` | The first player to join (`players[0]` in the roster, sorted by `joinedAt`) taps "Start game", closing the lobby. Allowed at any point — the frontend warns that player first (a plain confirm dialog) if anyone's `promptCount` is still under `PROMPTS_PER_PLAYER`, but that's a client-side nicety only; the server never blocks on it. Rejected with an `error` if sent by anyone else. |
| `start-turn` | The current clue-giver's device signals they're ready and the timer should start. **NOT_IMPLEMENTED.** |
| `mark-correct` | The clue-giver (or a team teammate with the control, TBD in implementation) marks the current prompt as guessed. **NOT_IMPLEMENTED.** |
| `mark-skip` | The current prompt is skipped without being guessed. **NOT_IMPLEMENTED.** |
| `buzz-end-turn` | The turn's timer runs out, or the clue-giver ends it manually. **NOT_IMPLEMENTED.** |

## Server -> Client

| Message | Fires when |
|---|---|
| `joined` | Sent once, only to the socket that just sent `join-room`, carrying the `playerId` the server assigned it. |
| `room-state` | Sent to every client in the room right after any roster change: `join-room`, `join-team`, `leave-room`, or `start-game` over this socket, or a prompt submission over REST (which still triggers the same broadcast) — so every client (host + every phone) can resync the live player list and the room's `status` ("lobby" or "in-progress"). |
| `turn-started` | Broadcast to all clients in the room when a turn begins. **NOT_IMPLEMENTED.** |
| `prompt-resolved` | Broadcast when a prompt is marked correct or skipped, so score/remaining-pool updates everywhere at once. **NOT_IMPLEMENTED.** |
| `turn-ended` | Broadcast when a turn ends (buzzer, or last prompt in the round resolved). **NOT_IMPLEMENTED.** |
| `round-ended` | Broadcast when all prompts have been exhausted for the active round. **NOT_IMPLEMENTED.** |
| `game-ended` | Broadcast after round 3 ends. **NOT_IMPLEMENTED.** |
| `room-cancelled` | Broadcast to every client in the room the moment the host cancels it, then every connected socket is dropped from the room's registry — see below. |
| `error` | Any rejected action (e.g. a non-host sending a host-only action, or joining a room that doesn't exist), sent only to the offending client. Also sent immediately on connect (before any message is sent) if the room doesn't exist or was cancelled, so a reconnecting client can tell that apart from "still a real room" without guessing from a timeout. |

`join-room`/`join-team`/`leave-room`/`start-game`/`joined`/`room-state` are real and implemented.
`start-game` only closes the lobby (flips `status` to `"in-progress"`) — the actual round-by-round
gameplay (taboo/charades/one-word) isn't built yet, so there's nothing past that point other than
the lobby being closed; teams are still just self-picked labels, not yet wired to actual gameplay.
Everything marked NOT_IMPLEMENTED above fires that literal string as an `error` message — see
`backend/src/ws/gameSocket.ts`.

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
