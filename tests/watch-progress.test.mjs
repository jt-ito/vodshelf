// Run with: npm test  (Node's built-in test runner; Node strips the TypeScript types on import)
import { test } from "node:test";
import assert from "node:assert/strict";
import { createDb } from "../lib/db/index.ts";
import { upsertWatchStatus } from "../lib/watch/upsert.ts";

const shared = createDb("memory:");
async function freshDb() {
  await shared.execute("DELETE FROM watch_status");
  return shared;
}

const base = { userId: "u1", vodId: "v1", streamerLogin: "streamer", totalSeconds: 100 };

test("explicit mark-watched is persisted and read back", async () => {
  const db = await freshDb();
  const saved = await upsertWatchStatus(db, { ...base, isWatched: 1, progressSeconds: 100, explicit: true });
  assert.deepEqual(saved, { isWatched: true, progressSeconds: 100 });
});

test("a late heartbeat does not un-watch a watched VOD or rewind its progress", async () => {
  const db = await freshDb();
  await upsertWatchStatus(db, { ...base, isWatched: 1, progressSeconds: 100, explicit: true });
  const saved = await upsertWatchStatus(db, { ...base, isWatched: 0, progressSeconds: 30, explicit: false });
  assert.deepEqual(saved, { isWatched: true, progressSeconds: 100 });
});

test("heartbeats advance progress on an unwatched VOD", async () => {
  const db = await freshDb();
  await upsertWatchStatus(db, { ...base, isWatched: 0, progressSeconds: 10, explicit: false });
  const saved = await upsertWatchStatus(db, { ...base, isWatched: 0, progressSeconds: 40, explicit: false });
  assert.deepEqual(saved, { isWatched: false, progressSeconds: 40 });
});

test("a heartbeat past 95% can mark the VOD watched", async () => {
  const db = await freshDb();
  const saved = await upsertWatchStatus(db, { ...base, isWatched: 1, progressSeconds: 96, explicit: false });
  assert.equal(saved.isWatched, true);
});

test("explicit un-watch overwrites a watched VOD (undo / mark unwatched)", async () => {
  const db = await freshDb();
  await upsertWatchStatus(db, { ...base, isWatched: 1, progressSeconds: 100, explicit: true });
  const saved = await upsertWatchStatus(db, { ...base, isWatched: 0, progressSeconds: 25, explicit: true });
  assert.deepEqual(saved, { isWatched: false, progressSeconds: 25 });
});

test("rows are scoped per user", async () => {
  const db = await freshDb();
  await upsertWatchStatus(db, { ...base, isWatched: 1, progressSeconds: 100, explicit: true });
  const other = await upsertWatchStatus(db, { ...base, userId: "u2", isWatched: 0, progressSeconds: 5, explicit: true });
  assert.deepEqual(other, { isWatched: false, progressSeconds: 5 });
});
