import { NextRequest, NextResponse } from "next/server";
import { twitchGqlFetch } from "@/lib/twitch/gql";
import { sanitizeVodId, sanitizeLogin, sanitizeText } from "@/lib/security/sanitize";
import { checkRateLimit } from "@/lib/security/rate-limit";
import { handleApiError, rateLimitExceededResponse } from "@/lib/security/errors";
import { logger } from "@/lib/logger";
import { savedTitles, savedTitleFor } from "@/lib/twitch/titles";

export const dynamic = "force-dynamic";

interface GqlVideoResponse {
  video: {
    id: string;
    title: string;
    broadcastType: string;
    status: string;
    createdAt: string;
    publishedAt: string;
    lengthSeconds: number;
    game: {
      name: string;
    } | null;
    owner: {
      login: string;
      displayName: string;
      broadcastSettings: {
        title: string;
        game: {
          name: string;
        } | null;
      } | null;
      stream: {
        id: string;
        title: string;
        game: {
          name: string;
        } | null;
      } | null;
    } | null;
  } | null;
}

export async function GET(req: NextRequest) {
  const rate = checkRateLimit(req, {
    prefix: "refresh_vod_title",
    maxRequests: 45,
    windowMs: 60 * 1000,
  });

  if (!rate.success) {
    return rateLimitExceededResponse(rate.reset);
  }

  try {
    const { searchParams } = new URL(req.url);
    const vodId = sanitizeVodId(searchParams.get("vodId"));
    const streamerLogin = sanitizeLogin(searchParams.get("streamerLogin") || searchParams.get("login"));
    const currentTitle = sanitizeText(searchParams.get("currentTitle") || "", 200);

    if (!vodId) {
      return NextResponse.json({ error: "Valid numeric vodId is required" }, { status: 400 });
    }

    const query = `
      query GetVideoWithSettings($id: ID!) {
        video(id: $id) {
          id
          title
          broadcastType
          status
          createdAt
          publishedAt
          lengthSeconds
          game {
            name
          }
          owner {
            login
            displayName
            broadcastSettings {
              title
              game {
                name
              }
            }
            stream {
              id
              title
              game {
                name
              }
            }
          }
        }
      }
    `;

    // Direct, uncached Twitch GQL fetch
    const gqlData = await twitchGqlFetch<GqlVideoResponse>(query, { id: vodId });
    const video = gqlData?.video;

    if (!video) {
      return NextResponse.json({ error: "VOD metadata not found" }, { status: 404 });
    }

    const vodTitle = (video.title || "").trim();
    const liveStreamTitle = (video.owner?.stream?.title || "").trim();
    const broadcastSettingsTitle = (video.owner?.broadcastSettings?.title || "").trim();
    const gameName = video.game?.name || video.owner?.broadcastSettings?.game?.name || "";

    const login = streamerLogin || video.owner?.login;
    const savedTitle = login ? savedTitleFor(await savedTitles([login]), { createdAt: video.createdAt }) : null;

    // Determine latest candidate title
    // Priority order:
    // 1. Live stream active title (if currently streaming this broadcast)
    // 2. The title we saved while this broadcast was live
    // 3. BroadcastSettings updated title (streamers update this mid-stream via OBS / Stream Manager)
    // 4. Fresh VOD node title on Twitch
    let candidateTitle = vodTitle;
    let source = "twitch_vod";

    const isRecentOrOngoing =
      !video.lengthSeconds ||
      video.lengthSeconds === 0 ||
      (video.createdAt && Date.now() - new Date(video.createdAt).getTime() < 4 * 86400 * 1000);

    if (liveStreamTitle && isRecentOrOngoing) {
      candidateTitle = liveStreamTitle;
      source = "twitch_live_stream";
    } else if (savedTitle) {
      candidateTitle = savedTitle;
      source = "saved_title";
    } else if (broadcastSettingsTitle && isRecentOrOngoing && broadcastSettingsTitle !== vodTitle) {
      candidateTitle = broadcastSettingsTitle;
      source = "twitch_broadcast_settings";
    } else if (vodTitle && vodTitle !== currentTitle) {
      candidateTitle = vodTitle;
      source = "twitch_vod_updated";
    }

    const hasUpdated = Boolean(candidateTitle && candidateTitle !== currentTitle);

    logger.info("Stream title refresh checked", {
      vodId,
      streamerLogin: streamerLogin || video.owner?.login,
      currentTitle,
      candidateTitle,
      hasUpdated,
      source,
    });

    return NextResponse.json({
      title: candidateTitle || currentTitle || vodTitle,
      updated: hasUpdated,
      source,
      gameName,
      message: hasUpdated ? `Stream title updated to "${candidateTitle}"` : "Stream title is already up to date.",
    });
  } catch (err: any) {
    return handleApiError("twitch/vods/refresh-title", err, "Failed to refresh stream title");
  }
}
