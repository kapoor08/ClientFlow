import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { render, cleanup, screen, within } from "@testing-library/react";
import {
  collectionQuery,
  orgDetailTab,
  ORG_COLLECTION_SORTS,
} from "@/schemas/admin/collection-views";
import { buildPaginationMeta } from "@/utils/pagination";
const mocks = vi.hoisted(() => ({
  params: "tab=members&membersPage=2&clientsPage=3&clientsQ=kept",
  path: "/admin/organizations/fixture",
  push: vi.fn(),
}));
vi.mock("next/navigation", () => ({
  usePathname: () => mocks.path,
  useSearchParams: () => new URLSearchParams(mocks.params),
  useRouter: () => ({ push: mocks.push }),
}));
vi.mock("next/form", () => ({
  default: ({
    children,
    scroll: _scroll,
    ...props
  }: React.ComponentProps<"form"> & { scroll?: boolean }) => (
    <form {...props} data-scroll={String(_scroll)}>
      {children}
    </form>
  ),
}));
import {
  collectionHref,
  CollectionNavigation,
} from "@/components/admin/shared/CollectionNavigation";
import { OrgCollectionTable } from "@/components/admin/organizations/OrgCollectionTable";
beforeEach(() => vi.clearAllMocks());
afterEach(cleanup);
describe("bounded admin collection URL state", () => {
  it.each(["__proto__", "constructor", "invalid", ["members", "projects"], undefined])(
    "falls back from invalid tabs: %s",
    (tab) => expect(orgDetailTab(tab)).toBe("overview"),
  );
  it("caps malformed pagination, search and sort values without trusting repeated parameters", () => {
    const query = collectionQuery(
      {
        membersPage: "9999999",
        membersPageSize: "100000",
        membersQ: "a".repeat(500),
        membersSort: "SQL injection",
        membersOrder: "bad",
        membersStatus: ["active", "suspended"],
      },
      "members",
      ORG_COLLECTION_SORTS.members,
    );
    expect(query).toMatchObject({
      page: 1,
      pageSize: 20,
      sort: "joinedAt",
      order: "desc",
      status: "",
    });
    expect(query.q).toHaveLength(200);
    expect(collectionQuery({}, "active", []).sort).toBe("");
  });
  it("updates only one collection's state and encodes untrusted query text", () => {
    const href = collectionHref(mocks.path, new URLSearchParams(mocks.params), {
      membersPage: "4",
      membersQ: "A&B",
      tab: "members",
    });
    const url = new URL(href, "https://example.invalid");
    expect(url.searchParams.get("clientsPage")).toBe("3");
    expect(url.searchParams.get("clientsQ")).toBe("kept");
    expect(url.searchParams.get("membersPage")).toBe("4");
    expect(url.searchParams.get("membersQ")).toBe("A&B");
  });
  it("paginates one section without discarding another section's page", () => {
    render(
      <CollectionNavigation
        prefix="members"
        pagination={buildPaginationMeta(65, 2, 20)}
        label="Members"
      />,
    );
    const next = new URL(
      screen.getByRole("link", { name: "Next" }).getAttribute("href")!,
      "https://example.invalid",
    );
    expect(next.searchParams.get("membersPage")).toBe("3");
    expect(next.searchParams.get("clientsPage")).toBe("3");
    expect(screen.getByRole("status")).toHaveTextContent("65 results");
  });
  it("provides first-page recovery for an emptied or deleted last page", () => {
    render(
      <CollectionNavigation
        prefix="members"
        pagination={buildPaginationMeta(0, 2, 20)}
        label="Members"
      />,
    );
    expect(screen.getByRole("link", { name: "First" })).toHaveAttribute(
      "href",
      expect.stringContaining("membersPage=1"),
    );
    expect(screen.queryByRole("link", { name: "Next" })).toBeNull();
  });
  it("submits server filters without the current page and preserves other tabs' values", () => {
    render(
      <OrgCollectionTable
        data={[{ id: "fixture", name: "Member fixture" }]}
        columns={[{ key: "userName", header: "Member", sortable: true, cell: (row) => row.name }]}
        label="Members"
        collection={{
          key: "members",
          query: collectionQuery({ membersPage: "2" }, "members", ORG_COLLECTION_SORTS.members),
          pagination: buildPaginationMeta(60, 2, 20),
        }}
      />,
    );
    const form = screen.getByRole("button", { name: "Apply filters" }).closest("form")!;
    const fields = new FormData(form);
    expect(fields.get("membersPage")).toBeNull();
    expect(fields.get("clientsPage")).toBe("3");
    expect(fields.get("tab")).toBe("members");
    expect(within(form).getByRole("textbox", { name: "Role key (exact)" })).toBeVisible();
    const sort = new URL(
      screen.getByRole("link", { name: "Member" }).getAttribute("href")!,
      "https://example.invalid",
    );
    expect(sort.searchParams.get("membersPage")).toBeNull();
    expect(sort.searchParams.get("membersOrder")).toBe("asc");
    expect(sort.searchParams.get("clientsQ")).toBe("kept");
    expect(screen.getByRole("columnheader")).toHaveAttribute("aria-sort", "none");
  });
});
