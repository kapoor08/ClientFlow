import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, fireEvent } from "@testing-library/react";
import { NuqsTestingAdapter } from "nuqs/adapters/testing";
import type { ReactNode } from "react";
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/components/admin/organizations/AdminOrgActions", () => ({
  AdminOrgActions: () => null,
}));
vi.mock("@/components/admin/billing/BillingRowActions", () => ({ BillingRowActions: () => null }));
vi.mock("@/server/actions/admin/organizations", () => ({
  bulkSuspendOrgsAction: vi.fn(),
  bulkRestoreOrgsAction: vi.fn(),
}));
vi.mock("@/components/data-table/FiltersPopover", () => ({
  FiltersPopover: ({
    filters,
  }: {
    filters: {
      key: string;
      label: string;
      value: string;
      options: { value: string; label: string }[];
      onChange: (value: string) => void;
    }[];
  }) => (
    <>
      {filters.map((filter) => (
        <label key={filter.key}>
          {filter.label}
          <select value={filter.value} onChange={(event) => filter.onChange(event.target.value)}>
            <option value="">All</option>
            {filter.options.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </label>
      ))}
    </>
  ),
}));
import { OrganizationsTable } from "@/components/admin/organizations/OrganizationsTable";
import { SubscriptionsTable } from "@/components/admin/billing/SubscriptionsTable";
import { buildPaginationMeta } from "@/utils/pagination";
const choices = [
  { value: "agency_plus", label: "Agency Plus (agency_plus)" },
  { value: "legacy_agency", label: "Legacy Agency (legacy_agency) — Retired" },
];
const tables = [
  {
    name: "organizations",
    show: (options = choices) => (
      <OrganizationsTable
        data={[]}
        pagination={buildPaginationMeta(0, 1, 20)}
        planFilterOptions={options}
      />
    ),
  },
  {
    name: "billing",
    show: (options = choices) => (
      <SubscriptionsTable
        data={[]}
        pagination={buildPaginationMeta(0, 1, 20)}
        planFilterOptions={options}
        planOptions={[{ value: "database-plan-id", label: "Agency Plus" }]}
      />
    ),
  },
];
beforeEach(() => vi.clearAllMocks());
afterEach(cleanup);
const wrap = (children: ReactNode, update = vi.fn(), params = "") => (
  <NuqsTestingAdapter hasMemory searchParams={params} onUrlUpdate={update}>
    {children}
  </NuqsTestingAdapter>
);
describe.each(tables)("catalog plan filters: $name", ({ show }) => {
  it("offers custom and retired codes from the server without adding fixed tiers or database IDs", () => {
    render(wrap(show()));
    expect(screen.getByRole("option", { name: choices[0].label })).toHaveValue("agency_plus");
    expect(screen.getByRole("option", { name: choices[1].label })).toHaveValue("legacy_agency");
    expect(screen.queryByRole("option", { name: "Starter" })).toBeNull();
    expect(document.querySelector('option[value="database-plan-id"]')).toBeNull();
  });
  it("selects a custom code, resets pagination and retains other URL filters", async () => {
    const update = vi.fn();
    render(wrap(show(), update, "page=3&status=active&q=Acme"));
    fireEvent.change(screen.getByRole("combobox", { name: "Plan" }), {
      target: { value: "agency_plus" },
    });
    await waitFor(() => expect(update).toHaveBeenCalled());
    const event = update.mock.calls.at(-1)![0];
    expect(event.searchParams.get("plan")).toBe("agency_plus");
    expect(event.searchParams.get("page")).toBeNull();
    expect(event.searchParams.get("status")).toBe("active");
    expect(event.searchParams.get("q")).toBe("Acme");
  });
  it("restores retired selections and clears the plan without deleting other filters", async () => {
    const update = vi.fn();
    render(wrap(show(), update, "plan=legacy_agency&page=2&status=active"));
    expect(screen.getByRole("combobox", { name: "Plan" })).toHaveValue("legacy_agency");
    fireEvent.change(screen.getByRole("combobox", { name: "Plan" }), { target: { value: "" } });
    await waitFor(() => expect(update).toHaveBeenCalled());
    expect(update.mock.calls.at(-1)![0].searchParams.get("plan")).toBeNull();
    expect(update.mock.calls.at(-1)![0].searchParams.get("status")).toBe("active");
  });
  it("keeps All as the only plan option for an empty catalog", () => {
    render(wrap(show([])));
    const plan = screen.getByRole("combobox", { name: "Plan" });
    expect(plan.querySelectorAll("option")).toHaveLength(1);
  });
});
