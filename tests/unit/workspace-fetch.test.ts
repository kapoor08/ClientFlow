import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
const fetchMock = vi.fn();
beforeEach(() => {
  vi.resetModules();
  vi.stubGlobal("fetch", fetchMock);
  fetchMock.mockReset().mockResolvedValue(new Response("{}"));
  document.head.innerHTML = '<meta name="clientflow-workspace" content="org-a">';
});
afterEach(() => {
  vi.unstubAllGlobals();
  document.head.innerHTML = "";
});
describe("CF-051 document-bound transport", () => {
  it("binds EventSource/navigation URLs without leaking organization hints off-origin", async () => {
    const { workspaceUrl } = await import("@/core/infrastructure/workspace-fetch");
    expect(new URL(workspaceUrl("/api/notifications/stream")).searchParams.get("_workspace")).toBe(
      "org-a",
    );
    expect(workspaceUrl("https://external.example/api/events")).toBe(
      "https://external.example/api/events",
    );
  });
  it("keeps an immutable document tenant across metadata changes and delayed requests", async () => {
    const { workspaceFetch } = await import("@/core/infrastructure/workspace-fetch");
    await workspaceFetch("/api/clients", { method: "POST" });
    document.querySelector("meta")!.setAttribute("content", "org-b");
    await workspaceFetch("/api/projects", { method: "PATCH" });
    for (const [, options] of fetchMock.mock.calls)
      expect(options.headers.get("X-ClientFlow-Workspace")).toBe("org-a");
  });
  it("preserves request/init headers and rejects caller attempts to substitute a tenant", async () => {
    const { workspaceFetch } = await import("@/core/infrastructure/workspace-fetch");
    const request = new Request(`${window.location.origin}/api/files`, {
      headers: { "X-Test": "request", "X-ClientFlow-Workspace": "foreign" },
    });
    await workspaceFetch(request, {
      headers: { "X-Other": "init" },
      method: "POST",
      body: "payload",
    });
    expect(Object.fromEntries(fetchMock.mock.calls[0][1].headers)).toMatchObject({
      "x-test": "request",
      "x-other": "init",
      "x-clientflow-workspace": "org-a",
    });
    expect(fetchMock.mock.calls[0][1].body).toBe("payload");
  });
  it.each([
    "https://external.example/api/files",
    "/api/v1/clients",
    "/api/admin/users",
    "/api/auth/sign-out",
    "/api/org/switch",
  ])("does not attach tenant headers to %s", async (url) => {
    const { workspaceFetch } = await import("@/core/infrastructure/workspace-fetch");
    await workspaceFetch(url, { method: "POST" });
    expect(fetchMock.mock.calls[0][1]).toEqual({ method: "POST" });
  });
  it("binds server actions to the original document across awaits", async () => {
    const { bindWorkspaceAction, getDocumentWorkspaceId } =
      await import("@/core/infrastructure/workspace-fetch");
    const action = vi.fn(async (value: string, org?: string) => {
      expect(value).toBe("value");
      expect(org).toBe("org-a");
      return "ok";
    });
    const bound = bindWorkspaceAction(action);
    getDocumentWorkspaceId();
    document.querySelector("meta")!.setAttribute("content", "org-b");
    expect(await bound("value")).toBe("ok");
    expect(action).toHaveBeenCalledWith("value", "org-a");
  });
});
