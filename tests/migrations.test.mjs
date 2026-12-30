import "./helpers/env.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { createClient } from "@libsql/client";
import { createDb } from "../lib/db/index.ts";
import { copyDatabase } from "../scripts/sqlite-to-postgres.mjs";

test("an existing SQLite database is copied into Postgres, and running it again changes nothing", async () => {
  // An old database: missing later columns and tables
  const sqlite = createClient({ url: ":memory:" });
  await sqlite.execute("CREATE TABLE users (id TEXT PRIMARY KEY, username TEXT UNIQUE NOT NULL, password_hash TEXT NOT NULL, created_at DATETIME)");
  await sqlite.execute("INSERT INTO users VALUES ('u1','a','h','2026-01-02 03:04:05')");
  await sqlite.execute("CREATE TABLE watch_status (id TEXT, user_id TEXT, vod_id TEXT, streamer_login TEXT, is_watched INTEGER, progress_seconds INTEGER)");
  await sqlite.execute("INSERT INTO watch_status VALUES ('w1','u1','v1','creator',1,120)");
  await sqlite.execute("CREATE TABLE vod_snapshots (key TEXT PRIMARY KEY, payload TEXT NOT NULL, fetched_at INTEGER NOT NULL)");
  const payload = JSON.stringify([{ streamId: "123456789", trackerTitle: "Newer title", createdAt: "2026-09-01T10:00:00Z", owner: { login: "Creator" } }]);
  await sqlite.execute({ sql: "INSERT INTO vod_snapshots VALUES ('streamer:creator', ?, 1790000000000)", args: [payload] });

  const db = createDb("memory:");
  const query = (sql, args) => db.execute({ sql, args });
  const first = await copyDatabase(sqlite, query);
  assert.deepEqual([first.users, first.watch_status, first.stream_titles], [{ inSqlite: 1, added: 1 }, { inSqlite: 1, added: 1 }, { added: 1 }]);

  const user = (await db.execute("SELECT * FROM users")).rows[0];
  assert.deepEqual([user.created_at, user.token_version, user.feed_filter], ["2026-01-02 03:04:05", 1, "all"]);
  assert.equal((await db.execute("SELECT progress_seconds FROM watch_status")).rows[0].progress_seconds, 120);
  assert.equal((await db.execute("SELECT fetched_at FROM vod_snapshots")).rows[0].fetched_at, 1790000000000);
  const title = (await db.execute("SELECT streamer_login, title FROM stream_titles")).rows[0];
  assert.deepEqual([title.streamer_login, title.title], ["creator", "Newer title"]);

  const second = await copyDatabase(sqlite, query);
  assert.deepEqual([second.users.added, second.watch_status.added, second.stream_titles.added], [0, 0, 0]);
  sqlite.close();
  await db.close();
});
