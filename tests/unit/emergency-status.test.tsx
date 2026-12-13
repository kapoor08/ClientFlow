import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { emergencyStatusUrl } from "@/config/emergency-status";
afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
  vi.resetModules();
});
describe("CF-094 independent emergency communication", () => {
  it("rejects unsafe and same-service public links", () => {
    for (const value of [
      "javascript:alert(1)",
      "http://status.example.com",
      "https://127.0.0.1",
      "https://status.internal",
      "https://user:secret@status.example.com",
      "https://status.example.com/?token=private",
      "https://status.example.com/#private",
    ])
      expect(emergencyStatusUrl(value)).toBeNull();
    expect(
      emergencyStatusUrl("https://www.application.example.com/emergency", [
        "https://application.example.com",
      ]),
    ).toBeNull();
    expect(
      emergencyStatusUrl("https://communication.example.net/emergency/", [
        "https://application.example.com",
      ]),
    ).toBe("https://communication.example.net/emergency/");
  });
  it("shows a safe external link, conceals error details and uses the installed Next retry contract", async () => {
    vi.stubEnv("NEXT_PUBLIC_EMERGENCY_STATUS_URL", "https://communication.example.net/");
    const { default: StatusError } = await import("@/app/status/error");
    const retry = vi.fn();
    render(<StatusError error={new Error("private database failure token")} retry={retry} />);
    expect(screen.getByRole("link", { name: "Independent emergency updates" })).toHaveAttribute(
      "href",
      "https://communication.example.net/",
    );
    expect(screen.queryByText(/private database/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Try loading status again" }));
    expect(retry).toHaveBeenCalledOnce();
  });
  it("does not invent an independent host when none is configured", async () => {
    vi.stubEnv("NEXT_PUBLIC_EMERGENCY_STATUS_URL", "");
    const { default: StatusError } = await import("@/app/status/error");
    render(<StatusError error={null} retry={() => {}} />);
    expect(
      screen.getByRole("heading", { name: "Status information is unavailable" }),
    ).toBeVisible();
    expect(screen.queryByRole("link")).toBeNull();
  });
  it("provides a standalone unknown-state page without runtime/app/third-party dependencies", () => {
    const html = readFileSync("emergency-status/index.html", "utf8");
    expect(html).toContain('data-clientflow-emergency="1"');
    expect(html).toContain("Service status: not verified");
    expect(html).toContain('<html lang="en">');
    expect(html).not.toMatch(/<script|<iframe|<form|@import|url\(/i);
    expect(html).not.toContain("/api/");
  });
});
