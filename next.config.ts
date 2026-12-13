import { deploymentSecurityHeaders } from "./config/security-headers";
import bundleAnalyzer from "@next/bundle-analyzer";
import type { NextConfig } from "next";
import { readlinkSync } from "node:fs";

function needsWindowsFilesystemCompatibility() {
  if (process.platform !== "win32") return false;
  try {
    readlinkSync(process.cwd());
    return false;
  } catch (error) {
    // FAT32 reports EISDIR for ordinary directories rather than EINVAL.
    return (error as NodeJS.ErrnoException).code === "EISDIR";
  }
}

/**
 * Bundle analyzer - emits HTML reports under `.next/analyze/` when
 * `ANALYZE=true` is set. Run with `npm run analyze`. Safe in normal builds:
 * the wrapper is a no-op when ANALYZE is unset.
 */
const withBundleAnalyzer = bundleAnalyzer({
  enabled: process.env.ANALYZE === "true",
});

// Compiled into the deployment at build time; changes require a rebuild.
// Middleware replaces the strict baseline CSP with a fresh request nonce.
// Keep feature endpoints aligned with the browser SDK configuration.
const securityHeaders = deploymentSecurityHeaders(process.env);

const nextConfig: NextConfig = {
  serverExternalPackages: ["@react-pdf/renderer"],
  webpack(config, { dev }) {
    if (dev && needsWindowsFilesystemCompatibility()) {
      // Avoid directory-link resolution and disk-cache snapshots on FAT32.
      config.resolve = { ...config.resolve, symlinks: false };
      config.cache = { type: "memory" };
    }
    return config;
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: securityHeaders,
      },
    ];
  },
};

export default withBundleAnalyzer(nextConfig);
