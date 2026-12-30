import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

/** The kinds of email link we send, and where each leads. */
const LINKS = {
  email: { to: "/dashboard", error: "confirm-link" },
  recovery: { to: "/reset-password", error: "reset-link" },
} as const;

/**
 * Links in sign-up and password emails. Unlike /auth/callback, which needs a cookie from the
 * browser that asked for the email, these work on any device.
 */
export async function GET(request: Request) {
  const { searchParams, origin } = new URL(request.url);
  const tokenHash = searchParams.get("token_hash");
  const type = searchParams.get("type");
  if (!tokenHash || (type !== "email" && type !== "recovery")) {
    return NextResponse.redirect(`${origin}/login?error=failed`);
  }

  const supabase = await createClient();
  const { error } = await supabase.auth.verifyOtp({ type, token_hash: tokenHash });
  return NextResponse.redirect(`${origin}${error ? `/login?error=${LINKS[type].error}` : LINKS[type].to}`);
}

/** Mail programs may look at a link before the person does. Without this, that look would use it up. */
export function HEAD() {
  return new Response(null, { status: 200 });
}
