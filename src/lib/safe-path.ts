const HERE = "https://pulse.invalid";

/** A page inside Pulse to go to after signing in. Anything that could lead to another site becomes the fallback. */
export function safePath(value: string | null | undefined, fallback = "/dashboard"): string {
  if (!value?.startsWith("/")) return fallback;
  try {
    // Read it the way a browser does: "/\evil.com" and "/<tab>/evil.com" are other sites too
    const url = new URL(value, HERE);
    const path = url.pathname + url.search + url.hash;
    return url.origin === HERE && !path.startsWith("//") ? path : fallback;
  } catch {
    return fallback;
  }
}
