import { after, NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { checkPublicRateLimit } from "@/lib/public-rate-limit";
import { alertHeartbeatRecovered } from "@/lib/monitoring/heartbeats";
import { pingKind } from "@/lib/monitoring/ping-kind";

export const dynamic = "force-dynamic";

const FOR_JOBS = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>Pulse</title></head>
<body style="margin:0;min-height:100vh;display:grid;place-items:center;background:#0e1416;color:#e8ecee;font-family:system-ui,sans-serif">
<main style="max-width:26rem;padding:1.5rem;line-height:1.6"><h1 style="font-size:1.125rem;margin:0 0 .5rem">This link works</h1>
<p style="margin:0;color:#a6b5b9">It's for your scheduled job to open, not for people. Nothing was counted. You can close this tab and go back to Pulse.</p></main></body></html>`;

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

  const kind = pingKind(request);
  if (kind === "test") return NextResponse.json({ ok: true, test: true });
  if (kind === "person") return new NextResponse(FOR_JOBS, { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });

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
