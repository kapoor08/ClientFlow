import { describe, it, expect } from "vitest";
import {
  parsePagePagination,
  parseOffsetPagination,
  boundedPaginationOptions,
  paginationForPage,
} from "@/schemas/pagination";
import { buildPaginationMeta, paginationOffset } from "@/utils/pagination";
import { parsePageNumber, parsePageSize } from "@/utils/pagination-search";
import {
  MAX_PAGE_SIZE,
  MAX_PAGINATION_OFFSET,
  MAX_COLLECTION_PAGE_SIZE,
} from "@/config/pagination";

const invalid = [
  "-1",
  "1.5",
  "Infinity",
  "-Infinity",
  "NaN",
  "1e3",
  "0x10",
  "",
  " ",
  "2tail",
  "+2",
  "01",
  "99999999999999999999999999999",
];
describe("CF-048 bounded pagination", () => {
  it("retains defaults and supported 200-row task requests", () => {
    expect(parsePagePagination(new URLSearchParams())).toEqual({ page: 1, pageSize: 10 });
    expect(parsePagePagination(new URLSearchParams("pageSize=200"))).toEqual({
      page: 1,
      pageSize: 200,
    });
    expect(parseOffsetPagination(new URLSearchParams())).toEqual({ limit: 50, offset: 0 });
  });
  it.each(invalid)("rejects non-decimal or unbounded HTTP value %j", (value) => {
    for (const key of ["page", "pageSize"])
      expect(() => parsePagePagination(new URLSearchParams({ [key]: value }))).toThrow();
    for (const key of ["limit", "offset"])
      expect(() => parseOffsetPagination(new URLSearchParams({ [key]: value }))).toThrow();
  });
  it("rejects zeros where positive values are required and permits a zero offset", () => {
    for (const key of ["page", "pageSize"])
      expect(() => parsePagePagination(new URLSearchParams({ [key]: "0" }))).toThrow();
    expect(() => parseOffsetPagination(new URLSearchParams("limit=0"))).toThrow();
    expect(parseOffsetPagination(new URLSearchParams("offset=0")).offset).toBe(0);
  });
  it.each(["page", "pageSize", "limit", "offset"])(
    "rejects repeated %s instead of selecting an arbitrary value",
    (key) => {
      const params = new URLSearchParams(`${key}=1&${key}=2`);
      expect(() =>
        key === "page" || key === "pageSize"
          ? parsePagePagination(params)
          : parseOffsetPagination(params),
      ).toThrow();
    },
  );
  it("validates the combined offset rather than only page and size separately", () => {
    expect(parsePagePagination(new URLSearchParams("page=51&pageSize=200"))).toEqual({
      page: 51,
      pageSize: 200,
    });
    expect(() => parsePagePagination(new URLSearchParams("page=52&pageSize=200"))).toThrow();
    expect(parseOffsetPagination(new URLSearchParams("offset=10000&limit=200"))).toEqual({
      limit: 200,
      offset: 10000,
    });
    expect(() => parseOffsetPagination(new URLSearchParams("offset=10001"))).toThrow();
    expect(() => parsePagePagination(new URLSearchParams("pageSize=201"))).toThrow();
  });
  it.each([NaN, Infinity, -Infinity, -1, 0, 1.5, Number.MAX_SAFE_INTEGER])(
    "rejects unsafe direct service values %s",
    (value) => {
      expect(() => boundedPaginationOptions({ page: value, pageSize: 10 })).toThrow();
      expect(() => boundedPaginationOptions({ page: 1, pageSize: value })).toThrow();
    },
  );
  it("preserves other service filters and bounded fixed selectors", () => {
    expect(boundedPaginationOptions({ query: "Acme", pageSize: 500 })).toEqual({
      query: "Acme",
      page: 1,
      pageSize: 500,
    });
    expect(() => boundedPaginationOptions({ pageSize: 501 })).toThrow();
    expect(() => parsePagePagination(new URLSearchParams("pageSize=500"))).toThrow();
  });
  it("keeps time-entry bounds distinct and consistent", () => {
    expect(parsePagePagination(new URLSearchParams(), 25, 100)).toEqual({ page: 1, pageSize: 25 });
    expect(() => parsePagePagination(new URLSearchParams("pageSize=101"), 25, 100)).toThrow();
    expect(paginationForPage(1, 200, 25, 100)).toEqual({ page: 1, pageSize: 25 });
  });
  it("normalizes malformed SSR query state without throwing", () => {
    for (const value of [...invalid, NaN, Infinity, 1.5, [], null])
      expect(paginationForPage(value, value)).toEqual({ page: 1, pageSize: 10 });
    expect(paginationForPage("2", "25")).toEqual({ page: 2, pageSize: 25 });
    expect(paginationForPage(9999, 100)).toEqual({ page: 1, pageSize: 100 });
  });
  it("uses strict nuqs parsers instead of truncating fractional or malformed strings", () => {
    for (const value of invalid) {
      expect(parsePageNumber.parse(value)).toBeNull();
      expect(parsePageSize.parse(value)).toBeNull();
    }
    expect(parsePageNumber.parse("10001")).toBe(10001);
    expect(parsePageSize.parse("200")).toBe(200);
  });
  it("keeps empty/out-of-range page metadata truthful and limits reachable page counts", () => {
    expect(buildPaginationMeta(3, 2, 10)).toMatchObject({
      page: 2,
      pageSize: 10,
      total: 3,
      pageCount: 1,
      hasNextPage: false,
      hasPreviousPage: true,
    });
    expect(buildPaginationMeta(0, 1, 10)).toMatchObject({
      page: 1,
      pageCount: 1,
      hasNextPage: false,
    });
    expect(buildPaginationMeta(1000000, 51, 200)).toMatchObject({
      page: 51,
      pageCount: 51,
      hasNextPage: false,
    });
    expect(buildPaginationMeta(800, 1, 500)).toMatchObject({ pageSize: 500, pageCount: 2 });
  });
  it("does not silently change SQL offsets or trust invalid count results", () => {
    expect(paginationOffset(3, 200)).toBe(400);
    expect(paginationOffset(21, 500)).toBe(10000);
    expect(() => paginationOffset(22, 500)).toThrow();
    expect(() => paginationOffset(Infinity, 10)).toThrow();
    expect(() => buildPaginationMeta(NaN, 1, 10)).toThrow("Invalid pagination total");
  });
  it("keeps exported policy constants aligned", () => {
    expect([MAX_PAGE_SIZE, MAX_COLLECTION_PAGE_SIZE, MAX_PAGINATION_OFFSET]).toEqual([
      200, 500, 10000,
    ]);
  });
});
