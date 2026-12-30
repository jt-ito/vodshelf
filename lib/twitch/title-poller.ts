// Checks every pinned creator on a timer, so a retitle is caught even when nobody has the app open.
import { getDb } from "@/lib/db";
import { getLiveStreams } from "./gql";

const EVERY_MS = 5 * 60_000;

/** getLiveStreams saves the titles it sees, so asking is all it takes. One request per 100 creators. */
export async function checkPinnedTitles(): Promise<void> {
  const res = await getDb().execute("SELECT DISTINCT streamer_login FROM pinned_streamers");
  const logins = res.rows.map((r) => String(r.streamer_login));
  for (let i = 0; i < logins.length; i += 100) await getLiveStreams(logins.slice(i, i + 100));
}

export function startTitlePoller(): void {
  const g = globalThis as { __titlePoller?: ReturnType<typeof setInterval> };
  if (g.__titlePoller) return;
  const tick = () => {
    checkPinnedTitles().catch((err) => console.warn("Title check failed:", err?.message ?? err));
  };
  g.__titlePoller = setInterval(tick, EVERY_MS);
  g.__titlePoller.unref?.();
  tick();
}
