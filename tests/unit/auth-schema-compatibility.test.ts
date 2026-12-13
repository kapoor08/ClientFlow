// @vitest-environment node

import { getTableColumns } from "drizzle-orm";
import { twoFactor } from "better-auth/plugins/two-factor";
import { describe, expect, it } from "vitest";
import { twoFactorTable } from "../../db/auth-schema";

describe("Better Auth two-factor schema compatibility", () => {
  it("maps every field required by the installed two-factor plugin", () => {
    const fields = twoFactor().schema.twoFactor.fields;
    const columns = getTableColumns(twoFactorTable);

    for (const field of Object.keys(fields)) {
      expect(columns, `Missing Drizzle mapping for twoFactor.${field}`).toHaveProperty(field);
    }
  });

  it("starts existing accounts unlocked with a zero failure counter", () => {
    const columns = getTableColumns(twoFactorTable);
    expect(columns.failedVerificationCount.default).toBe(0);
    expect(columns.failedVerificationCount.notNull).toBe(true);
    expect(columns.lockedUntil.notNull).toBe(false);
    expect(columns.lockedUntil.default).toBeUndefined();
  });
});
