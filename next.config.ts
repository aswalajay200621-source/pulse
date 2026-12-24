import type { NextConfig } from "next";

const isDev = process.env.NODE_ENV !== "production";

/** Supabase origin (https + wss) for the browser client's API and auth calls. */
function supabaseOrigins(): string[] {
  try {
    const u = new URL((process.env.NEXT_PUBLIC_SUPABASE_URL || "").trim());
    return [u.origin, "wss://" + u.host];
  } catch {
    return ["https://*.supabase.co", "wss://*.supabase.co"];
  }
}

function csp(frameAncestors: string): string {
  return [
    "default-src 'self'",
    // Next.js adds small inline scripts for hydration, so 'unsafe-inline' is needed
    // without per-request nonces. 'unsafe-eval' only for the dev server.
    `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ""}`,
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' https://fonts.gstatic.com data:",
    "img-src 'self' data: blob: https:",
    `connect-src 'self' ${supabaseOrigins().join(" ")}${isDev ? " ws:" : ""}`,
    // Pulse shows people's own sites in a window (site-viewer.tsx)
    "frame-src 'self' https:",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    `frame-ancestors ${frameAncestors}`,
    ...(isDev ? [] : ["upgrade-insecure-requests"]),
  ].join("; ");
}

const common = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=(), usb=()" },
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
];

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  async redirects() {
    return [{ source: "/signup", destination: "/register", permanent: true }];
  },
  async rewrites() {
    // Versioned SDK URLs: /sdk/v1/pulse.js always serves the latest v1 build.
    // A breaking change ships as /sdk/v2/ so existing sites never break.
    return [
      { source: "/sdk/v1/:file", destination: "/sdk/:file" },
      // Browsers ask for /favicon.ico by default
      { source: "/favicon.ico", destination: "/favicon.svg" },
    ];
  },
  async headers() {
    return [
      // Everything except public status pages: no framing at all.
      {
        source: "/((?!status/).*)",
        headers: [
          ...common,
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Content-Security-Policy", value: csp("'none'") },
        ],
      },
      // Public status pages: customers may embed them on their own sites.
      {
        source: "/status/:path*",
        headers: [...common, { key: "Content-Security-Policy", value: csp("*") }],
      },
    ];
  },
};

export default nextConfig;
