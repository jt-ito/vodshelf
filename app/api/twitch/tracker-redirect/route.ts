import { NextRequest, NextResponse } from "next/server";
import { checkRateLimit } from "@/lib/security/rate-limit";
import { rateLimitExceededResponse } from "@/lib/security/errors";
import { sanitizeLogin } from "@/lib/security/sanitize";

export const dynamic = "force-dynamic";

/** "Open in TwitchTracker": only builds the link, the server never contacts that site. */
export async function GET(req: NextRequest) {
  const rate = checkRateLimit(req, {
    prefix: "tracker_redirect",
    maxRequests: 60,
    windowMs: 60 * 1000,
  });

  if (!rate.success) {
    return rateLimitExceededResponse(rate.reset);
  }

  const { searchParams } = new URL(req.url);
  const login = sanitizeLogin(searchParams.get("login") || searchParams.get("streamerLogin") || "");
  const streamId = (searchParams.get("streamId") || searchParams.get("id") || "").trim();

  let target = "https://twitchtracker.com";
  if (login) {
    target += `/${encodeURIComponent(login)}/streams`;
    if (/^[0-9]{6,16}$/.test(streamId)) target += `/${streamId}`;
  }
  return NextResponse.redirect(new URL(target), 307);
}
