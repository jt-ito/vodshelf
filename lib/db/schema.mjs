// Postgres schema. Plain JS so both the app and scripts/sqlite-to-postgres.mjs can load it.
// Append-only: never edit or reorder a shipped migration, add a new version instead.
// Dates are UTC text ("YYYY-MM-DD HH:MM:SS"), the format the API and backup files have always used.

const NOW = "TEXT DEFAULT utc_now()";

export const MIGRATIONS = [
  {
    version: 1,
    name: "postgres_baseline",
    statements: [
      `CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        username TEXT UNIQUE NOT NULL,
        password_hash TEXT NOT NULL,
        created_at ${NOW},
        username_changed_at TEXT,
        token_version INTEGER DEFAULT 1,
        feed_filter TEXT DEFAULT 'all',
        date_format TEXT DEFAULT 'relative',
        mark_watched_on_open_link INTEGER DEFAULT 0,
        mark_watched_on_play INTEGER DEFAULT 0,
        mark_all_watched_scope TEXT DEFAULT 'loaded'
      )`,
      `CREATE TABLE IF NOT EXISTS pinned_streamers (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        streamer_login TEXT NOT NULL,
        streamer_display_name TEXT,
        streamer_avatar_url TEXT,
        pinned_at ${NOW},
        group_name TEXT DEFAULT 'General',
        is_hidden INTEGER DEFAULT 0,
        sort_order DOUBLE PRECISION DEFAULT 0,
        UNIQUE(user_id, streamer_login)
      )`,
      `CREATE TABLE IF NOT EXISTS watch_status (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        vod_id TEXT NOT NULL,
        stream_id TEXT,
        streamer_login TEXT NOT NULL,
        is_watched INTEGER DEFAULT 0,
        progress_seconds DOUBLE PRECISION DEFAULT 0,
        total_seconds DOUBLE PRECISION DEFAULT 0,
        last_watched_at ${NOW},
        UNIQUE(user_id, vod_id)
      )`,
      `CREATE TABLE IF NOT EXISTS favorite_categories (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        category_name TEXT NOT NULL,
        box_art_url TEXT,
        created_at ${NOW},
        UNIQUE(user_id, category_name)
      )`,
      `CREATE TABLE IF NOT EXISTS bookmarks (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        vod_id TEXT NOT NULL,
        streamer_login TEXT,
        timestamp_seconds DOUBLE PRECISION NOT NULL,
        note TEXT,
        created_at ${NOW}
      )`,
      `CREATE TABLE IF NOT EXISTS vod_tags (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        vod_id TEXT NOT NULL,
        tag TEXT NOT NULL,
        created_at ${NOW},
        UNIQUE(user_id, vod_id, tag)
      )`,
      `CREATE TABLE IF NOT EXISTS vod_snapshots (
        key TEXT PRIMARY KEY,
        payload TEXT NOT NULL,
        fetched_at BIGINT NOT NULL
      )`,
      // Latest title seen while each broadcast was live (public data, shared by users)
      `CREATE TABLE IF NOT EXISTS stream_titles (
        stream_id TEXT PRIMARY KEY,
        streamer_login TEXT NOT NULL,
        title TEXT NOT NULL,
        started_at BIGINT,
        updated_at BIGINT NOT NULL
      )`,
      "CREATE INDEX IF NOT EXISTS idx_pinned_user ON pinned_streamers(user_id)",
      "CREATE INDEX IF NOT EXISTS idx_watch_user_vod ON watch_status(user_id, vod_id)",
      "CREATE INDEX IF NOT EXISTS idx_watch_user_streamer ON watch_status(user_id, streamer_login)",
      "CREATE INDEX IF NOT EXISTS idx_fav_categories_user ON favorite_categories(user_id)",
      "CREATE INDEX IF NOT EXISTS idx_bookmarks_user_vod ON bookmarks(user_id, vod_id)",
      "CREATE INDEX IF NOT EXISTS idx_vod_tags_user ON vod_tags(user_id, vod_id)",
      "CREATE INDEX IF NOT EXISTS idx_stream_titles_login ON stream_titles(streamer_login)",
    ],
  },
];

/** Brings a database up to date. `query(sql, args)` must resolve to { rows }. */
export async function migrate(query) {
  await query(
    `CREATE OR REPLACE FUNCTION utc_now() RETURNS text LANGUAGE sql AS
     $$ SELECT to_char(now() AT TIME ZONE 'utc', 'YYYY-MM-DD HH24:MI:SS') $$`
  );
  await query(`CREATE TABLE IF NOT EXISTS schema_migrations (
    version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT DEFAULT utc_now()
  )`);
  const done = new Set((await query("SELECT version FROM schema_migrations")).rows.map((r) => Number(r.version)));
  for (const m of MIGRATIONS) {
    if (done.has(m.version)) continue;
    // Every statement is IF NOT EXISTS, so a half-applied version is safe to run again
    for (const sql of m.statements) await query(sql);
    await query("INSERT INTO schema_migrations (version, name) VALUES ($1, $2) ON CONFLICT DO NOTHING", [m.version, m.name]);
  }
}
