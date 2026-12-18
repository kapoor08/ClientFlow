import { beforeAll, afterAll, describe, it, expect } from "vitest";
import { randomUUID } from "node:crypto";
import { eq, inArray, sql } from "drizzle-orm";
import { db } from "@/server/db/client";
import {
  organizations,
  plans,
  subscriptions,
  organizationCurrentSubscriptions,
  auditLogs,
} from "@/db/schema";
import { getAdminPlanChoices } from "@/server/admin/plan-choices";
import { listAdminOrganizations } from "@/server/admin/organizations";
import { listAdminSubscriptions } from "@/server/admin/billing";
const prefix = `po025_${randomUUID().replaceAll("-", "").slice(0, 12)}`;
const id = (suffix: string) => `${prefix}_${suffix}`;
const at = new Date("2020-01-01T00:00:00Z");
const orgIds = Array.from({ length: 34 }, (_, i) => id(`org_${i}`));
beforeAll(async () => {
  await db.insert(plans).values([
    {
      id: id("custom"),
      code: id("custom_code"),
      name: "Shared name",
      displayOrder: 7,
      stripeProductId: "prod_po025_private_provider_marker",
    },
    { id: id("other"), code: id("other_code"), name: "Shared name", displayOrder: 7 },
    {
      id: id("retired"),
      code: id("retired_code"),
      name: "Former offer",
      isActive: false,
      displayOrder: 8,
    },
    {
      id: id("unused"),
      code: id("unused_code"),
      name: "Unused retired offer",
      isActive: false,
      displayOrder: 9,
    },
    { id: id("free"), code: "free", name: "Free", monthlyPriceCents: 0 },
  ]);
  await db.insert(organizations).values(
    orgIds.map((org, i) => ({
      id: org,
      name: `${prefix} workspace ${i}`,
      slug: org,
      createdAt: new Date(at.getTime() + i * 1000),
      ...(i === 31 ? { deletedAt: at, status: "deleted", isActive: false } : {}),
    })),
  );
  const rows = Array.from({ length: 30 }, (_, i) => ({
    id: id(`sub_${i}`),
    organizationId: orgIds[i],
    planId: id(i < 12 ? "custom" : i < 20 ? "retired" : "other"),
    status: i === 1 ? "canceled" : "active",
  }));
  rows.push(
    { id: id("sub_31"), organizationId: orgIds[31], planId: id("custom"), status: "active" },
    { id: id("sub_32"), organizationId: orgIds[32], planId: id("other"), status: "active" },
    { id: id("sub_33"), organizationId: orgIds[33], planId: id("free"), status: "active" },
  );
  await db.insert(subscriptions).values(rows);
  await db.insert(organizationCurrentSubscriptions).values(
    rows.map((row) => ({
      id: `${row.id}_pointer`,
      organizationId: row.organizationId,
      subscriptionId: row.id,
    })),
  );
  await db.insert(subscriptions).values({
    id: id("historical"),
    organizationId: orgIds[32],
    planId: id("custom"),
    status: "canceled",
  });
});
afterAll(async () => {
  await db.delete(auditLogs).where(inArray(auditLogs.organizationId, orgIds));
  await db.delete(organizations).where(inArray(organizations.id, orgIds));
  await db.delete(plans).where(sql`${plans.id} LIKE ${`${prefix}%`}`);
});
describe("catalog-backed plan choices and full-dataset filters", () => {
  it("uses custom codes for filtering and active database IDs for assignment", async () => {
    const choices = await getAdminPlanChoices();
    expect(choices.filters).toContainEqual({
      value: id("custom_code"),
      label: `Shared name (${id("custom_code")})`,
    });
    expect(choices.assignments).toContainEqual({
      value: id("custom"),
      label: `Shared name (${id("custom_code")})`,
    });
    expect(choices.filters.some((option) => option.value === id("custom"))).toBe(false);
    expect(choices.assignments.some((option) => option.value === id("custom_code"))).toBe(false);
  });
  it("keeps all retired catalog entries filterable, including subscribed and unused rows", async () => {
    const choices = await getAdminPlanChoices();
    for (const key of ["retired", "unused"]) {
      expect(choices.filters.find((option) => option.value === id(`${key}_code`))?.label).toContain(
        "Retired",
      );
      expect(choices.assignments.some((option) => option.value === id(key))).toBe(false);
    }
    expect((await listAdminOrganizations({ plan: id("retired_code") })).pagination.total).toBe(8);
    expect((await listAdminSubscriptions({ plan: id("retired_code") })).pagination.total).toBe(8);
  });
  it("exposes only value/label pairs, distinguishing duplicate names without provider metadata", async () => {
    const choices = await getAdminPlanChoices();
    for (const option of [...choices.filters, ...choices.assignments])
      expect(Object.keys(option).sort()).toEqual(["label", "value"]);
    expect(JSON.stringify(choices)).not.toContain("po025_private_provider_marker");
    expect(choices.filters.find((option) => option.value === id("custom_code"))?.label).not.toBe(
      choices.filters.find((option) => option.value === id("other_code"))?.label,
    );
  });
  it("filters before organization count and offset, with no gaps across pages", async () => {
    const first = await listAdminOrganizations({ plan: id("custom_code"), pageSize: 5, page: 1 });
    const second = await listAdminOrganizations({ plan: id("custom_code"), pageSize: 5, page: 2 });
    const third = await listAdminOrganizations({ plan: id("custom_code"), pageSize: 5, page: 3 });
    expect(first.pagination).toMatchObject({ total: 12, pageCount: 3 });
    expect([first.data.length, second.data.length, third.data.length]).toEqual([5, 5, 2]);
    expect(new Set([...first.data, ...second.data, ...third.data].map((row) => row.id)).size).toBe(
      12,
    );
    expect(first.data.every((row) => row.planCode === id("custom_code"))).toBe(true);
    const billingPages = await Promise.all(
      [1, 2, 3].map((page) =>
        listAdminSubscriptions({ plan: id("custom_code"), pageSize: 5, page }),
      ),
    );
    expect(billingPages.map((page) => page.data.length)).toEqual([5, 5, 2]);
    expect(new Set(billingPages.flatMap((page) => page.data.map((row) => row.id))).size).toBe(12);
  });
  it("correlates current subscriptions, excludes deleted organizations and ignores historical plan assignments", async () => {
    const result = await listAdminOrganizations({ plan: id("custom_code"), pageSize: 100 });
    expect(result.data.some((row) => [orgIds[30], orgIds[31], orgIds[32]].includes(row.id))).toBe(
      false,
    );
    const billing = await listAdminSubscriptions({ plan: id("custom_code"), pageSize: 100 });
    expect(billing.pagination.total).toBe(12);
    expect(billing.data.map((row) => row.organizationId).sort()).toEqual(
      result.data.map((row) => row.id).sort(),
    );
    expect((await listAdminOrganizations({ plan: "free" })).data.map((row) => row.id)).toEqual([
      orgIds[33],
    ]);
  });
  it("combines search/status with plan filtering and gives unknown codes zero matching totals", async () => {
    expect(
      (await listAdminOrganizations({ query: `${prefix} workspace 1`, plan: id("custom_code") }))
        .pagination.total,
    ).toBe(3);
    expect(
      (await listAdminSubscriptions({ plan: id("custom_code"), status: "canceled" })).pagination
        .total,
    ).toBe(1);
    for (const plan of [id("missing"), "' OR 1=1 --", id("unused_code")]) {
      expect((await listAdminOrganizations({ plan })).pagination.total).toBe(0);
      expect((await listAdminSubscriptions({ plan })).pagination.total).toBe(0);
    }
  });
  it("refreshes renamed and retired plan labels from the catalog without stale static choices", async () => {
    await db
      .update(plans)
      .set({ name: "Renamed offer", isActive: false })
      .where(eq(plans.id, id("custom")));
    try {
      const choices = await getAdminPlanChoices();
      expect(choices.filters.find((option) => option.value === id("custom_code"))?.label).toBe(
        `Renamed offer (${id("custom_code")}) — Retired`,
      );
      expect(choices.assignments.some((option) => option.value === id("custom"))).toBe(false);
      expect((await listAdminOrganizations({ plan: id("custom_code") })).pagination.total).toBe(12);
    } finally {
      await db
        .update(plans)
        .set({ name: "Shared name", isActive: true })
        .where(eq(plans.id, id("custom")));
    }
  });
});
