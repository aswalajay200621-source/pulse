import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { checkPublicRateLimit } from "@/lib/public-rate-limit";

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
    .select("id, status")
    .eq("slug", slug)
    .maybeSingle();

  if (!existing || existing.status === "paused") {
    return new NextResponse("Not Found", { status: 404 });
  }

  const now = new Date().toISOString();
  const { error } = await supabase
    .from("heartbeat_monitors")
    .update({ last_ping_at: now, status: "up" })
    .eq("id", existing.id);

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
