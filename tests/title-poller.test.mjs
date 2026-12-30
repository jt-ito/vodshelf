import { createUser, db, mockFetch, gqlUsers } from "./helpers/app.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { checkPinnedTitles } from "@/lib/twitch/title-poller";
import { savedTitles } from "@/lib/twitch/titles";

test("the title check asks once for every pinned creator and saves what is live", async () => {
  const u = await createUser();
  for (const login of ["polled_live", "polled_off"]) {
    await db.execute({ sql: "INSERT INTO pinned_streamers (id, user_id, streamer_login) VALUES (?, ?, ?)", args: [login, u.id, login] });
  }
  const restore = mockFetch((url, init) => gqlUsers(["polled_live"], JSON.parse(init.body).variables.logins));
  try {
    await checkPinnedTitles();
    assert.equal(restore.calls.length, 1);
    assert.deepEqual((await savedTitles(["polled_live", "polled_off"])).map((t) => [t.login, t.title]), [["polled_live", "live now"]]);
  } finally {
    restore();
  }
});
