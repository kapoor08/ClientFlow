// @vitest-environment node
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import type { IpcMainInvokeEvent, WebContents } from "electron";
import { createExternalOpener, isTrustedDesktopSender } from "../../desktop/external-open";
import { createDesktopNavigationPolicy } from "../../desktop/navigation-policy";
import { installNavigationGuards } from "../../desktop/navigation-guards";
const bad = [
  "mailto:user@example.test",
  "file:///C:/secret",
  "javascript:alert(1)",
  "data:text/html,example",
  "blob:https://client-flow.in/id",
  "clientflow://auth?token=secret",
  "ms-settings:privacy",
  "tel:123",
  "ftp://files.example/",
  "https://user:password@example.test/",
  "https://@example.test/",
  "https://example.test\\@evil.test/",
  "https://example.test\n/",
  " https://example.test/",
  "https://[bad/",
  "https:example.test",
  "//example.test/",
  "/path",
  "",
  null,
  42,
  {},
  "https://example.test/" + "a".repeat(8192),
];
function setup() {
  const confirm = vi.fn().mockResolvedValue(true),
    open = vi.fn().mockResolvedValue(undefined),
    canOpen = vi.fn(() => true);
  const policy = createDesktopNavigationPolicy(false);
  return {
    confirm,
    open,
    canOpen,
    policy,
    request: createExternalOpener({ confirm, open, canOpen, policy }),
  };
}
describe("CF-077 external browser broker", () => {
  it.each(bad)("rejects non-web or malformed input before confirmation: %s", async (url) => {
    const h = setup();
    expect(await h.request(url)).toBe(false);
    expect(h.confirm).not.toHaveBeenCalled();
    expect(h.open).not.toHaveBeenCalled();
  });
  it.each([
    "https://example.test/path?token=private#secret",
    "http://localhost:3000/dashboard",
    "http://example.test:8080/path",
  ])("opens only a confirmed canonical web URL: %s", async (url) => {
    const h = setup();
    expect(await h.request(url)).toBe(true);
    expect(h.confirm).toHaveBeenCalledExactlyOnceWith(new URL(url).origin);
    expect(h.open).toHaveBeenCalledExactlyOnceWith(new URL(url).href);
    expect(JSON.stringify(h.confirm.mock.calls)).not.toMatch(/private|secret|token=/);
  });
  it("does nothing on cancellation and allows a later explicitly approved request", async () => {
    const h = setup();
    h.confirm.mockResolvedValueOnce(false);
    expect(await h.request("https://example.test/")).toBe(false);
    expect(h.open).not.toHaveBeenCalled();
    expect(await h.request("https://other.test/")).toBe(true);
  });
  it("drops overlapping requests rather than queuing prompts or auto-opening more links", async () => {
    const h = setup();
    let finish!: (value: boolean) => void;
    h.confirm.mockImplementationOnce(
      () =>
        new Promise<boolean>((resolve) => {
          finish = resolve;
        }),
    );
    const first = h.request("https://one.test/");
    expect(await h.request("https://two.test/")).toBe(false);
    expect(h.confirm).toHaveBeenCalledOnce();
    expect(h.open).not.toHaveBeenCalled();
    finish(true);
    expect(await first).toBe(true);
    expect(h.open).toHaveBeenCalledExactlyOnceWith("https://one.test/");
  });
  it("revalidates trust after confirmation and fails closed if the window navigated or closed", async () => {
    const h = setup();
    h.confirm.mockImplementation(async () => {
      h.canOpen.mockReturnValue(false);
      return true;
    });
    expect(await h.request("https://example.test/")).toBe(false);
    expect(h.open).not.toHaveBeenCalled();
    expect(await h.request("https://other.test/")).toBe(false);
    expect(h.confirm).toHaveBeenCalledOnce();
  });
  it.each(["confirm", "open", "canOpen"] as const)(
    "contains a %s failure without forwarding exceptions or leaving the broker locked",
    async (name) => {
      const h = setup();
      const output = vi.spyOn(console, "error").mockImplementation(() => {});
      h[name].mockImplementationOnce(() => {
        throw new Error("private-token URL");
      });
      expect(await h.request("https://example.test/")).toBe(false);
      expect(output).not.toHaveBeenCalled();
      expect(await h.request("https://other.test/")).toBe(true);
      output.mockRestore();
    },
  );
  it.each(["will-navigate", "will-redirect", "popup"])(
    "applies identical scheme and confirmation rules to %s",
    async (name) => {
      const h = setup();
      const handlers = new Map<string, (event: unknown) => void>();
      let popup!: (details: { url: string }) => unknown;
      const contents = {
        on: (key: string, callback: (event: unknown) => void) => handlers.set(key, callback),
        setWindowOpenHandler: (callback: typeof popup) => {
          popup = callback;
        },
        loadURL: vi.fn().mockResolvedValue(undefined),
      };
      installNavigationGuards(contents as unknown as WebContents, h.policy, h.request);
      const invoke = (url: string) =>
        name === "popup"
          ? popup({ url })
          : handlers.get(name)!({ url, isMainFrame: true, preventDefault: vi.fn() });
      for (const url of bad.filter((v): v is string => typeof v === "string")) invoke(url);
      expect(h.confirm).not.toHaveBeenCalled();
      expect(h.open).not.toHaveBeenCalled();
      h.confirm.mockResolvedValue(false);
      invoke("https://external.test/");
      await Promise.resolve();
      await Promise.resolve();
      expect(h.confirm).toHaveBeenCalledOnce();
      expect(h.open).not.toHaveBeenCalled();
    },
  );
});
describe("CF-077 IPC identity", () => {
  it.each([
    "valid",
    "other-window",
    "subframe",
    "lookalike",
    "null-frame",
    "destroyed",
    "stale-page",
  ])("checks %s sender identity rather than a supplied URL", (kind) => {
    const frame = { url: "https://client-flow.in/dashboard" };
    const contents = {
      mainFrame: frame,
      getURL: () => (kind === "stale-page" ? "https://evil.test/" : frame.url),
      isDestroyed: () => kind === "destroyed",
    };
    const event = {
      sender: kind === "other-window" ? {} : contents,
      senderFrame: kind === "null-frame" ? null : kind === "subframe" ? { ...frame } : frame,
    };
    if (kind === "lookalike") frame.url = "https://client-flow.in.evil.test/";
    expect(
      isTrustedDesktopSender(
        event as unknown as IpcMainInvokeEvent,
        contents as unknown as WebContents,
        createDesktopNavigationPolicy(false),
      ),
    ).toBe(kind === "valid");
  });
});
it("keeps a single shell adapter, with no shell/preload bypass in the navigation handlers", () => {
  const main = readFileSync("desktop/main.ts", "utf8");
  expect(main.match(/shell\.openExternal\(/g)).toHaveLength(1);
  for (const path of ["desktop/navigation-guards.ts", "desktop/preload.ts"])
    expect(readFileSync(path, "utf8")).not.toContain("shell.openExternal");
});
