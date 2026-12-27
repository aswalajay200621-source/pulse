import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { checksAreRunning } from "@/lib/monitoring/watchdog";

export const dynamic = "force-dynamic";

/** Is Pulse itself working? 503 when its own checks have stopped, so any other monitor can watch Pulse. */
export async function GET() {
  const { database, running } = await checksAreRunning(createAdminClient());
  const ok = database && running;
  return NextResponse.json(
    { status: ok ? "ok" : "error", database: database ? "ok" : "unreachable", checks: running ? "running" : "stopped" },
    { status: ok ? 200 : 503, headers: { "Cache-Control": "public, max-age=0, s-maxage=30" } }
  );
}
