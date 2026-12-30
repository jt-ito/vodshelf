// Streamers often retitle mid-stream, but Twitch's VOD keeps the title it started with and has no title history.
// So we save the title whenever we see a broadcast live.
import { getDb } from "@/lib/db";

export interface SavedTitle {
  streamId: string;
  login: string;
  timestamp: number;
  title: string;
}

// A broadcast that starts within this long of the VOD is the same broadcast
const SAME_BROADCAST_MS = 10 * 60_000;

export async function recordTitle(login: string, streamId: string, title: string, startedAt?: string): Promise<void> {
  await getDb().execute({
    sql: `INSERT INTO stream_titles (stream_id, streamer_login, title, started_at, updated_at) VALUES (?, ?, ?, ?, ?)
          ON CONFLICT(stream_id) DO UPDATE SET title = excluded.title, updated_at = excluded.updated_at
          WHERE stream_titles.title <> excluded.title`,
    args: [streamId, login.toLowerCase(), title.trim(), Date.parse(startedAt || "") || null, Date.now()],
  });
}

/** Saved titles for these channels. Titles are an extra: a database problem yields none. */
export async function savedTitles(logins: string[]): Promise<SavedTitle[]> {
  const clean = Array.from(new Set(logins.map((l) => l.toLowerCase()).filter(Boolean)));
  if (clean.length === 0) return [];
  try {
    const res = await getDb().execute({
      sql: `SELECT stream_id, streamer_login, title, started_at FROM stream_titles WHERE streamer_login IN (${clean.map(() => "?").join(",")})`,
      args: clean,
    });
    return res.rows.map((r) => ({
      streamId: String(r.stream_id),
      login: String(r.streamer_login),
      timestamp: Number(r.started_at ?? NaN),
      title: String(r.title),
    }));
  } catch (err: any) {
    console.warn("Could not read saved titles:", err?.message ?? err);
    return [];
  }
}

/** The saved title for this exact broadcast (by stream id, else by start time), or null. Pass one channel's titles. */
export function savedTitleFor(titles: SavedTitle[], item: { streamId?: string | null; createdAt?: string }): string | null {
  let match = item.streamId ? titles.find((s) => s.streamId === item.streamId) : undefined;
  if (!match && item.createdAt) {
    const start = Date.parse(item.createdAt);
    let best = SAME_BROADCAST_MS;
    for (const s of titles) {
      const diff = Math.abs(s.timestamp - start);
      if (diff <= best) {
        best = diff;
        match = s;
      }
    }
  }
  return match?.title?.trim() || null;
}

/** The live stream's own title, else the one we saved, else what Twitch's VOD says. */
export function latestTitle(vodTitle: string, savedTitle?: string | null, liveTitle?: string | null): string {
  return liveTitle?.trim() || savedTitle?.trim() || vodTitle;
}
