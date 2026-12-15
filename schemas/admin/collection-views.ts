import { paginationForPage } from "@/schemas/pagination";

export type AdminSearchParams = Record<string, string | string[] | undefined>;
export const ORG_DETAIL_TABS = [
  "overview",
  "members",
  "projects",
  "clients",
  "subscription",
  "settings",
] as const;
export type OrgDetailTab = (typeof ORG_DETAIL_TABS)[number];
export type CollectionQuery = {
  page: number;
  pageSize: number;
  q: string;
  status: string;
  role: string;
  sort: string;
  order: "asc" | "desc";
};
export const ORG_COLLECTION_SORTS = {
  members: ["userName", "roleName", "status", "joinedAt"],
  projects: ["name", "status", "createdAt"],
  clients: ["name", "status", "createdAt"],
} as const;
export type OrgCollection = keyof typeof ORG_COLLECTION_SORTS;
export function queryText(value: unknown, max = 200): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}
export function collectionQuery(
  params: AdminSearchParams,
  prefix: string,
  sorts: readonly string[],
): CollectionQuery {
  const sort = queryText(params[`${prefix}Sort`], 40);
  return {
    ...paginationForPage(params[`${prefix}Page`], params[`${prefix}PageSize`], 20, 100),
    q: queryText(params[`${prefix}Q`]),
    status: queryText(params[`${prefix}Status`], 64),
    role: queryText(params[`${prefix}Role`], 100),
    sort: sorts.includes(sort) ? sort : (sorts[sorts.length - 1] ?? ""),
    order: params[`${prefix}Order`] === "asc" ? "asc" : "desc",
  };
}
export function orgDetailTab(value: unknown): OrgDetailTab {
  return ORG_DETAIL_TABS.includes(value as OrgDetailTab) ? (value as OrgDetailTab) : "overview";
}
