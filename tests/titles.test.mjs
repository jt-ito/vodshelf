import "./helpers/env.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { savedTitleFor, latestTitle, recordTitle, savedTitles } from "@/lib/twitch/titles";

const T0 = Date.parse("2026-09-19T15:50:00Z");
const stream = (id, minutesFromStart, title) => ({ streamId: id, login: "x", timestamp: T0 + minutesFromStart * 60_000, title });

test("a retitled broadcast is found by start time even though the new title shares nothing with the old one", () => {
  const titles = [stream("1", 0, "Real title, set an hour in"), stream("2", 600, "Evening stream")];
  assert.equal(savedTitleFor(titles, { createdAt: new Date(T0 + 2 * 60_000).toISOString() }), "Real title, set an hour in");
});

test("a stream id match wins over start time", () => {
  const titles = [stream("1", 0, "Wrong one"), stream("2", 300, "Right one")];
  assert.equal(savedTitleFor(titles, { streamId: "2", createdAt: new Date(T0).toISOString() }), "Right one");
});

test("a broadcast that started more than 10 minutes away is a different broadcast", () => {
  assert.equal(savedTitleFor([stream("1", 11, "Other stream")], { createdAt: new Date(T0).toISOString() }), null);
});

test("with nothing saved, or an empty title, there is nothing to use", () => {
  assert.equal(savedTitleFor([], { createdAt: new Date(T0).toISOString() }), null);
  assert.equal(savedTitleFor([stream("1", 0, "  ")], { createdAt: new Date(T0).toISOString() }), null);
});

test("the live title beats the saved one, which beats the VOD's", () => {
  assert.equal(latestTitle("VOD", "Saved", "Live"), "Live");
  assert.equal(latestTitle("VOD", "Saved", null), "Saved");
  assert.equal(latestTitle("VOD", "  ", undefined), "VOD");
});

test("a later title for the same broadcast replaces the earlier one", async () => {
  const started = new Date(T0).toISOString();
  await recordTitle("Creator", "111", "First title", started);
  await recordTitle("creator", "111", " Second title ", started);
  assert.deepEqual(await savedTitles(["CREATOR"]), [{ streamId: "111", login: "creator", timestamp: T0, title: "Second title" }]);
  assert.deepEqual(await savedTitles(["someone_else"]), []);
});
