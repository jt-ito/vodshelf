import { request, mockFetch } from "./helpers/app.mjs";
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { GET } from "@/app/api/twitch/vods/refresh-title/route";
import { resetUpstreamHealth } from "@/lib/twitch/upstream-health";
import { recordTitle } from "@/lib/twitch/titles";

let restore = () => {};
beforeEach(() => resetUpstreamHealth());
afterEach(() => restore());
let n = 0;
const uniq = (p) => `${p}${++n}`;
const DAY = 86400_000;
const OLD_TITLE = "Lots To Do Today! | !merch";

const video = (over = {}, owner = {}) => ({
  id: "555000111", title: OLD_TITLE, broadcastType: "ARCHIVE", status: "RECORDED",
  createdAt: new Date(Date.now() - 10 * DAY).toISOString(), publishedAt: new Date(Date.now() - 10 * DAY).toISOString(),
  lengthSeconds: 22000, game: { name: "Just Chatting" },
  owner: { login: "creator", displayName: "Creator", broadcastSettings: null, stream: null, ...owner },
  ...over,
});

/** Fake Twitch video lookup. */
const upstream = ({ vid }) => mockFetch(() => ({ data: { video: vid } }));
const refresh = (qs) => GET(request(`/api/twitch/vods/refresh-title?${qs}`));
const q = (login, current = OLD_TITLE) => `vodId=555000111&streamerLogin=${login}&currentTitle=${encodeURIComponent(current)}`;
const json = (res) => res.json();

test("a VOD id is required", async () => {
  assert.equal((await refresh("streamerLogin=x")).status, 400);
});

test("the live stream's title wins for a recent VOD", async () => {
  restore = upstream({ vid: video({ createdAt: new Date().toISOString() }, { stream: { id: "1", title: "Live right now", game: null } }) });
  const data = await json(await refresh(q(uniq("live"))));
  assert.deepEqual([data.updated, data.title, data.source], [true, "Live right now", "twitch_live_stream"]);
});

test("a recent VOD takes the channel's current broadcast title when the VOD still has the old one", async () => {
  restore = upstream({
    vid: video({ createdAt: new Date(Date.now() - DAY).toISOString() }, { broadcastSettings: { title: "Mooncakes today!", game: null } }),
  });
  const data = await json(await refresh(q(uniq("settings"))));
  assert.deepEqual([data.updated, data.title, data.source], [true, "Mooncakes today!", "twitch_broadcast_settings"]);
});

test("if Twitch's VOD title differs from what is shown, that is the update", async () => {
  restore = upstream({ vid: video({ title: "Edited on Twitch" }) });
  const data = await json(await refresh(q(uniq("edited"))));
  assert.deepEqual([data.updated, data.title, data.source], [true, "Edited on Twitch", "twitch_vod_updated"]);
});

test("an older VOD uses the title saved while that broadcast was live", async () => {
  const vid = video();
  const login = uniq("saved");
  await recordTitle(login, "12345678901", "MAKING MOONCAKES TODAY COME NOW!!", vid.createdAt);
  restore = upstream({ vid });
  const data = await json(await refresh(q(login)));
  assert.deepEqual([data.updated, data.title, data.source], [true, "MAKING MOONCAKES TODAY COME NOW!!", "saved_title"]);
  // already showing it: the VOD's original title must not come back
  const again = await json(await refresh(q(login, "MAKING MOONCAKES TODAY COME NOW!!")));
  assert.deepEqual([again.updated, again.title], [false, "MAKING MOONCAKES TODAY COME NOW!!"]);
});

test("a title saved for a different broadcast is never applied", async () => {
  const login = uniq("otherstream");
  await recordTitle(login, "12345678902", "Some other stream entirely", "2020-01-01T00:00:00Z");
  restore = upstream({ vid: video() });
  const data = await json(await refresh(q(login)));
  assert.deepEqual([data.updated, data.title], [false, OLD_TITLE]);
  assert.match(data.message, /already up to date/);
});

test("a VOD Twitch no longer has is a 404", async () => {
  restore = upstream({ vid: null });
  assert.equal((await refresh(q(uniq("gone")))).status, 404);
});

test("a Twitch failure is a clean error", async () => {
  restore = mockFetch(() => { throw new Error("db password leaked"); });
  const res = await refresh(q(uniq("err")));
  assert.equal(res.status, 500);
  assert.equal(JSON.stringify(await json(res)).includes("leaked"), false);
});

test("the endpoint is rate limited", async () => {
  restore = upstream({ vid: video({ title: "x" }) });
  const ip = "192.0.2.123";
  let last;
  for (let i = 0; i < 46; i++) last = await GET(request(`/api/twitch/vods/refresh-title?${q(uniq("rl"))}`, { ip }));
  assert.equal(last.status, 429);
});
