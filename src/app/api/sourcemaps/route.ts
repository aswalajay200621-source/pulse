/**
 * Source map upload.
 *   POST /api/sourcemaps?release=<release>&path=<URL path of the minified file>
 *   Authorization: Bearer pu_...   (secret upload key — never the public pk_ ingest key)
 *   Body: the raw .map JSON
 * Re-uploading the same app + release + path replaces the map.
 */
import { NextRequest, NextResponse } from "next/server";
import crypto from "node:crypto";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

// Vercel rejects request bodies over ~4.5 MB
const MAX_MAP_BYTES = 4 * 1024 * 1024;

export async function POST(request: NextRequest) {
  const auth = request.headers.get("authorization") || "";
  const rawKey = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
  if (!rawKey.startsWith("pu_")) {
    return NextResponse.json({ error: "Unauthorized — use a source map upload key (pu_...)" }, { status: 401 });
  }

  const release = (request.nextUrl.searchParams.get("release") || "").trim();
  const filePath = (request.nextUrl.searchParams.get("path") || "").trim();
  if (!release || release.length > 100) {
    return NextResponse.json({ error: "release is required (max 100 chars)" }, { status: 400 });
  }
  if (!filePath.startsWith("/") || filePath.length > 500 || filePath.endsWith(".map")) {
    return NextResponse.json(
      { error: "path must be the URL path of the minified file, e.g. /_next/static/chunks/main-abc.js" },
      { status: 400 }
    );
  }

  const contentLength = Number(request.headers.get("content-length") || "0");
  if (contentLength > MAX_MAP_BYTES) {
    return NextResponse.json({ error: "Source map too large (max 4 MB)" }, { status: 413 });
  }

  const keyHash = crypto.createHash("sha256").update(rawKey).digest("hex");
  const supabase = createAdminClient();
  const { data: key } = await supabase
    .from("ingest_keys")
    .select("id, application_id, user_id, revoked_at, kind")
    .eq("key_hash", keyHash)
    .eq("kind", "upload")
    .maybeSingle();

  if (!key || key.revoked_at) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = await request.text();
  if (body.length > MAX_MAP_BYTES) {
    return NextResponse.json({ error: "Source map too large (max 4 MB)" }, { status: 413 });
  }

  let parsed: { version?: number; mappings?: unknown; sources?: unknown };
  try {
    parsed = JSON.parse(body);
  } catch {
    return NextResponse.json({ error: "Body is not valid JSON" }, { status: 400 });
  }
  if (parsed.version !== 3 || typeof parsed.mappings !== "string" || !Array.isArray(parsed.sources)) {
    return NextResponse.json({ error: "Not a version 3 source map" }, { status: 400 });
  }

  const { error } = await supabase.from("source_maps").upsert(
    {
      application_id: key.application_id,
      user_id: key.user_id,
      release,
      file_path: filePath,
      map_content: body,
      size_bytes: body.length,
      uploaded_at: new Date().toISOString(),
    },
    { onConflict: "application_id,release,file_path" }
  );

  if (error) {
    return NextResponse.json({ error: "Could not store source map" }, { status: 500 });
  }

  return NextResponse.json({ ok: true, release, path: filePath }, { status: 201 });
}
