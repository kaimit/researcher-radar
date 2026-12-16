import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  poweredByHeader: false,
  async rewrites() {
    return {
      beforeFiles: [{ source: "/.well-known/security.txt", destination: "/api/security-txt" }],
      afterFiles: [],
      fallback: [],
    };
  },
  async redirects() {
    return [{ source: "/security.txt", destination: "/.well-known/security.txt", permanent: true }];
  },
  // PGlite (local dev database) ships WASM assets that must not be bundled
  serverExternalPackages: ["@electric-sql/pglite"],
};

export default nextConfig;
