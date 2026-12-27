import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { calculateMonitoringStats, mergeAppMonitoringData } from "@/lib/monitoring/stats";
import { fetchAllChecksSince } from "@/lib/monitoring/fetch-checks";
import {
  buildStatusBadgeSvg,
  type PublicOverallStatus,
} from "@/lib/status-page";
import { checkPublicRateLimit } from "@/lib/public-rate-limit";
import type { MonitoringCheckRecord } from "@/lib/supabase/types";

export const dynamic = "force-dynamic";

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ slug: string }> }
) {
  const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  if (!(await checkPublicRateLimit("badge", ip, 60, 60_000))) {
    return new NextResponse("Rate limit exceeded", { status: 429 });
  }

  const { slug: rawSlug } = await context.params;
  const slug = rawSlug.endsWith(".svg") ? rawSlug.slice(0, -4) : rawSlug;
  if (!slug || slug.length < 10) {
    return new NextResponse("Not Found", { status: 404 });
  }

  const supabaseAdmin = createAdminClient();
  const { data: page } = await supabaseAdmin
    .from("status_pages")
    .select("application_id, user_id, is_public, applications(user_id)")
    .eq("slug", slug)
    .maybeSingle();

  if (!page || !page.is_public) {
    return new NextResponse("Not Found", { status: 404 });
  }
  // The page must belong to the app's real owner
  const owner = (page.applications as unknown as { user_id: string } | null)?.user_id;
  if (owner !== page.user_id) return new NextResponse("Not Found", { status: 404 });

  const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
  const { websiteChecks, healthChecks } = await fetchAllChecksSince(
    supabaseAdmin,
    [page.application_id],
    thirtyDaysAgo,
    "status, checked_at",
    "status, checked_at"
  );

  const { checks, overallStatus: status } = mergeAppMonitoringData(
    websiteChecks,
    healthChecks
  );
  const stats30d = calculateMonitoringStats(checks, "30d");

  const svg = buildStatusBadgeSvg(status, stats30d.uptimePercentage);

  return new NextResponse(svg, {
    status: 200,
    headers: {
      "Content-Type": "image/svg+xml; charset=utf-8",
      "Cache-Control": "public, max-age=60, s-maxage=60",
    },
  });
}
