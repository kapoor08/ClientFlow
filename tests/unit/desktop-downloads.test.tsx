import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import DesktopDownloadCard from "../../components/desktop/DesktopDownloadCard";
import { desktopConfig } from "../../config/desktop";
const track = vi.hoisted(() => vi.fn());
vi.mock("@/lib/analytics/client", () => ({ captureClientEvent: track }));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  track.mockClear();
});
describe("CF-078 architecture-specific desktop downloads", () => {
  it.each(["MacIntel", "MacARM"])(
    "offers explicit Apple Silicon and Intel choices for %s without guessing architecture",
    async (platform) => {
      vi.spyOn(navigator, "platform", "get").mockReturnValue(platform);
      render(<DesktopDownloadCard />);
      const silicon = await screen.findByRole("link", {
        name: "Download for macOS — Apple Silicon",
      });
      expect(silicon).toHaveAttribute("href", desktopConfig.downloads.mac.arm64);
      expect(screen.getByRole("link", { name: "Download for macOS — Intel" })).toHaveAttribute(
        "href",
        desktopConfig.downloads.mac.x64,
      );
      silicon.addEventListener("click", (event) => event.preventDefault());
      await userEvent.setup().click(silicon);
      expect(track).toHaveBeenCalledWith("desktop_download_clicked", {
        os: "mac",
        arch: "arm64",
        source: "primary",
      });
    },
  );
  it.each([
    ["Win32", "Windows (x64)", desktopConfig.downloads.win.x64],
    ["Linux x86_64", "Linux (x64)", desktopConfig.downloads.linux.x64],
  ])(
    "links %s to its supported build while retaining both Mac alternatives",
    async (platform, label, url) => {
      vi.spyOn(navigator, "platform", "get").mockReturnValue(platform);
      vi.spyOn(navigator, "userAgent", "get").mockReturnValue("");
      render(<DesktopDownloadCard />);
      expect(await screen.findByRole("link", { name: `Download for ${label}` })).toHaveAttribute(
        "href",
        url,
      );
      expect(screen.getByRole("link", { name: "macOS — Apple Silicon" })).toHaveAttribute(
        "href",
        desktopConfig.downloads.mac.arm64,
      );
      expect(screen.getByRole("link", { name: "macOS — Intel" })).toHaveAttribute(
        "href",
        desktopConfig.downloads.mac.x64,
      );
    },
  );
  it("keeps every architecture accessible when the platform is unknown", () => {
    vi.spyOn(navigator, "platform", "get").mockReturnValue("");
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue("");
    render(<DesktopDownloadCard />);
    expect(screen.getByRole("link", { name: "Download ClientFlow Desktop" })).toHaveAttribute(
      "href",
      desktopConfig.releasesUrl,
    );
    expect(screen.getByRole("link", { name: "macOS — Apple Silicon" })).toHaveAttribute(
      "href",
      desktopConfig.downloads.mac.arm64,
    );
    expect(screen.getByRole("link", { name: "macOS — Intel" })).toHaveAttribute(
      "href",
      desktopConfig.downloads.mac.x64,
    );
  });
});
