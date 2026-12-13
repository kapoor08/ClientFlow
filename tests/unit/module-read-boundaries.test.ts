// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`redirect:${url}`);
  },
}));
import { ModulePermissionDeniedError, omitDeniedModuleRead } from "@/server/auth/module-action";
import { readModuleForPage } from "@/server/auth/page-access";
import { SsoRequiredError } from "@/server/security/sso-policy";

describe("CF-011: expected read denials at page/optional boundaries", () => {
  it("redirects denied pages rather than rendering workspace data", async () => {
    await expect(
      readModuleForPage(async () => {
        throw new ModulePermissionDeniedError("projects", "read");
      }),
    ).rejects.toThrow("redirect:/unauthorized");
  });
  it("returns empty optional selectors only for expected read denials", async () => {
    await expect(
      omitDeniedModuleRead(
        async () => {
          throw new ModulePermissionDeniedError("clients", "read");
        },
        { clients: [] },
      ),
    ).resolves.toEqual({ clients: [] });
    await expect(
      omitDeniedModuleRead(async () => ({ clients: ["allowed"] }), { clients: [] }),
    ).resolves.toEqual({ clients: ["allowed"] });
  });
  it.each([
    new Error("Database unavailable"),
    new ModulePermissionDeniedError("projects", "delete"),
    new SsoRequiredError("agency"),
  ])("does not suppress unexpected/authentication/mutation failures: %s", async (error) => {
    await expect(
      omitDeniedModuleRead(async () => {
        throw error;
      }, []),
    ).rejects.toBe(error);
    await expect(
      readModuleForPage(async () => {
        throw error;
      }),
    ).rejects.toBe(error);
  });
});
