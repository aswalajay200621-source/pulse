import { after, NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { checkPublicRateLimit } from "@/lib/public-rate-limit";
import { alertHeartbeatRecovered } from "@/lib/monitoring/heartbeats";

export const dynamic = "force-dynamic";

async function handlePing(request: NextRequest, slug: string) {
  const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  if (!(await checkPublicRateLimit("heartbeat", ip, 120, 60_000))) {
    return new NextResponse("Rate limit exceeded", { status: 429 });
  }

  if (!slug || slug.length < 10 || slug.length > 100) {
    return new NextResponse("Not Found", { status: 404 });
  }

  const supabase = createAdminClient();
  const { data: existing } = await supabase
    .from("heartbeat_monitors")
    .select("id, status, application_id, user_id, name, last_ping_at")
    .eq("slug", slug)
    .maybeSingle();

  if (!existing || existing.status === "paused") {
    return new NextResponse("Not Found", { status: 404 });
  }

  const now = new Date().toISOString();

  // It was reported as missed. Only the ping that flips it back sends the "is back" alert.
  if (existing.status === "down") {
    const { data: recovered } = await supabase
      .from("heartbeat_monitors")
      .update({ last_ping_at: now, status: "up" })
      .eq("id", existing.id)
      .eq("status", "down")
      .select("id");
    if (recovered?.length) {
      // After the response, so the job that pings never waits for Slack or email
      after(() => alertHeartbeatRecovered(supabase, existing));
      return NextResponse.json({ ok: true, receivedAt: now });
    }
  }

  const { error } = await supabase
    .from("heartbeat_monitors")
    .update({ last_ping_at: now, status: "up" })
    .eq("id", existing.id)
    .neq("status", "paused");

  if (error) {
    return new NextResponse("Error", { status: 500 });
  }

  return NextResponse.json({ ok: true, receivedAt: now });
}

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ slug: string }> }
) {
  const { slug } = await context.params;
  return handlePing(request, slug);
}

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ slug: string }> }
) {
  const { slug } = await context.params;
  return handlePing(request, slug);
}
