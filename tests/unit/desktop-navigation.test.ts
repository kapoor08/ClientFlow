// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import type { HandlerDetails, WebContents } from "electron";
import { createDesktopNavigationPolicy } from "../../desktop/navigation-policy";
import { installNavigationGuards } from "../../desktop/navigation-guards";
import { createExternalOpener } from "../../desktop/external-open";
const production = createDesktopNavigationPolicy(false);
const development = createDesktopNavigationPolicy(true);
const untrusted = [
  "https://client-flow.in.evil.test/dashboard",
  "https://client-flow.in@evil.test/",
  "https://evil.test/?next=https://client-flow.in",
  "https://client-flow.in:444/",
  "http://client-flow.in/",
  "https://client-flow.in./",
  "https://www.client-flow.in/",
  "https://user:password@client-flow.in/",
  "https://@client-flow.in/",
  "https://client-flow.in%2eevil.test/",
  "https://client-flow.in\\@evil.test/",
  "https://client-flow.in\t.evil.test/",
  " https://client-flow.in/",
  "https://client-flow.in/ ",
  "file:///etc/passwd",
  "javascript:alert(1)",
  "data:text/html,content",
  "about:blank",
  "blob:https://client-flow.in/id",
  "clientflow://auth?token=secret",
  "mailto:user@example.test",
  "https://[broken/",
  "https:client-flow.in",
  "//client-flow.in/",
  "/dashboard",
  "",
];
function harness(dev = false) {
  type Details = { url: string; isMainFrame: boolean; preventDefault: ReturnType<typeof vi.fn> };
  const handlers = new Map<string, (event: Details) => void>();
  const contents = {
    on: vi.fn((event: string, handler: (event: Details) => void) => {
      handlers.set(event, handler);
    }),
    setWindowOpenHandler: vi.fn(),
    loadURL: vi.fn().mockResolvedValue(undefined),
  };
  const external = vi.fn().mockResolvedValue(undefined);
  installNavigationGuards(
    contents as unknown as WebContents,
    createDesktopNavigationPolicy(dev),
    createExternalOpener({
      policy: createDesktopNavigationPolicy(dev),
      canOpen: () => true,
      confirm: async () => true,
      open: external,
    }),
  );
  return {
    contents,
    external,
    navigate(name: string, url: string, isMainFrame = true) {
      const event = { url, isMainFrame, preventDefault: vi.fn() };
      handlers.get(name)!(event);
      return event;
    },
    popup(url: string) {
      return contents.setWindowOpenHandler.mock.calls[0][0]({ url } as HandlerDetails);
    },
  };
}
describe("CF-076 exact desktop origins", () => {
  it.each([
    "https://client-flow.in/",
    "https://client-flow.in/dashboard?next=https://evil.test#section",
    "https://CLIENT-FLOW.IN:443/dashboard",
  ])("accepts only the canonical production origin: %s", (value) => {
    expect(production.trustedURL(value)).toBe(new URL(value).href);
  });
  it.each(untrusted)("rejects lookalikes, credentials, ports or non-web URLs: %s", (value) => {
    expect(production.trustedURL(value)).toBeNull();
  });
  it("limits development trust to the exact localhost scheme and port", () => {
    expect(development.trustedURL("http://localhost:3000/dashboard")).toBe(
      "http://localhost:3000/dashboard",
    );
    for (const value of [
      "http://localhost:30001/",
      "http://localhost:3000.evil.test/",
      "http://localhost.evil.test:3000/",
      "http://127.0.0.1:3000/",
      "https://localhost:3000/",
      "http://localhost:3001/",
      "http://user@localhost:3000/",
      "https://client-flow.in/",
    ])
      expect(development.trustedURL(value)).toBeNull();
    expect(production.trustedURL("http://localhost:3000/")).toBeNull();
  });
  it.each(["//evil.test", "/\\evil.test", "https://evil.test", "/\n/evil.test", ""])(
    "keeps programmatic paths on the configured origin: %s",
    (value) => {
      expect(production.internalURL(value)).toBe("https://client-flow.in/");
    },
  );
  it("preserves internal paths including the auth exchange without changing origin", () => {
    expect(production.internalURL("/desktop/exchange?token=abc&nonce=def")).toBe(
      "https://client-flow.in/desktop/exchange?token=abc&nonce=def",
    );
  });
});
describe("CF-076 real navigation guard wiring", () => {
  it.each(["will-navigate", "will-redirect"])(
    "allows trusted %s and blocks lookalikes at every redirect hop",
    async (name) => {
      const h = harness();
      expect(
        h.navigate(name, "https://client-flow.in/auth/return").preventDefault,
      ).not.toHaveBeenCalled();
      for (const url of untrusted)
        expect(h.navigate(name, url).preventDefault).toHaveBeenCalledOnce();
      expect(h.contents.loadURL).not.toHaveBeenCalled();
    },
  );
  it("denies every popup and reuses the secured window only for exact-origin destinations", () => {
    const h = harness();
    expect(h.popup("https://client-flow.in/api/invoices/example/pdf")).toEqual({ action: "deny" });
    expect(h.contents.loadURL).toHaveBeenCalledExactlyOnceWith(
      "https://client-flow.in/api/invoices/example/pdf",
    );
    h.contents.loadURL.mockClear();
    for (const url of untrusted) expect(h.popup(url)).toEqual({ action: "deny" });
    expect(h.contents.loadURL).not.toHaveBeenCalled();
  });
  it.each(["will-navigate", "will-redirect", "popup"])(
    "hands off ordinary external HTTPS only outside Electron for %s",
    async (name) => {
      const h = harness();
      const url = "https://accounts.google.com/o/oauth2/auth?state=example";
      if (name === "popup") h.popup(url);
      else h.navigate(name, url);
      await Promise.resolve();
      expect(h.external).toHaveBeenCalledExactlyOnceWith(url);
      expect(h.contents.loadURL).not.toHaveBeenCalled();
    },
  );
  it.each([
    "javascript:alert(1)",
    "file:///C:/secret",
    "clientflow://auth",
    "mailto:user@example.test",
    "https://user:password@client-flow.in/",
  ])("never hands forbidden URLs to the OS: %s", (url) => {
    const h = harness();
    h.navigate("will-navigate", url);
    h.navigate("will-redirect", url);
    h.popup(url);
    expect(h.external).not.toHaveBeenCalled();
  });
  it("does not hand off subframe redirects or interfere with challenge/payment frames", () => {
    const h = harness();
    expect(
      h.navigate("will-redirect", "https://challenges.cloudflare.com/frame", false).preventDefault,
    ).not.toHaveBeenCalled();
    expect(h.external).not.toHaveBeenCalled();
  });
  it("uses development origin rules in navigation and popup handlers", () => {
    const h = harness(true);
    expect(
      h.navigate("will-navigate", "http://localhost:3000/dashboard").preventDefault,
    ).not.toHaveBeenCalled();
    expect(
      h.navigate("will-redirect", "http://localhost:30001/dashboard").preventDefault,
    ).toHaveBeenCalledOnce();
    expect(h.popup("http://localhost:3000/dashboard")).toEqual({ action: "deny" });
    expect(h.contents.loadURL).toHaveBeenCalledExactlyOnceWith("http://localhost:3000/dashboard");
  });
  it("consumes browser/window-load failures without logging URLs or leaking rejections", async () => {
    const h = harness();
    h.external.mockRejectedValue(new Error("private URL"));
    h.contents.loadURL.mockRejectedValue(new Error("private URL"));
    h.navigate("will-navigate", "https://external.example/");
    h.popup("https://client-flow.in/dashboard");
    await Promise.resolve();
    expect(h.external).toHaveBeenCalledOnce();
  });
});
