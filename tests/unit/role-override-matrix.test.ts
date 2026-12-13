// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  WORKSPACE_MODULES,
  PORTAL_MODULES,
  resolveRolePermissions,
  resolveMemberEffectivePermissions,
  getVisiblePortalHrefs,
  isNavHrefVisibleForMember,
  isNavHrefVisibleForRole,
  type RolePermissionsConfig,
} from "@/config/role-permissions";
import { resolveModulePermissionsForUser } from "@/server/auth/permissions";
import {
  assertModuleAction,
  moduleActionPermissions,
  omitDeniedModuleRead,
  ModulePermissionDeniedError,
} from "@/server/auth/module-action";
const denied = { visible: false, canCreate: false, canEdit: false, canDelete: false };
const granted = { visible: true, canCreate: true, canEdit: true, canDelete: true };
const bits = ["visible", "canCreate", "canEdit", "canDelete"] as const;

describe("CF-089 role/member override truth table", () => {
  for (const role of ["owner", "admin", "manager", "member", "client", "unknown", null] as const) {
    for (const permissionModule of [...WORKSPACE_MODULES, ...PORTAL_MODULES]) {
      it(`${role ?? "missing"} / ${permissionModule.key}: independent grants, revocation and visibility precedence`, async () => {
        for (let mask = 0; mask < 16; mask++) {
          const base = Object.fromEntries(
            bits.map((bit, index) => [bit, Boolean(mask & (1 << index))]),
          ) as typeof granted;
          for (let pattern = 0; pattern < 81; pattern++) {
            const config = {
              manager: { [permissionModule.key]: base },
              member: { [permissionModule.key]: base },
              client: { [permissionModule.key]: base },
            } as RolePermissionsConfig;
            const override: Partial<typeof granted> = {};
            for (const [index, bit] of bits.entries()) {
              const value = Math.floor(pattern / 3 ** index) % 3;
              if (value) override[bit] = value === 2;
            }
            const actual = await resolveModulePermissionsForUser({
              organizationId: "fixture",
              roleKey: role,
              moduleKey: permissionModule.key,
              roleConfig: config,
              memberOverrides: { [permissionModule.key]: override },
            });
            const expected =
              role === "owner" || role === "admin"
                ? granted
                : !role ||
                    role === "unknown" ||
                    (role === "client" && !permissionModule.key.startsWith("portal-"))
                  ? denied
                  : { ...base, ...override };
            expect(actual).toEqual(expected);
            expect(moduleActionPermissions(actual)).toEqual({
              visible: expected.visible,
              canCreate: expected.visible && expected.canCreate,
              canEdit: expected.visible && expected.canEdit,
              canDelete: expected.visible && expected.canDelete,
            });
          }
        }
      });
    }
  }
  it("gates every action for all sixteen resolved permission masks", () => {
    for (let mask = 0; mask < 16; mask++) {
      const permission = Object.fromEntries(
        bits.map((bit, index) => [bit, Boolean(mask & (1 << index))]),
      ) as typeof granted;
      for (const [action, bit] of [
        ["read", "visible"],
        ["create", "canCreate"],
        ["edit", "canEdit"],
        ["delete", "canDelete"],
        ["restore", "canDelete"],
      ] as const) {
        const call = () => assertModuleAction(permission, "clients", action);
        if (permission.visible && permission[bit]) expect(call).not.toThrow();
        else expect(call).toThrow(ModulePermissionDeniedError);
      }
    }
  });
  it("fills defaults, keeps unknown overrides independent, and respects navigation visibility", () => {
    expect(resolveRolePermissions(undefined)).toEqual(resolveRolePermissions(null));
    expect(resolveMemberEffectivePermissions("member", null, null)).toEqual(
      resolveRolePermissions(null).member,
    );
    expect(
      resolveMemberEffectivePermissions("unknown", null, { extension: { canCreate: true } })
        .extension,
    ).toEqual({ visible: true, canCreate: true, canEdit: false, canDelete: false });
    for (const permissionModule of PORTAL_MODULES) {
      expect(
        getVisiblePortalHrefs(null, { [permissionModule.key]: { visible: false } }).has(
          permissionModule.href,
        ),
      ).toBe(false);
      expect(
        getVisiblePortalHrefs(null, { [permissionModule.key]: { visible: true } }).has(
          permissionModule.href,
        ),
      ).toBe(true);
    }
    for (const role of [null, "owner", "admin", "member", "manager"] as const) {
      expect(isNavHrefVisibleForMember("/dashboard", role, null, null)).toBe(true);
      expect(isNavHrefVisibleForMember("/settings", role, null, null)).toBe(
        !role || role === "owner" || role === "admin",
      );
    }
    expect(
      isNavHrefVisibleForMember("/clients", "member", null, { clients: { visible: false } }),
    ).toBe(false);
    for (const role of [null, "owner", "admin", "manager", "member", "client", "unknown"]) {
      expect(isNavHrefVisibleForRole("/dashboard", role, null)).toBe(true);
      expect(isNavHrefVisibleForRole("/settings", role, null)).toBe(
        !role || role === "owner" || role === "admin",
      );
    }
    expect(isNavHrefVisibleForRole("/clients", "member", null)).toBe(true);
  });
  it("only substitutes expected read denial; mutation and infrastructure failures propagate", async () => {
    expect(await omitDeniedModuleRead(async () => 7, 0)).toBe(7);
    expect(
      await omitDeniedModuleRead(async () => {
        throw new ModulePermissionDeniedError("clients", "read");
      }, 0),
    ).toBe(0);
    for (const error of [new Error("storage"), new ModulePermissionDeniedError("clients", "edit")])
      await expect(
        omitDeniedModuleRead(async () => {
          throw error;
        }, 0),
      ).rejects.toBe(error);
  });
});
