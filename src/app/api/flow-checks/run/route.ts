import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { runDueFlowChecks } from "@/lib/flow-checks/run";
import { getActiveMaintenance } from "@/lib/monitoring/maintenance";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

// /api/monitoring/run also runs these. This route is for running them on their own.
export async function POST(request: Request) {
  const auth = request.headers.get("authorization") || "";
  const secret = process.env.CRON_SECRET;
  if (!secret || auth !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const admin = createAdminClient();
  const { processed, error } = await runDueFlowChecks(admin, await getActiveMaintenance(admin));
  if (error) return NextResponse.json({ error }, { status: 500 });
  return NextResponse.json({ ok: true, processed });
}
