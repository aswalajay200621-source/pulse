/** Can this page be shown inside Pulse? Many sites forbid it on purpose, which is a good safety setting. */
export function allowsFraming(headers: { get(name: string): string | null }, pulseOrigin: string): boolean {
  const ancestors = (headers.get("content-security-policy") || "")
    .split(/[;,]/)
    .map((d) => d.trim().toLowerCase().split(/\s+/))
    .filter((d) => d[0] === "frame-ancestors");
  // Browsers ignore X-Frame-Options when frame-ancestors is present
  if (ancestors.length) {
    const origin = pulseOrigin.toLowerCase();
    return ancestors.every((d) => d.slice(1).some((s) => s === "*" || s === "https:" || s === origin || `https://${s}` === origin));
  }
  return !headers.get("x-frame-options");
}
