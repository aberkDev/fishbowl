// Indexes for every query this app actually makes — see
// backend/src/rooms/roomService.ts and gameEngine.ts for the real
// queries each one backs. `roomId` is the room's own generated id (see
// rooms/ids.js), not Mongo's `_id`; nearly everything is looked up by
// it, which is why it leads almost every index below.
export default {
  async up(db) {
    await db.collection("rooms").createIndexes([
      // The room's own identity — read or written on practically every
      // action (findOne/updateOne by roomId throughout roomService.ts
      // and gameEngine.ts).
      { key: { roomId: 1 }, name: "roomId_unique", unique: true },
      // findRoomByJoinCode (GET /rooms/by-code/:code — hit by every
      // phone joining a game). Not unique: createRoom doesn't retry on
      // a collision, so a fresh room's code could in principle repeat
      // an old *cancelled* room's code — a real, if rare, gap in the
      // app logic, not something an index should paper over by
      // rejecting a legitimate insert.
      { key: { joinCode: 1 }, name: "joinCode" },
    ]);

    await db.collection("players").createIndexes([
      // A player's own identity within their room: point lookups
      // (setPlayerTeam, removePlayer) and the join-room insert's
      // implicit uniqueness (a given playerId only ever belongs to one
      // room, generated fresh per join).
      { key: { roomId: 1, playerId: 1 }, name: "roomId_playerId_unique", unique: true },
      // The roster, always read in join order (getRoomState, the
      // first-player check, the end-of-game summary's standings).
      { key: { roomId: 1, joinedAt: 1 }, name: "roomId_joinedAt" },
      // Per-team roster reads and counts (team rotation's
      // pickPlayerForTeam, the lobby's "both teams have a player" gate).
      { key: { roomId: 1, teamId: 1 }, name: "roomId_teamId" },
    ]);

    await db.collection("prompts").createIndexes([
      // Point lookups by promptId (resolvePrompt, reactions, the
      // accepted-prompts-this-round feed).
      { key: { roomId: 1, promptId: 1 }, name: "roomId_promptId_unique", unique: true },
      // Per-player submission count/cap (submitPrompt) and author
      // lookups (the end-of-game summary's funniest/most-disliked
      // highlights).
      { key: { roomId: 1, playerId: 1 }, name: "roomId_playerId" },
    ]);

    await db.collection("rounds").createIndexes([
      // Exactly one document per (room, round ordinal) ever exists —
      // created once by beginRound, later updated (never recreated)
      // when endRound closes it out — so this is a real uniqueness
      // constraint, not just a lookup aid. Covers every
      // findOne/updateOne({roomId, round, endedAt: null}) in
      // gameEngine.ts, far and away the hottest collection during play
      // (every start-turn/mark-correct/mark-skip/timeout touches it).
      { key: { roomId: 1, round: 1 }, name: "roomId_round_unique", unique: true },
    ]);

    await db.collection("turns").createIndexes([
      // Turns are only ever looked up by their own id (via the room's
      // activeTurnId) — never listed by room — so this is the only
      // index this collection needs.
      { key: { turnId: 1 }, name: "turnId_unique", unique: true },
    ]);

    // A player reacting to a prompt with the same emoji twice toggles
    // it off rather than double-counting (see recordPromptReaction's
    // find-then-insert/delete) — enforced in application code already,
    // but a unique index backs that same invariant at the DB level too,
    // as a real guarantee rather than a hopeful one. Clear out any
    // documents that predate this guarantee first, or the index
    // couldn't be created at all.
    await dedupePromptReactions(db);
    await db.collection("promptReactions").createIndexes([
      { key: { roomId: 1, promptId: 1, playerId: 1, reaction: 1 }, name: "roomId_promptId_playerId_reaction_unique", unique: true },
    ]);

    await db.collection("events").createIndexes([
      // getLatestEventNumber's per-room count.
      { key: { roomId: 1 }, name: "roomId" },
      // getAcceptedPromptsForRound — read on *every* getRoomState call,
      // i.e. every broadcast and every reconnect, which makes this the
      // single hottest query in the whole app. `at` trails the equality
      // keys so the existing .sort({at: 1}) is satisfied by the index
      // itself rather than an in-memory sort.
      { key: { roomId: 1, type: 1, "payload.round": 1, at: 1 }, name: "roomId_type_payloadRound_at" },
    ]);
  },

  async down(db) {
    const indexNamesByCollection = {
      rooms: ["roomId_unique", "joinCode"],
      players: ["roomId_playerId_unique", "roomId_joinedAt", "roomId_teamId"],
      prompts: ["roomId_promptId_unique", "roomId_playerId"],
      rounds: ["roomId_round_unique"],
      turns: ["turnId_unique"],
      promptReactions: ["roomId_promptId_playerId_reaction_unique"],
      events: ["roomId", "roomId_type_payloadRound_at"],
    };
    for (const [collectionName, indexNames] of Object.entries(indexNamesByCollection)) {
      for (const indexName of indexNames) {
        await db
          .collection(collectionName)
          .dropIndex(indexName)
          .catch(() => {}); // already gone — fine, down is best-effort
      }
    }
  },
};

/** Keeps the first doc of each duplicate (roomId, promptId, playerId, reaction) group and removes the rest, so the unique index below can actually be created even against a database that predates it. */
async function dedupePromptReactions(db) {
  const duplicateGroups = await db
    .collection("promptReactions")
    .aggregate([
      {
        $group: {
          _id: { roomId: "$roomId", promptId: "$promptId", playerId: "$playerId", reaction: "$reaction" },
          ids: { $push: "$_id" },
          count: { $sum: 1 },
        },
      },
      { $match: { count: { $gt: 1 } } },
    ])
    .toArray();

  for (const group of duplicateGroups) {
    const [, ...extraIds] = group.ids;
    if (extraIds.length > 0) {
      await db.collection("promptReactions").deleteMany({ _id: { $in: extraIds } });
    }
  }
}
