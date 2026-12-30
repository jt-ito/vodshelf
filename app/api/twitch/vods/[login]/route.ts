import { NextRequest, NextResponse } from "next/server";
import { getChannelVods, searchChannelVods, type TwitchVodItem } from "@/lib/twitch/gql";
import { getCurrentUser } from "@/lib/auth/session";
import { sanitizeLogin, sanitizeNumber } from "@/lib/security/sanitize";
import { attachWatchStatusToVods } from "@/lib/watch/merge";
import { checkRateLimit } from "@/lib/security/rate-limit";
import { handleApiError, rateLimitExceededResponse } from "@/lib/security/errors";
import { savedTitles, savedTitleFor, latestTitle } from "@/lib/twitch/titles";
import { extractStreamId } from "@/lib/twitch/tracker";

export const dynamic = "force-dynamic";

export async function GET(
  req: NextRequest,
  props: { params: Promise<{ login: string }> }
) {
  const rate = checkRateLimit(req, {
    prefix: "twitch_vods",
    maxRequests: 60,
    windowMs: 60 * 1000,
  });

  if (!rate.success) {
    return rateLimitExceededResponse(rate.reset);
  }

  try {
    const cleanLogin = sanitizeLogin((await props.params).login);
    if (!cleanLogin) {
      return NextResponse.json({ error: "Valid streamer login is required" }, { status: 400 });
    }

    const { searchParams } = new URL(req.url);
    const q = searchParams.get("q") ? String(searchParams.get("q")).slice(0, 100).trim() : null;
    const first = sanitizeNumber(searchParams.get("first"), 1, 100, 24);
    const after = searchParams.get("after") ? String(searchParams.get("after")).slice(0, 500) : null;
    const rawType = (searchParams.get("type") || searchParams.get("broadcastType"))?.toUpperCase();
    const type = ["ARCHIVE", "HIGHLIGHT", "UPLOAD"].includes(rawType || "")
      ? (rawType as "ARCHIVE" | "HIGHLIGHT" | "UPLOAD")
      : null;

    let rawVideos: TwitchVodItem[] = [];
    let responseMetadata: Record<string, any> = {};

    const [vodResult, titles] = await Promise.all([
      q
        ? searchChannelVods(cleanLogin, q, { broadcastType: type })
        : getChannelVods(cleanLogin, { first, after, broadcastType: type }),
      savedTitles([cleanLogin]),
    ]);

    if (q) {
      const searchRes = vodResult as Awaited<ReturnType<typeof searchChannelVods>>;
      rawVideos = searchRes.videos;
      responseMetadata = {
        videos: rawVideos,
        totalSearched: searchRes.totalSearched,
        isSearch: true,
        query: q,
        hasNextPage: false,
        cursor: null,
      };
    } else {
      const vodData = vodResult as Awaited<ReturnType<typeof getChannelVods>>;
      rawVideos = vodData.videos;
      responseMetadata = {
        ...vodData,
      };
    }

    // Copies, not edits: the list is cached and must keep Twitch's own titles for search
    const videos = rawVideos.map((v) => {
      const streamId = extractStreamId(v) || (v as any).streamId;
      return {
        ...v,
        ...(streamId ? { streamId } : {}),
        title: latestTitle(v.title, savedTitleFor(titles, { streamId, createdAt: v.createdAt })),
      };
    });

    // Row-Level Security: attach watch progress only for the authenticated user
    const currentUser = await getCurrentUser(req);
    const videosWithWatch = currentUser
      ? await attachWatchStatusToVods(currentUser.id, videos)
      : videos.map((v) => ({
          ...v,
          watchStatus: {
            isWatched: false,
            progressSeconds: 0,
            totalSeconds: v.lengthSeconds || 0,
          },
        }));

    return NextResponse.json(
      {
        ...responseMetadata,
        videos: videosWithWatch,
      },
      {
        headers: {
          "Cache-Control": currentUser
            ? "private, no-cache, no-store, max-age=0, must-revalidate"
            : "public, s-maxage=60, stale-while-revalidate=300",
          Pragma: "no-cache",
          Vary: "Cookie, Authorization",
        },
      }
    );
  } catch (err: any) {
    return handleApiError("twitch/vods", err, "Failed to load channel VODs");
  }
}
