import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { StrictMode } from "react";
import { NuqsTestingAdapter } from "nuqs/adapters/testing";
import { LocalDataTable, type LocalFilterConfig } from "@/components/data-table/LocalDataTable";
import type { ColumnDef } from "@/components/data-table/types";

type Row = { id: string; name: string; role: string; status: string };
const data: Row[] = [
  { id: "a", name: "Alpha", role: "admin", status: "active" },
  { id: "b", name: "Beta", role: "member", status: "active" },
  { id: "c", name: "Gamma", role: "admin", status: "inactive" },
  { id: "d", name: "Delta", role: "member", status: "inactive" },
];
const columns: ColumnDef<Row>[] = [
  { key: "name", header: "Name", sortable: true, cell: (row) => row.name },
];
const role: LocalFilterConfig<Row> = {
  key: "role",
  label: "Role",
  options: [
    { value: "admin", label: "Admin" },
    { value: "member", label: "Member" },
  ],
  match: (row, value) => row.role === value,
};
const status: LocalFilterConfig<Row> = {
  key: "status",
  label: "Status",
  options: [
    { value: "active", label: "Active" },
    { value: "inactive", label: "Inactive" },
  ],
  match: (row, value) => row.status === value,
};
beforeAll(() => {
  // Radix's scrolling API is absent in jsdom. Keep actual popovers/selects.
  if (!HTMLElement.prototype.scrollIntoView) HTMLElement.prototype.scrollIntoView = () => {};
});
beforeEach(() => {
  // This adapter resets global queues during every render when the option is
  // enabled. Reset once between tests, then retain pending writes on rerenders.
  const reset = render(<NuqsTestingAdapter>{null}</NuqsTestingAdapter>);
  reset.unmount();
});
afterEach(cleanup);

function setup(filters?: LocalFilterConfig<Row>[], searchParams = "", strict = false) {
  let currentFilters = filters;
  const update = vi.fn();
  const table = (next?: LocalFilterConfig<Row>[]) => (
    <NuqsTestingAdapter
      hasMemory
      resetUrlUpdateQueueOnMount={false}
      searchParams={searchParams}
      onUrlUpdate={update}
    >
      <LocalDataTable
        data={data}
        columns={columns}
        getRowKey={(row) => row.id}
        filters={next}
        searchPlaceholder="Search rows"
        searchAccessor={(row) => row.name}
        sortAccessors={{ name: (row) => row.name }}
      />
    </NuqsTestingAdapter>
  );
  const tree = (next?: LocalFilterConfig<Row>[]) =>
    strict ? <StrictMode>{table(next)}</StrictMode> : table(next);
  const result = render(tree(filters));
  return {
    ...result,
    update,
    changeFilters: (next?: LocalFilterConfig<Row>[]) => {
      currentFilters = next;
      result.rerender(tree(next));
    },
    navigate: (next: string) => {
      searchParams = next;
      result.rerender(tree(currentFilters));
    },
  };
}
function names() {
  return screen.queryAllByRole("cell").map((cell) => cell.textContent);
}
async function openFilters() {
  await userEvent.setup().click(screen.getByRole("button", { name: /Filters/ }));
  return document.querySelector<HTMLElement>('[data-slot="popover-content"]')!;
}
async function choose(index: number, label: string) {
  const popover = document.querySelector<HTMLElement>('[data-slot="popover-content"]')!;
  fireEvent.keyDown(within(popover).getAllByRole("combobox")[index], { key: "Enter" });
  fireEvent.click(await screen.findByRole("option", { name: label }));
}
function latest(update: ReturnType<typeof vi.fn>): URLSearchParams {
  return update.mock.lastCall![0].searchParams;
}

describe("CF-069 dynamic local-table URL filters", () => {
  it("reads initial filters and supports the actual dropdowns without synthetic slot params", async () => {
    const { update } = setup([role, status], "role=admin&status=active&keep=1");
    expect(names()).toEqual(["Alpha"]);
    expect(update).not.toHaveBeenCalled();
    await openFilters();
    await choose(0, "Member");
    await waitFor(() => expect(names()).toEqual(["Beta"]));
    await waitFor(() => expect(latest(update).get("role")).toBe("member"));
    expect(latest(update).get("status")).toBe("active");
    expect(latest(update).get("keep")).toBe("1");
    expect([...latest(update).keys()].some((key) => key.startsWith("__lt_unused_"))).toBe(false);
    expect(update.mock.lastCall![0].options.shallow).toBe(false);
  });
  it("handles zero, one and more than six filters in the same mounted instance", async () => {
    const result = setup(undefined, "role=admin&f7=only-a&keep=1", true);
    expect(names()).toHaveLength(4);
    result.changeFilters([role]);
    expect(names()).toEqual(["Alpha", "Gamma"]);
    const filters = Array.from(
      { length: 8 },
      (_, i): LocalFilterConfig<Row> => ({
        key: `f${i}`,
        label: `Filter ${i}`,
        options: [{ value: "only-a", label: "Only Alpha" }],
        match: (row) => row.id === "a",
      }),
    );
    result.changeFilters(filters);
    await waitFor(() => expect(names()).toEqual(["Alpha"]));
    await waitFor(() => expect(latest(result.update).has("role")).toBe(false));
    expect(latest(result.update).get("f7")).toBe("only-a");
    result.changeFilters([]);
    await waitFor(() => expect(names()).toHaveLength(4));
    await waitFor(() => expect(latest(result.update).toString()).toBe("keep=1"));
  });
  it("keeps values bound to keys after filter reordering", async () => {
    const result = setup([role, status], "role=admin&status=active");
    result.changeFilters([status, role]);
    expect(names()).toEqual(["Alpha"]);
    expect(result.update).not.toHaveBeenCalled();
    await openFilters();
    await choose(0, "Inactive");
    await waitFor(() => expect(names()).toEqual(["Gamma"]));
    await waitFor(() => expect(latest(result.update).get("status")).toBe("inactive"));
    expect(latest(result.update).get("role")).toBe("admin");
  });
  it("retires removed keys while preserving retained filters and unrelated table state", async () => {
    const result = setup(
      [role, status],
      "role=admin&status=active&q=a&page=2&pageSize=20&sort=name&order=desc&tab=members&unowned=future",
    );
    result.changeFilters([status]);
    await waitFor(() => expect(latest(result.update).has("role")).toBe(false));
    const url = latest(result.update);
    expect(Object.fromEntries(url)).toEqual({
      status: "active",
      q: "a",
      page: "2",
      pageSize: "20",
      sort: "name",
      order: "desc",
      tab: "members",
      unowned: "future",
    });
    result.changeFilters(undefined);
    await waitFor(() => expect(latest(result.update).has("status")).toBe(false));
    expect(latest(result.update).get("unowned")).toBe("future");
  });
  it("clears defaults through Clear all without deleting unrelated parameters", async () => {
    const { update } = setup([role, status], "role=admin&status=active&keep=1");
    await openFilters();
    fireEvent.click(screen.getByRole("button", { name: "Clear all" }));
    await waitFor(() => expect(names()).toHaveLength(4));
    await waitFor(() => expect(latest(update).toString()).toBe("keep=1"));
  });
  it("reads newly configured keys from the URL and does not revive retired values", async () => {
    const result = setup([role], "role=admin&status=inactive&keep=1");
    result.changeFilters([status]);
    await waitFor(() => expect(names()).toEqual(["Gamma", "Delta"]));
    await waitFor(() => expect(latest(result.update).has("role")).toBe(false));
    result.changeFilters([role, status]);
    expect(names()).toEqual(["Gamma", "Delta"]);
    await openFilters();
    await choose(0, "Member");
    await waitFor(() => expect(names()).toEqual(["Delta"]));
    await waitFor(() => expect(latest(result.update).get("role")).toBe("member"));
  });
  it("does not confuse a filter named setters with hook bookkeeping", async () => {
    const result = setup([{ ...role, key: "setters" }], "setters=admin");
    expect(names()).toEqual(["Alpha", "Gamma"]);
    await openFilters();
    await choose(0, "Member");
    await waitFor(() => expect(names()).toEqual(["Beta", "Delta"]));
    await waitFor(() => expect(latest(result.update).get("setters")).toBe("member"));
  });
  it("retains search and sorting behavior as filter configuration changes", async () => {
    const result = setup([role], "q=a&sort=name&order=desc&role=admin");
    expect(names()).toEqual(["Gamma", "Alpha"]);
    result.changeFilters([]);
    await waitFor(() => expect(names()).toEqual(["Gamma", "Delta", "Beta", "Alpha"]));
    fireEvent.change(screen.getByPlaceholderText("Search rows"), { target: { value: "Beta" } });
    await waitFor(() => expect(names()).toEqual(["Beta"]));
    await waitFor(() => expect(latest(result.update).get("q")).toBe("Beta"));
  });
  it("handles rapid remove/re-add without a stale retirement removing the active mapping", async () => {
    const result = setup([role, status], "role=admin&status=active&keep=1");
    result.changeFilters([status]);
    result.changeFilters([role, status]);
    await openFilters();
    await choose(0, "Member");
    await waitFor(() => expect(names()).toEqual(["Beta"]));
    await waitFor(() => expect(latest(result.update).get("role")).toBe("member"));
    expect(latest(result.update).get("status")).toBe("active");
    expect(latest(result.update).get("keep")).toBe("1");
  });
  it("observes URL navigation after changing parser keys", async () => {
    const result = setup([role], "role=admin");
    result.changeFilters([status]);
    await waitFor(() => expect(latest(result.update).has("role")).toBe(false));
    result.navigate("status=inactive&keep=1");
    await waitFor(() => expect(names()).toEqual(["Gamma", "Delta"]));
    await openFilters();
    await choose(0, "Active");
    await waitFor(() => expect(names()).toEqual(["Alpha", "Beta"]));
    await waitFor(() => expect(latest(result.update).get("status")).toBe("active"));
    expect(latest(result.update).get("keep")).toBe("1");
  });
});
