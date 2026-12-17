/**
 * Loads an app's uploaded source maps for a release and symbolicates a stack.
 * Parsed maps are cached per server instance (small LRU). Never throws.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { SourceMapConsumer } from "source-map-js";
import { stackUrlPaths, symbolicateWith } from "./symbolicate-core";

const CACHE_LIMIT = 25;
const consumerCache = new Map<string, SourceMapConsumer>();

function cacheGet(key: string): SourceMapConsumer | undefined {
  const hit = consumerCache.get(key);
  if (hit) {
    consumerCache.delete(key);
    consumerCache.set(key, hit);
  }
  return hit;
}

function cacheSet(key: string, value: SourceMapConsumer) {
  consumerCache.set(key, value);
  while (consumerCache.size > CACHE_LIMIT) {
    const oldest = consumerCache.keys().next().value;
    if (oldest === undefined) break;
    consumerCache.delete(oldest);
  }
}

type MapRow = { id: string; file_path: string; uploaded_at: string };

export async function symbolicateStack(
  supabase: SupabaseClient<any, any, any>,
  applicationId: string,
  release: string,
  rawStack: string
): Promise<{ stack: string; symbolicated: boolean }> {
  try {
    const paths = stackUrlPaths(rawStack);
    if (paths.length === 0) return { stack: rawStack, symbolicated: false };

    const { data: exact } = await supabase
      .from("source_maps")
      .select("id, file_path, uploaded_at")
      .eq("application_id", applicationId)
      .eq("release", release)
      .in("file_path", paths);

    const byPath = new Map<string, MapRow>();
    for (const row of (exact || []) as MapRow[]) byPath.set(row.file_path, row);

    // Fallback: the app may be served under a different prefix than the upload used;
    // match on the file name (hashed bundle names are unique enough).
    for (const p of paths) {
      if (byPath.has(p)) continue;
      const base = p.split("/").pop();
      if (!base) continue;
      const { data: loose } = await supabase
        .from("source_maps")
        .select("id, file_path, uploaded_at")
        .eq("application_id", applicationId)
        .eq("release", release)
        .like("file_path", `%/${base}`)
        .limit(2);
      const match = ((loose || []) as MapRow[]).filter((r) => r.file_path.endsWith(`/${base}`));
      if (match.length === 1) byPath.set(p, match[0]);
    }

    if (byPath.size === 0) return { stack: rawStack, symbolicated: false };

    const consumers = new Map<string, SourceMapConsumer>();
    for (const [p, row] of byPath) {
      const cacheKey = `${row.id}:${row.uploaded_at}`;
      let consumer = cacheGet(cacheKey);
      if (!consumer) {
        const { data: full } = await supabase
          .from("source_maps")
          .select("map_content")
          .eq("id", row.id)
          .maybeSingle();
        if (!full?.map_content) continue;
        consumer = new SourceMapConsumer(JSON.parse(full.map_content));
        cacheSet(cacheKey, consumer);
      }
      consumers.set(p, consumer);
    }

    const result = symbolicateWith(rawStack, (p) => consumers.get(p) ?? null);
    return result.resolvedFrames > 0
      ? { stack: result.stack, symbolicated: true }
      : { stack: rawStack, symbolicated: false };
  } catch (err) {
    console.error("[symbolicate] failed", err instanceof Error ? err.message : err);
    return { stack: rawStack, symbolicated: false };
  }
}
