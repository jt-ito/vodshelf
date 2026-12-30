// One-time copy of an existing SQLite archive.db into Postgres. The SQLite file is only read.
// Usage: npm run db:copy            (uses ./archive.db and DATABASE_URL from .env.local)
//        npm run db:copy -- path/to/archive.db
// Safe to run again: rows already in Postgres are left as they are.
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { createClient } from "@libsql/client";
import { migrate } from "../lib/db/schema.mjs";

const TABLES = ["users", "pinned_streamers", "watch_status", "favorite_categories", "bookmarks", "vod_tags", "vod_snapshots"];
const clean = (v) => (typeof v === "string" ? v.replaceAll("\u0000", "") : v); // Postgres text can't hold NUL

/** `sqlite` is a libsql client; `query(sql, args)` talks to Postgres. Returns per-table counts. */
export async function copyDatabase(sqlite, query) {
  await migrate(query);
  const report = {};
  for (const table of TABLES) {
    const have = (await sqlite.execute(`PRAGMA table_info(${table})`)).rows.map((r) => r.name);
    if (have.length === 0) continue;
    const want = (await query("SELECT column_name FROM information_schema.columns WHERE table_name = $1", [table])).rows;
    const columns = want.map((r) => r.column_name).filter((c) => have.includes(c));
    const sql = `INSERT INTO ${table} (${columns.join(", ")}) VALUES (${columns.map((_, i) => `$${i + 1}`).join(", ")}) ON CONFLICT DO NOTHING RETURNING 1 AS ok`;
    const { rows } = await sqlite.execute(`SELECT ${columns.join(", ")} FROM ${table}`);
    let added = 0;
    for (const row of rows) added += (await query(sql, columns.map((c) => clean(row[c])))).rows.length;
    report[table] = { inSqlite: rows.length, added };
  }
  await query("UPDATE users SET token_version = 1 WHERE token_version IS NULL");

  // Newer titles already saved inside feed snapshots
  let titles = 0;
  for (const snap of (await query("SELECT key, payload FROM vod_snapshots")).rows) {
    let videos = [];
    try {
      videos = JSON.parse(snap.payload);
    } catch {}
    for (const v of Array.isArray(videos) ? videos : []) {
      if (!v?.streamId || !v.trackerTitle || !v.owner?.login) continue;
      const res = await query(
        "INSERT INTO stream_titles (stream_id, streamer_login, title, started_at, updated_at) VALUES ($1, $2, $3, $4, $5) ON CONFLICT DO NOTHING RETURNING 1 AS ok",
        [String(v.streamId), String(v.owner.login).toLowerCase(), clean(v.trackerTitle), Date.parse(v.createdAt) || null, Date.now()]
      );
      titles += res.rows.length;
    }
  }
  report.stream_titles = { added: titles };
  return report;
}

async function main() {
  const { default: nextEnv } = await import("@next/env");
  nextEnv.loadEnvConfig(process.cwd(), false, { info() {}, error: console.error });
  const file = resolve(process.argv[2] ?? "archive.db");
  if (!process.env.DATABASE_URL) throw new Error("Set DATABASE_URL in .env.local first");
  if (!existsSync(file)) throw new Error(`No SQLite database at ${file}`);

  const { default: pg } = await import("pg");
  const sqlite = createClient({ url: pathToFileURL(file).href });
  const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  try {
    await client.query("BEGIN");
    const report = await copyDatabase(sqlite, (sql, args) => client.query(sql, args));
    await client.query("COMMIT"); // all or nothing
    console.table(report);
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    await client.end();
    sqlite.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    console.error(err.message);
    process.exit(1);
  });
}
