import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  async rewrites() {
    // Versioned SDK URLs: /sdk/v1/pulse.js always serves the latest v1 build.
    // A breaking change ships as /sdk/v2/ so existing sites never break.
    return [{ source: "/sdk/v1/:file", destination: "/sdk/:file" }];
  },
};

export default nextConfig;
