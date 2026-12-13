// @vitest-environment node
import { describe, expect, it } from "vitest";
import { pgTable, text, timestamp, PgDialect } from "drizzle-orm/pg-core";
import { historyWindow } from "@/server/db/history-pagination";
import {
  parseHistoryPagination,
  parseHistorySearchParams,
  historyPaginationSchema,
} from "@/schemas/history-pagination";

const table = pgTable("history_fixture", {
  id: text("id").notNull(),
  createdAt: timestamp("created_at").notNull(),
});
const scope = ["comments", "org-a", "task-a"];
const columns = { at: table.createdAt, id: table.id, createdAt: table.createdAt };
const at = "2026-01-01T00:00:00.123456",
  snapshot = "2026-12-01T00:00:00.123456";
const row = (id: string) => ({ id, body: "Visible", __cursorAt: at, __snapshotAt: snapshot });
const first = () =>
  historyWindow(scope, columns, { limit: 2 }).page([row("c"), row("b"), row("a")]);
describe("CF-055 cursor validation and position fidelity", () => {
  it("returns a bounded window with no private metadata and a precise continuation", () => {
    const page = first();
    expect(page.items).toEqual([
      { id: "c", body: "Visible" },
      { id: "b", body: "Visible" },
    ]);
    expect(page.pageInfo.hasMore).toBe(true);
    const token = JSON.parse(Buffer.from(page.pageInfo.nextCursor!, "base64url").toString("utf8"));
    expect(token).toMatchObject({ at, id: "b", snapshot });
    const next = historyWindow(scope, columns, { cursor: page.pageInfo.nextCursor, limit: 3 });
    const query = new PgDialect().sqlToQuery(next.where!);
    expect(query.params).toEqual([snapshot, at, "b"]);
    expect(next.limit).toBe(4);
  });
  it("does not invent a continuation for a complete or empty window", () => {
    const window = historyWindow(scope, columns, { limit: 2 });
    expect(window.page([]).pageInfo).toEqual({ hasMore: false, nextCursor: null });
    expect(window.page([row("c"), row("b")]).pageInfo.hasMore).toBe(false);
  });
  it.each([
    ["comments", "org-b", "task-a"],
    ["comments", "org-a", "task-b"],
    ["activity", "org-a", "task-a"],
  ])("rejects cursor reuse in another scope %j", (...other) => {
    expect(() => historyWindow(other, columns, { cursor: first().pageInfo.nextCursor })).toThrow(
      "Invalid history cursor",
    );
  });
  it.each([
    { v: 2 },
    { at: "2026-02-30T00:00:00.123456" },
    { at: "2026-01-01T00:00:00.123" },
    { snapshot: "bad" },
    { id: " padded " },
    { id: "bad\0id" },
    { organizationId: "foreign" },
  ])("rejects invalid decoded payload %j", (patch) => {
    const original = JSON.parse(
      Buffer.from(first().pageInfo.nextCursor!, "base64url").toString("utf8"),
    );
    const cursor = Buffer.from(JSON.stringify({ ...original, ...patch })).toString("base64url");
    expect(() => historyWindow(scope, columns, { cursor })).toThrow("Invalid history cursor");
  });
  it.each(["not-json", "%%%%", "x".repeat(2049)])("rejects malformed transport %j", (cursor) => {
    expect(() => historyWindow(scope, columns, { cursor })).toThrow();
  });
  it("binds cursor positions as parameters", () => {
    const id = 'x\"; select 1; --x';
    const page = historyWindow(scope, columns, { limit: 1 }).page([row(id), row("older")]);
    const query = new PgDialect().sqlToQuery(
      historyWindow(scope, columns, { cursor: page.pageInfo.nextCursor }).where!,
    );
    expect(query.sql).not.toContain(id);
    expect(query.params).toContain(id);
  });
  it.each([
    "limit=0",
    "limit=-1",
    "limit=1.5",
    "limit=1e2",
    "limit=+5",
    "limit=101",
    "limit=1&limit=2",
    "cursor=a&cursor=b",
    "cursor=",
  ])("rejects query %s", (query) => {
    expect(() => parseHistoryPagination(new URLSearchParams(query))).toThrow();
  });
  it("handles absent values and SSR duplicate values consistently", () => {
    expect(parseHistoryPagination(new URLSearchParams()).limit).toBe(50);
    expect(parseHistorySearchParams({ limit: "100" }).limit).toBe(100);
    expect(() => parseHistorySearchParams({ cursor: ["a", "b"] })).toThrow();
    expect(() => historyPaginationSchema.parse({ limit: Infinity })).toThrow();
  });
});
