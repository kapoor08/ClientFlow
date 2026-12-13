// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ current: vi.fn(), pathname: vi.fn() }));
vi.mock("@/server/auth/session", () => ({ getServerSession: mocks.current }));
vi.mock("@/core/auth", () => ({ authRoutes: { dashboard: "/dashboard" } }));
vi.mock("next/headers", () => ({
  headers: async () => new Headers({ "x-pathname": mocks.pathname() }),
}));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`redirect:${url}`);
  },
}));

import AuthLayout from "@/app/auth/layout";
import { updateSsoConfigSchema } from "@/schemas/api-misc";

describe("SSO enrollment navigation", () => {
  beforeEach(() => {
    mocks.current.mockResolvedValue({ user: { id: "member" } });
  });
  it.each(["/auth/sso", "/auth/sso/enroll"])(
    "allows authenticated enrollment at %s",
    async (pathname) => {
      mocks.pathname.mockReturnValue(pathname);
      await expect(AuthLayout({ children: "enrollment" })).resolves.toBe("enrollment");
    },
  );
  it("still redirects authenticated users away from ordinary sign-in", async () => {
    mocks.pathname.mockReturnValue("/auth/sign-in");
    await expect(AuthLayout({ children: "sign in" })).rejects.toThrow("redirect:/dashboard");
  });
  it("allows unauthenticated users to sign in", async () => {
    mocks.current.mockResolvedValue(null);
    await expect(AuthLayout({ children: "sign in" })).resolves.toBe("sign in");
  });
});

describe("SSO enablement validation", () => {
  const valid = {
    enabled: true,
    discoveryUrl: "https://idp.example/discovery",
    clientId: "client",
    clientSecret: "secret",
  };
  it.each(["discoveryUrl", "clientId", "clientSecret"])("rejects enabling without %s", (key) => {
    expect(updateSsoConfigSchema.safeParse({ ssoConfig: { ...valid, [key]: "" } }).success).toBe(
      false,
    );
  });
  it("accepts a complete provider and permits disabling incomplete legacy settings", () => {
    expect(updateSsoConfigSchema.safeParse({ ssoConfig: valid }).success).toBe(true);
    expect(updateSsoConfigSchema.safeParse({ ssoConfig: { enabled: false } }).success).toBe(true);
    expect(updateSsoConfigSchema.safeParse({ ssoConfig: null }).success).toBe(true);
  });
});
