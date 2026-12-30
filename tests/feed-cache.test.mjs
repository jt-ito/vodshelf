import "./helpers/env.mjs";
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";

const store = new Map();
beforeEach(() => {
  store.clear();
  globalThis.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
  };
  globalThis.window = new EventTarget();
});

const { readFeedCache, writeFeedCache, FEED_CACHE_KEY } = await import("@/lib/watch/feed-cache");
const { saveWatchStatus, saveBulkWatch, saveStreamerBulkWatch } = await import("@/lib/watch/client");

const vod = (id, login, extra = {}) => ({ id, owner: { login }, lengthSeconds: 600, createdAt: "2026-01-02T00:00:00Z", watchStatus: { isWatched: false, progressSeconds: 0 }, ...extra });
const seed = () => writeFeedCache([vod("1", "a"), vod("2", "a", { createdAt: "2025-01-01T00:00:00Z" }), vod("3", "b")], ["Dota 2"]);
const fakeServer = (body) => { globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => body }); };
const watched = (id) => readFeedCache().videos.find((v) => v.id === id).watchStatus;

test("a confirmed watch save updates the saved feed so the next visit doesn't show the old state", async () => {
  seed();
  fakeServer({ isWatched: true });
  assert.equal(await saveWatchStatus({ vodId: "1", streamerLogin: "a", isWatched: true, progressSeconds: 600, totalSeconds: 600 }), null);
  assert.deepEqual([watched("1").isWatched, watched("2").isWatched], [true, false]);
});

test("patching keeps the original savedAt so it can't extend the cache's life", async () => {
  seed();
  const before = JSON.parse(store.get(FEED_CACHE_KEY)).savedAt;
  fakeServer({ isWatched: true });
  await saveWatchStatus({ vodId: "1", streamerLogin: "a", isWatched: true, progressSeconds: 600, totalSeconds: 600 });
  assert.equal(JSON.parse(store.get(FEED_CACHE_KEY)).savedAt, before);
});

test("a failed save leaves the saved feed alone", async () => {
  seed();
  fakeServer({ isWatched: false });
  assert.match(await saveWatchStatus({ vodId: "1", streamerLogin: "a", isWatched: true, progressSeconds: 600, totalSeconds: 600 }), /not saved/);
  assert.equal(watched("1").isWatched, false);
});

test("bulk and whole-streamer saves update every matching cached video", async () => {
  seed();
  fakeServer({ isWatched: true, updatedCount: 2 });
  await saveBulkWatch([{ vodId: "1", streamerLogin: "a", totalSeconds: 600 }, { vodId: "3", streamerLogin: "b", totalSeconds: 600 }]);
  assert.deepEqual([watched("1").isWatched, watched("2").isWatched, watched("3").isWatched], [true, false, true]);

  seed();
  await saveStreamerBulkWatch("a", "2025-06-01T00:00:00Z"); // only streams before the cutoff
  assert.deepEqual([watched("1").isWatched, watched("2").isWatched, watched("3").isWatched], [false, true, false]);
});

test("with no saved feed there is nothing to patch and nothing breaks", async () => {
  fakeServer({ isWatched: true });
  assert.equal(await saveWatchStatus({ vodId: "1", streamerLogin: "a", isWatched: true, progressSeconds: 1, totalSeconds: 1 }), null);
});
