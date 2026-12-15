import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { render, cleanup, screen, within, waitFor } from "@testing-library/react";
import { renderToString } from "react-dom/server";
import userEvent from "@testing-library/user-event";
import { NuqsTestingAdapter } from "nuqs/adapters/testing";
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/server/actions/admin/organizations", () => ({
  bulkSuspendOrgsAction: vi.fn(),
  bulkRestoreOrgsAction: vi.fn(),
}));
vi.mock("@/components/admin/organizations/AdminOrgActions", () => ({
  AdminOrgActions: () => null,
}));
import { OrganizationsTable } from "@/components/admin/organizations/OrganizationsTable";
import type { AdminOrgRow } from "@/server/admin/organizations";
import { buildPaginationMeta } from "@/utils/pagination";
const org = (name: string): AdminOrgRow => ({
  id: name.toLowerCase(),
  name,
  slug: name.toLowerCase(),
  status: "active",
  isActive: true,
  createdAt: new Date("2020-01-01T00:00:00.000Z"),
  planCode: "professional",
  planName: "Professional",
  memberCount: 1,
  projectCount: 0,
  clientCount: 0,
  subscriptionStatus: "active",
});
const data = [org("Alpha"), org("Beta")];
beforeEach(() => {
  const reset = render(<NuqsTestingAdapter>{null}</NuqsTestingAdapter>);
  reset.unmount();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
function tree(rows = data, update = vi.fn(), params = "") {
  return (
    <NuqsTestingAdapter
      hasMemory
      resetUrlUpdateQueueOnMount={false}
      searchParams={params}
      onUrlUpdate={update}
    >
      <OrganizationsTable data={rows} pagination={buildPaginationMeta(rows.length, 1, 20)} />
    </NuqsTestingAdapter>
  );
}
describe("independent organization selection and sorting", () => {
  it("server-renders selection and sorting in separate header cells", () => {
    const html = renderToString(tree());
    const parsed = new DOMParser().parseFromString(html, "text/html");
    const headers = parsed.querySelectorAll("thead th");
    expect(headers[0].querySelector('[role="checkbox"]')).not.toBeNull();
    const name = Array.from(headers).find((header) =>
      header.textContent?.includes("Organization"),
    )!;
    expect(name.querySelector('[role="checkbox"]')).toBeNull();
    expect(name.querySelector("button")?.textContent).toBe("Organization");
  });
  it("selects all rows without sorting or invalid nested buttons", async () => {
    const update = vi.fn();
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const { container } = render(tree(data, update));
    const selectAll = screen.getByRole("checkbox", { name: "Select all on this page" });
    const header = screen.getByRole("columnheader", { name: "Organization" });
    expect(header).toHaveAttribute("aria-sort", "none");
    expect(within(header).queryByRole("checkbox")).not.toBeInTheDocument();
    expect(container.querySelector("button button")).toBeNull();
    await userEvent.click(selectAll);
    for (const name of ["Alpha", "Beta"])
      expect(screen.getByRole("checkbox", { name: `Select ${name}` })).toBeChecked();
    expect(update).not.toHaveBeenCalled();
    expect(header).toHaveAttribute("aria-sort", "none");
    const output = errors.mock.calls.flat().map(String).join(" ");
    expect(output).not.toMatch(/cannot be a descendant|cannot contain a nested|hydration/i);
  });
  it("cycles sort state without changing selection and preserves unrelated URL filters", async () => {
    const update = vi.fn();
    render(tree(data, update, "status=active&page=1&keep=fixture"));
    await userEvent.click(screen.getByRole("checkbox", { name: "Select Alpha" }));
    const sort = screen.getByRole("button", { name: "Organization" });
    const header = screen.getByRole("columnheader", { name: "Organization" });
    for (const direction of ["ascending", "descending", "none"]) {
      await userEvent.click(sort);
      await waitFor(() => expect(header).toHaveAttribute("aria-sort", direction));
      await waitFor(() => {
        const params = update.mock.lastCall![0].searchParams as URLSearchParams;
        expect(params.get("sort")).toBe(direction === "none" ? null : "name");
        expect(params.get("order")).toBe(
          direction === "ascending" ? "asc" : direction === "descending" ? "desc" : null,
        );
      });
      expect(screen.getByRole("checkbox", { name: "Select Alpha" })).toBeChecked();
      expect(screen.getByRole("checkbox", { name: "Select Beta" })).not.toBeChecked();
    }
    await waitFor(() => expect(update).toHaveBeenCalled());
    const params = update.mock.lastCall![0].searchParams as URLSearchParams;
    expect(params.get("status")).toBe("active");
    expect(params.get("keep")).toBe("fixture");
    expect(params.has("page")).toBe(false);
    expect(params.has("sort")).toBe(false);
    expect(params.has("order")).toBe(false);
  });
  it("supports Space selection and Enter sorting as separate keyboard controls", async () => {
    const update = vi.fn();
    render(tree(data, update));
    const keyboard = userEvent.setup();
    screen.getByRole("checkbox", { name: "Select all on this page" }).focus();
    await keyboard.keyboard(" ");
    expect(screen.getByRole("checkbox", { name: "Select Alpha" })).toBeChecked();
    expect(update).not.toHaveBeenCalled();
    screen.getByRole("button", { name: "Organization" }).focus();
    await keyboard.keyboard("{Enter}");
    await waitFor(() =>
      expect(screen.getByRole("columnheader", { name: "Organization" })).toHaveAttribute(
        "aria-sort",
        "ascending",
      ),
    );
    expect(screen.getByRole("checkbox", { name: "Select all on this page" })).toBeChecked();
  });
  it("handles mixed page selection while retaining selections from another page", async () => {
    const update = vi.fn();
    const view = render(tree(data, update));
    await userEvent.click(screen.getByRole("checkbox", { name: "Select Alpha" }));
    expect(
      screen.getByRole("checkbox", { name: "Select all on this page" }),
    ).toBePartiallyChecked();
    view.rerender(tree([org("Gamma")], update));
    expect(screen.getByRole("checkbox", { name: "Select all on this page" })).not.toBeChecked();
    await userEvent.click(screen.getByRole("checkbox", { name: "Select all on this page" }));
    view.rerender(tree(data, update));
    expect(screen.getByRole("checkbox", { name: "Select Alpha" })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: "Select Beta" })).not.toBeChecked();
    await userEvent.click(screen.getByRole("checkbox", { name: "Select all on this page" }));
    await userEvent.click(screen.getByRole("checkbox", { name: "Select all on this page" }));
    view.rerender(tree([org("Gamma")], update));
    expect(screen.getByRole("checkbox", { name: "Select Gamma" })).toBeChecked();
    expect(update).not.toHaveBeenCalled();
  });
});
