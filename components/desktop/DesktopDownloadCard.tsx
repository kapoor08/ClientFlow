"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Apple, Download, Monitor } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  desktopConfig,
  desktopInstallers,
  type DesktopOS,
  type DesktopArch,
} from "@/config/desktop";
import { captureClientEvent } from "@/lib/analytics/client";
import { DESKTOP_EVENTS } from "@/lib/analytics/events";

function trackDownload(
  os: DesktopOS | "all",
  source: "primary" | "secondary" | "releases",
  arch?: DesktopArch,
) {
  captureClientEvent(DESKTOP_EVENTS.downloadClicked, { os, source, ...(arch ? { arch } : {}) });
}

function detectOS(): DesktopOS | null {
  if (typeof navigator === "undefined") return null;
  const ua = navigator.userAgent.toLowerCase();
  const platform = (navigator.platform || "").toLowerCase();
  if (platform.includes("mac") || ua.includes("mac os")) return "mac";
  if (platform.includes("win") || ua.includes("windows")) return "win";
  if (platform.includes("linux") || ua.includes("linux")) return "linux";
  return null;
}

const OS_ICON: Record<DesktopOS, React.ComponentType<{ size?: number; className?: string }>> = {
  win: Monitor,
  mac: Apple,
  linux: Monitor,
};

export default function DesktopDownloadCard() {
  const [detected, setDetected] = useState<DesktopOS | null>(null);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- Hydrate the platform CTA from browser-only OS detection after the neutral server placeholder.
    setDetected(detectOS());
  }, []);

  // Render the detected OS as the primary CTA; fall back to a neutral
  // "All downloads" button while detection runs (avoids hydration flicker
  // between server placeholder and client-detected platform).
  // User-agent OS hints cannot reliably identify Apple Silicon vs Intel.
  // Present both Mac architectures instead of silently choosing the wrong DMG.
  const primary = desktopInstallers.filter((item) => item.os === detected);
  const others = desktopInstallers.filter((item) => item.os !== detected);

  return (
    <div className="flex flex-col items-center gap-4">
      {primary.length ? (
        <div className="flex flex-wrap justify-center gap-3">
          {primary.map((item) => (
            <Button key={`${item.os}-${item.arch}`} size="lg" asChild className="rounded-full px-7">
              <Link href={item.url} onClick={() => trackDownload(item.os, "primary", item.arch)}>
                <Download size={16} className="mr-2" />
                Download for {item.label}
              </Link>
            </Button>
          ))}
        </div>
      ) : (
        <Button size="lg" asChild className="rounded-full px-7">
          <Link href={desktopConfig.releasesUrl} onClick={() => trackDownload("all", "primary")}>
            <Download size={16} className="mr-2" />
            Download ClientFlow Desktop
          </Link>
        </Button>
      )}

      <div className="text-muted-foreground flex flex-wrap items-center justify-center gap-2 text-xs">
        {others.map((item) => {
          const Icon = OS_ICON[item.os];
          return (
            <Link
              key={`${item.os}-${item.arch}`}
              href={item.url}
              onClick={() => trackDownload(item.os, "secondary", item.arch)}
              className="border-border hover:bg-muted inline-flex items-center gap-1.5 rounded-full border px-3 py-1 transition-colors"
            >
              <Icon size={12} />
              {item.label}
            </Link>
          );
        })}
        <Link
          href={desktopConfig.releasesUrl}
          onClick={() => trackDownload("all", "releases")}
          className="ml-1 underline-offset-2 hover:underline"
        >
          All releases
        </Link>
      </div>
    </div>
  );
}
