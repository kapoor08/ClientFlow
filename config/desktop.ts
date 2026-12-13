import artifacts from "@/shared/desktop-artifacts.json";

/**
 * Single source of truth for the desktop installer URLs.
 *
 * The desktop installers are produced by `npm run desktop:package:*` and
 * published to GitHub Releases. The marketing page links directly to the
 * "latest" download paths so we never have to bump version numbers in the
 * UI when a new release ships.
 *
 * Override the repo via NEXT_PUBLIC_DESKTOP_RELEASE_REPO if you need to
 * point at a different repository (e.g. a private release mirror).
 */
const REPO = process.env.NEXT_PUBLIC_DESKTOP_RELEASE_REPO || "kapoor08/ClientFlow";

const RELEASES_BASE = `https://github.com/${REPO}/releases`;

export const desktopConfig = {
  repo: REPO,
  releasesUrl: RELEASES_BASE,
  latestUrl: `${RELEASES_BASE}/latest`,
  /**
   * GitHub addresses release assets by their exact uploaded filename. These
   * paths require matching architecture-specific assets in the latest release;
   * GitHub does not strip version or architecture suffixes automatically.
   */
  downloads: {
    win: { x64: `${RELEASES_BASE}/latest/download/${artifacts.win.x64}` },
    mac: {
      x64: `${RELEASES_BASE}/latest/download/${artifacts.mac.x64}`,
      arm64: `${RELEASES_BASE}/latest/download/${artifacts.mac.arm64}`,
    },
    linux: { x64: `${RELEASES_BASE}/latest/download/${artifacts.linux.x64}` },
  },
} as const;

export type DesktopOS = "win" | "mac" | "linux";
export type DesktopArch = "x64" | "arm64";

export const desktopInstallers = [
  { os: "win", arch: "x64", label: "Windows (x64)", url: desktopConfig.downloads.win.x64 },
  {
    os: "mac",
    arch: "arm64",
    label: "macOS — Apple Silicon",
    url: desktopConfig.downloads.mac.arm64,
  },
  { os: "mac", arch: "x64", label: "macOS — Intel", url: desktopConfig.downloads.mac.x64 },
  { os: "linux", arch: "x64", label: "Linux (x64)", url: desktopConfig.downloads.linux.x64 },
] as const;

export const osLabels: Record<DesktopOS, string> = {
  win: "Windows",
  mac: "macOS",
  linux: "Linux",
};
