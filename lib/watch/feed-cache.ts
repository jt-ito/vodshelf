export const FEED_CACHE_KEY = "twitch_feed_cache_v1";
const MAX_AGE_MS = 24 * 60 * 60 * 1000;

interface FeedCache {
  savedAt: number;
  videos: any[];
  favoriteCategories: string[];
}

/** Last successful feed payload, shown instantly while a fresh copy loads (stale-while-revalidate). */
export function readFeedCache(): FeedCache | null {
  try {
    const raw = localStorage.getItem(FEED_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as FeedCache;
    if (!Array.isArray(parsed.videos) || Date.now() - parsed.savedAt > MAX_AGE_MS) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function writeFeedCache(videos: any[], favoriteCategories: string[]): void {
  try {
    localStorage.setItem(FEED_CACHE_KEY, JSON.stringify({ savedAt: Date.now(), videos, favoriteCategories }));
  } catch {
    // Quota exceeded or storage blocked: the cache is optional
  }
}

/**
 * Applies a local change (e.g. "marked watched") to the saved copy so the next visit doesn't first paint
 * the old state. Keeps the original savedAt: this isn't a fresh fetch, so it must not extend the cache's life.
 */
export function patchFeedCache(update: (video: any) => any): void {
  try {
    const raw = localStorage.getItem(FEED_CACHE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as FeedCache;
    if (!Array.isArray(parsed.videos)) return;
    localStorage.setItem(FEED_CACHE_KEY, JSON.stringify({ ...parsed, videos: parsed.videos.map(update) }));
  } catch {
    // Storage blocked or corrupt: the cache is optional
  }
}
