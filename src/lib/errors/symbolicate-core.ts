/**
 * Pure stack-trace symbolication (no database). Maps minified browser frames back to
 * original files/lines using source maps, and adds the original line of code for the
 * top frames. Handles V8 ("at fn (url:1:2)") and Firefox/Safari ("fn@url:1:2") frames.
 */
import { SourceMapConsumer } from "source-map-js";

export interface ParsedFrame {
  fn: string | null;
  url: string;
  line: number;
  column: number;
}

const V8_FRAME = /^\s*at (?:(.+?) \()?(.+?):(\d+):(\d+)\)?\s*$/;
const GECKO_FRAME = /^\s*(.*?)@(.+?):(\d+):(\d+)\s*$/;

export function parseFrame(line: string): ParsedFrame | null {
  const m = V8_FRAME.exec(line) || GECKO_FRAME.exec(line);
  if (!m) return null;
  return { fn: m[1] ? m[1].trim() : null, url: m[2], line: Number(m[3]), column: Number(m[4]) };
}

/** URL path of a frame's script, e.g. /_next/static/chunks/main-abc.js. Only http(s) URLs. */
export function frameUrlPath(url: string): string | null {
  if (!/^https?:\/\//i.test(url)) return null;
  try {
    return new URL(url).pathname;
  } catch {
    return null;
  }
}

/** "webpack://_N_E/./src/app/page.tsx" → "src/app/page.tsx"; "../../src/main.ts" → "src/main.ts" */
export function cleanSourcePath(source: string): string {
  return source
    .replace(/^webpack:\/\/[^/]*\//, "")
    .replace(/^(\.\.?\/)+/, "")
    .slice(0, 300);
}

/** Every distinct script URL path referenced by the stack (max 10). */
export function stackUrlPaths(stack: string): string[] {
  const paths = new Set<string>();
  for (const line of stack.split("\n")) {
    const f = parseFrame(line);
    const p = f ? frameUrlPath(f.url) : null;
    if (p) paths.add(p);
    if (paths.size >= 10) break;
  }
  return [...paths];
}

export function symbolicateWith(
  stack: string,
  getConsumer: (urlPath: string) => SourceMapConsumer | null,
  maxContextFrames = 5
): { stack: string; resolvedFrames: number } {
  let resolvedFrames = 0;
  let contextAdded = 0;
  const out: string[] = [];

  for (const line of stack.split("\n")) {
    const frame = parseFrame(line);
    const urlPath = frame ? frameUrlPath(frame.url) : null;
    const consumer = urlPath ? getConsumer(urlPath) : null;
    if (!frame || !consumer) {
      out.push(line);
      continue;
    }

    const pos = consumer.originalPositionFor({ line: frame.line, column: Math.max(0, frame.column - 1) });
    if (!pos.source || pos.line == null) {
      out.push(line);
      continue;
    }

    resolvedFrames++;
    // Minified function names (a, t, Xe) carry no meaning; keep readable ones.
    const fn = frame.fn && frame.fn.length > 2 ? frame.fn : "<anonymous>";
    const file = cleanSourcePath(pos.source);
    out.push(`    at ${fn} (${file}:${pos.line}:${(pos.column ?? 0) + 1})`);

    if (contextAdded < maxContextFrames) {
      const content = consumer.sourceContentFor(pos.source, true);
      const code = content ? content.split(/\r?\n/)[pos.line - 1] : undefined;
      if (code && code.trim()) {
        out.push(`      > ${code.trim().slice(0, 200)}`);
        contextAdded++;
      }
    }
  }

  return { stack: out.join("\n"), resolvedFrames };
}
