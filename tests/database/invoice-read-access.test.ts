import { beforeAll, afterAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { eq, inArray, sql } from "drizzle-orm";
import { db } from "@/server/db/client";
import { user } from "@/db/auth-schema";
import { organizations, organizationMemberships, roles } from "@/db/schemas/access";
import { clients } from "@/db/schemas/work";
import {
  invoices,
  plans,
  subscriptions,
  organizationCurrentSubscriptions,
} from "@/db/schemas/billing";
import { runWithWorkspaceActor } from "@/server/auth/workspace-scope";
import {
  listInvoicesForUser,
  getInvoiceForUser,
  getInvoicePDFDataForUser,
  createInvoiceForUser,
} from "@/server/invoices";
import { listClientsForUser } from "@/server/clients";
import { getPortalInvoicesForUser } from "@/server/client-portal";
import { parseInvoiceListQuery } from "@/schemas/invoice-list";
import { toInvoiceListResponse } from "@/server/invoices/transport";

const prefix = randomUUID();
const id = (name: string) => `${prefix}-${name}`;
const portal = { "portal-invoices": { visible: true } };
const roleIds = new Map<string, string>();
const as = <T>(actor: string, operation: () => Promise<T>) =>
  runWithWorkspaceActor({ userId: id(actor), organizationId: id("org") }, operation);
beforeAll(async () => {
  await db.insert(organizations).values([
    { id: id("org"), name: "Invoice workspace", slug: id("org") },
    { id: id("foreign"), name: "Other workspace", slug: id("foreign") },
  ]);
  await db
    .insert(plans)
    .values({ id: id("plan"), code: "professional", name: "Fixture plan" })
    .onConflictDoNothing({ target: plans.code });
  const [plan] = await db
    .select({ id: plans.id })
    .from(plans)
    .where(eq(plans.code, "professional"));
  await db.insert(subscriptions).values({
    id: id("subscription"),
    organizationId: id("org"),
    planId: plan.id,
    status: "active",
  });
  await db
    .insert(organizationCurrentSubscriptions)
    .values({ id: id("current"), organizationId: id("org"), subscriptionId: id("subscription") });
  await db
    .insert(roles)
    .values(
      ["owner", "admin", "manager", "member", "client", "unknown"].map((key) => ({
        id: id(`role-${key}`),
        key,
        scope: "organization",
        name: key,
      })),
    )
    .onConflictDoNothing({ target: [roles.scope, roles.key] });
  for (const role of await db
    .select({ id: roles.id, key: roles.key })
    .from(roles)
    .where(eq(roles.scope, "organization")))
    roleIds.set(role.key, role.id);
  const actors = [
    "owner",
    "admin",
    "manager",
    "member",
    "a",
    "b",
    "hidden",
    "unverified",
    "unlinked",
    "ambiguous",
    "unknown",
  ];
  await db.insert(user).values(
    actors.map((name) => ({
      id: id(name),
      name,
      email: `${id(name)}@example.invalid`,
      emailVerified: name !== "unverified",
    })),
  );
  await db.insert(organizationMemberships).values(
    actors.map((name) => ({
      id: id(`membership-${name}`),
      organizationId: id("org"),
      userId: id(name),
      roleId: roleIds.get(
        ["owner", "admin", "manager", "member", "unknown"].includes(name) ? name : "client",
      )!,
      status: "active",
      permissionOverrides: name === "hidden" ? null : portal,
    })),
  );
  await db.insert(clients).values(
    ["a", "b", "hidden", "unverified", "ambiguous", "duplicate"].map((name) => ({
      id: id(`client-${name}`),
      organizationId: id("org"),
      name,
      contactEmail: `${id(name === "duplicate" ? "ambiguous" : name)}@example.invalid`,
      contactPhone: name === "b" ? "private-b-phone" : "own-phone",
      status: "active",
    })),
  );
  await db.insert(clients).values({
    id: id("client-foreign"),
    organizationId: id("foreign"),
    name: "Foreign",
    status: "active",
  });
  await db.insert(invoices).values(
    ["a", "b", "hidden", "unverified", "ambiguous", "foreign"].map((name) => ({
      id: id(`invoice-${name}`),
      organizationId: id(name === "foreign" ? "foreign" : "org"),
      clientId: id(`client-${name}`),
      number: name,
      status: "draft",
      isManual: false,
      amountDueCents: 100,
      currencyCode: "USD",
    })),
  );
});
afterAll(async () => {
  // Roles and plan codes are global unique keys shared by serialized test files.
  // Remove only metadata this fixture created; preserve reused existing rows.
  await db
    .delete(organizationMemberships)
    .where(eq(organizationMemberships.organizationId, id("org")));
  await db
    .delete(organizationCurrentSubscriptions)
    .where(eq(organizationCurrentSubscriptions.organizationId, id("org")));
  await db.delete(subscriptions).where(eq(subscriptions.id, id("subscription")));
  await db.delete(roles).where(
    inArray(
      roles.id,
      ["owner", "admin", "manager", "member", "client", "unknown"].map((key) => id(`role-${key}`)),
    ),
  );
  await db.delete(plans).where(eq(plans.id, id("plan")));
});

describe("CF-099 invoice confidentiality on the real application database", () => {
  it("CF-102 finds a client beyond 200 through scoped paging/search and revalidates invoice creation", async () => {
    const ids = Array.from({ length: 205 }, (_, index) =>
      id(`picker-${String(index).padStart(3, "0")}`),
    );
    const query = `CF102 ${prefix}`;
    const extra = [id("picker-deleted"), id("picker-foreign")];
    let invoiceId: string | undefined;
    await db.insert(clients).values([
      ...ids.map((clientId, index) => ({
        id: clientId,
        organizationId: id("org"),
        name: `${query} Client ${String(index).padStart(3, "0")}`,
        status: "active" as const,
      })),
      {
        id: extra[0],
        organizationId: id("org"),
        name: `${query} Deleted`,
        status: "active",
        deletedAt: new Date(),
      },
      { id: extra[1], organizationId: id("foreign"), name: `${query} Foreign`, status: "active" },
    ]);
    try {
      await as("owner", async () => {
        const first = await listClientsForUser(id("owner"), {
          query,
          page: 1,
          pageSize: 200,
          sort: "name",
          order: "asc",
        });
        expect(first.pagination.total).toBe(205);
        expect(first.clients.map((client) => client.id)).not.toContain(ids[204]);
        const last = await listClientsForUser(id("owner"), {
          query,
          page: 11,
          pageSize: 20,
          sort: "name",
          order: "asc",
        });
        expect(last.clients.map((client) => client.id)).toEqual(ids.slice(200));
        expect(last.pagination).toMatchObject({ page: 11, total: 205, hasNextPage: false });
        const search = await listClientsForUser(id("owner"), {
          query: `${query} Client 204`,
          pageSize: 20,
        });
        expect(search.clients.map((client) => client.id)).toEqual([ids[204]]);
        const input = {
          clientId: ids[204],
          title: "Later client",
          currencyCode: "USD",
          lineItems: [{ description: "Work", quantity: 1, unitPriceCents: 100 }],
        };
        const created = await createInvoiceForUser(id("owner"), input);
        invoiceId = created.invoiceId;
        expect((await getInvoiceForUser(id("owner"), invoiceId))?.clientId).toBe(ids[204]);
        await db.update(clients).set({ deletedAt: new Date() }).where(eq(clients.id, ids[204]));
        for (const target of [ids[204], extra[1]]) {
          await expect(
            createInvoiceForUser(id("owner"), { ...input, clientId: target }),
          ).rejects.toMatchObject({ code: "INVALID_INVOICE_REFERENCE" });
        }
      });
      await expect(
        as("a", () => listClientsForUser(id("a"), { query, pageSize: 20 })),
      ).rejects.toMatchObject({ status: 403 });
    } finally {
      if (invoiceId) await db.delete(invoices).where(eq(invoices.id, invoiceId));
      await db.delete(clients).where(inArray(clients.id, [...ids, ...extra]));
    }
  });
  it("CF-101 traverses three filtered pages with stable ties and correct empty-page totals", async () => {
    const ids = Array.from({ length: 23 }, (_, n) => id(`page-${String(n).padStart(2, "0")}`));
    const stamp = new Date("2026-12-01T12:00:00Z");
    await db.insert(invoices).values(
      ids.map((invoiceId) => ({
        id: invoiceId,
        organizationId: id("org"),
        clientId: id("client-b"),
        title: `CF101 ${prefix}`,
        status: "draft",
        isManual: false,
        amountDueCents: 100,
        currencyCode: "USD",
        createdAt: stamp,
      })),
    );
    try {
      await as("owner", async () => {
        const base = {
          q: `CF101 ${prefix}`,
          clientId: id("client-b"),
          status: "draft",
          sort: "createdAt",
          order: "asc",
          dateFrom: "2026-12-01",
          dateTo: "2026-12-02",
        };
        const read = async (page: number, overrides = {}, actor = "owner") => {
          const params = new URLSearchParams({ ...base, page: String(page), ...overrides });
          const options = parseInvoiceListQuery(params);
          return toInvoiceListResponse(await listInvoicesForUser(id(actor), options), options);
        };
        const pages = await Promise.all([1, 2, 3].map((page) => read(page)));
        expect(pages.map((page) => page.invoices.length)).toEqual([10, 10, 3]);
        expect(pages.flatMap((page) => page.invoices.map((row) => row.id))).toEqual(ids);
        for (const [index, page] of pages.entries()) {
          expect(page.pagination).toEqual({
            page: index + 1,
            pageSize: 10,
            total: 23,
            pageCount: 3,
            hasNextPage: index < 2,
            hasPreviousPage: index > 0,
          });
          expect(page.invoices.every((row) => row.createdAt === stamp.toISOString())).toBe(true);
        }
        const empty = await read(4);
        const fallback = await listInvoicesForUser(id("owner"), {
          query: base.q,
          sort: "__proto__",
          pageSize: 2,
        });
        expect(fallback?.invoices.map((row) => row.id)).toEqual(ids.slice(0, 2));
        expect(empty.invoices).toEqual([]);
        expect(empty.pagination).toMatchObject({
          page: 4,
          total: 23,
          pageCount: 3,
          hasNextPage: false,
        });
        for (const filters of [
          { status: "paid" },
          { clientId: id("client-foreign") },
          { dateFrom: "2026-12-02" },
        ]) {
          const result = await read(1, filters);
          expect(result.invoices).toEqual([]);
          expect(result.pagination.total).toBe(0);
        }
        const other = await as("a", () => read(1, {}, "a"));
        expect(other.invoices).toEqual([]);
        expect(other.pagination.total).toBe(0);
      });
    } finally {
      await db.delete(invoices).where(inArray(invoices.id, ids));
    }
  });
  it.each(["a", "b"])(
    "limits client %s lists, totals, search, detail, portal and PDF contacts",
    async (actor) => {
      await as(actor, async () => {
        const result = await listInvoicesForUser(id(actor));
        expect(result?.invoices.map((row) => row.id)).toEqual([id(`invoice-${actor}`)]);
        expect(result?.pagination.total).toBe(1);
        expect(
          (await listInvoicesForUser(id(actor), { query: actor === "a" ? "b" : "a" }))?.invoices,
        ).toEqual([]);
        expect((await getPortalInvoicesForUser(id(actor)))?.map((row) => row.id)).toEqual([
          id(`invoice-${actor}`),
        ]);
        expect((await getInvoiceForUser(id(actor), id(`invoice-${actor}`)))?.id).toBe(
          id(`invoice-${actor}`),
        );
        expect(
          (await getInvoicePDFDataForUser(id(actor), id(`invoice-${actor}`)))?.invoice
            .clientContactEmail,
        ).toBe(`${id(actor)}@example.invalid`);
        for (const target of [actor === "a" ? "b" : "a", "foreign", "missing"]) {
          expect(await getInvoiceForUser(id(actor), id(`invoice-${target}`))).toBeNull();
          expect(await getInvoicePDFDataForUser(id(actor), id(`invoice-${target}`))).toBeNull();
        }
      });
    },
  );
  it.each(["owner", "admin"])(
    "allows %s whole-workspace reads but rejects foreign invoices",
    async (actor) => {
      await as(actor, async () => {
        expect((await listInvoicesForUser(id(actor)))?.invoices).toHaveLength(5);
        expect(
          (await getInvoicePDFDataForUser(id(actor), id("invoice-b")))?.invoice.clientContactPhone,
        ).toBe("private-b-phone");
        expect(await getInvoiceForUser(id(actor), id("invoice-foreign"))).toBeNull();
        expect(await getInvoicePDFDataForUser(id(actor), id("invoice-foreign"))).toBeNull();
      });
    },
  );
  it.each(["manager", "member", "unknown", "hidden"])(
    "denies %s before returning workspace or contact data",
    async (actor) => {
      for (const read of [
        () => listInvoicesForUser(id(actor)),
        () => getInvoiceForUser(id(actor), id("invoice-a")),
        () => getInvoicePDFDataForUser(id(actor), id("invoice-b")),
      ])
        await expect(as<unknown>(actor, read)).rejects.toMatchObject({ status: 403 });
    },
  );
  it.each(["unverified", "unlinked", "ambiguous"])(
    "returns no invoice or PDF for %s client identity",
    async (actor) => {
      await as(actor, async () => {
        expect((await listInvoicesForUser(id(actor)))?.invoices).toEqual([]);
        expect(await getInvoicePDFDataForUser(id(actor), id("invoice-a"))).toBeNull();
        expect(await getPortalInvoicesForUser(id(actor))).toEqual([]);
      });
    },
  );
  it("rechecks membership overrides and live linkage on later reads", async () => {
    await db
      .update(organizationMemberships)
      .set({ permissionOverrides: { "portal-invoices": { visible: false } } })
      .where(eq(organizationMemberships.id, id("membership-b")));
    await expect(
      as("b", () => getInvoicePDFDataForUser(id("b"), id("invoice-b"))),
    ).rejects.toMatchObject({ status: 403 });
    await db
      .update(clients)
      .set({ deletedAt: new Date() })
      .where(eq(clients.id, id("client-a")));
    expect(await as("a", () => getInvoicePDFDataForUser(id("a"), id("invoice-a")))).toBeNull();
  });
  it("does not retain session settings across pooled HTTP requests", async () => {
    const original = await db.execute<{ pid: number }>(
      sql`select pg_backend_pid() as pid, set_config('clientflow.cf099_probe','private-fixture',false)`,
    );
    const next = await db.execute<{ pid: number; value: string | null }>(
      sql`select pg_backend_pid() as pid, current_setting('clientflow.cf099_probe',true) as value`,
    );
    expect(next.rows[0].pid).toBe(original.rows[0].pid);
    expect(next.rows[0].value ?? "").toBe("");
    await expect(
      db.batch([
        db.execute(sql`select set_config('clientflow.cf099_probe','rollback',true)`),
        db.execute(sql`select 1/0`),
      ]),
    ).rejects.toThrow();
    const after = await db.execute<{ value: string | null }>(
      sql`select current_setting('clientflow.cf099_probe',true) as value`,
    );
    expect(after.rows[0].value ?? "").toBe("");
  });
});
