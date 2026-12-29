# WebSocket message contract

Source of truth for shapes: [`wsMessages.ts`](./wsMessages.ts). This document explains *when* each
message fires. Both `frontend/` and `backend/` import the types directly; keep this file in sync
whenever a message type changes.

## Client -> Server

| Message | Fires when |
|---|---|
| `join-room` | A player's (or the host's) client connects and attaches to a room's broadcast group. |
| `start-turn` | The current clue-giver's device signals they're ready and the timer should start. |
| `mark-correct` | The clue-giver (or a team teammate with the control, TBD in implementation) marks the current prompt as guessed. |
| `mark-skip` | The current prompt is skipped without being guessed. |
| `buzz-end-turn` | The turn's timer runs out, or the clue-giver ends it manually. |

## Server -> Client

| Message | Fires when |
|---|---|
| `room-state` | Sent on connect/reconnect and after any state-changing event, so every client (host + every phone) can resync. This is the projection computed from the event log. |
| `turn-started` | Broadcast to all clients in the room when a turn begins. |
| `prompt-resolved` | Broadcast when a prompt is marked correct or skipped, so score/remaining-pool updates everywhere at once. |
| `turn-ended` | Broadcast when a turn ends (buzzer, or last prompt in the round resolved). |
| `round-ended` | Broadcast when all prompts have been exhausted for the active round. |
| `game-ended` | Broadcast after round 3 ends. |
| `error` | Any rejected action (e.g. a non-host sending a host-only action), sent only to the offending client. |

All of this is `NOT_IMPLEMENTED` until the corresponding backend handler is built — see
`backend/src/ws/gameSocket.ts`.
