import { beforeEach, afterEach, describe, it, expect, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
const mocks = vi.hoisted(() => ({
  component: vi.fn(),
  plan: vi.fn(),
  refund: vi.fn(),
  refresh: vi.fn(),
}));
vi.mock("@/server/actions/admin/status-components", () => ({
  createComponentAction: mocks.component,
  updateComponentAction: mocks.component,
}));
vi.mock("@/server/actions/admin/plans", () => ({
  createPlanAction: mocks.plan,
  updatePlanAction: mocks.plan,
}));
vi.mock("@/server/actions/admin/billing", () => ({ refundInvoiceAction: mocks.refund }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: mocks.refresh }) }));
import { ComponentFormDialog } from "@/components/admin/status/ComponentFormDialog";
import { PlanFormDialog } from "@/components/admin/plans/PlanFormDialog";
import { RefundInvoiceDialog } from "@/components/admin/billing/RefundInvoiceDialog";
import { planFormSchema } from "@/schemas/admin/plans";
import { componentFormSchema } from "@/schemas/admin/status-components";
const validComponent = {
  name: "API",
  slug: "api",
  probeConfig: { kind: "http", url: "{APP_URL}/api/health", method: "GET", expectedStatus: 200 },
};
beforeEach(() => {
  vi.resetAllMocks();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
function change(label: string, value: string) {
  fireEvent.change(screen.getByLabelText(label, { exact: true }), { target: { value } });
}
describe("optional numeric form values", () => {
  it.each(["", "   ", null, undefined])(
    "normalizes optional plan blanks %s without inventing zero",
    (value) => {
      const parsed = planFormSchema.parse({
        name: "Fixture",
        monthlyPriceCents: value,
        yearlyPriceCents: value,
        trialDays: value,
        maxSeats: value,
        maxProjects: value,
        maxClients: value,
        monthlyApiCallsLimit: value,
      });
      for (const key of [
        "monthlyPriceCents",
        "yearlyPriceCents",
        "trialDays",
        "maxSeats",
        "maxProjects",
        "maxClients",
        "monthlyApiCallsLimit",
      ] as const)
        expect(parsed[key]).toBeUndefined();
    },
  );
  it("preserves explicit zero where supported and rejects zero seat limits", () => {
    const result = planFormSchema.parse({
      name: "Fixture",
      monthlyPriceCents: 0,
      yearlyPriceCents: "0",
      trialDays: 0,
      monthlyApiCallsLimit: 0,
    });
    expect(result).toMatchObject({
      monthlyPriceCents: 0,
      yearlyPriceCents: 0,
      trialDays: 0,
      monthlyApiCallsLimit: 0,
    });
    expect(planFormSchema.safeParse({ name: "Fixture", maxSeats: 0 }).success).toBe(false);
    expect(
      componentFormSchema.safeParse({ ...validComponent, autoOpenIncidentAfterMin: 0 }).success,
    ).toBe(false);
  });
  it.each(["", null, Number.NaN])(
    "rejects a blank/invalid required plan display order %s",
    (displayOrder) => {
      expect(planFormSchema.safeParse({ name: "Fixture", displayOrder }).success).toBe(false);
    },
  );
  it.each(["", "   "])("normalizes the component's disabled threshold %s to null", (value) => {
    expect(
      componentFormSchema.parse({ ...validComponent, autoOpenIncidentAfterMin: value })
        .autoOpenIncidentAfterMin,
    ).toBeNull();
  });
  it("submits null when the incident threshold is entered then cleared", async () => {
    mocks.component.mockResolvedValue({});
    render(<ComponentFormDialog open onOpenChange={vi.fn()} />);
    change("Name", "API");
    change("Slug", "api");
    change("URL", "{APP_URL}/api/health");
    change("Auto-open incident after (min)", "5");
    change("Auto-open incident after (min)", "");
    expect(screen.getByLabelText("Auto-open incident after (min)")).toHaveValue(null);
    await userEvent.click(screen.getByRole("button", { name: "Create" }));
    await waitFor(() =>
      expect(mocks.component).toHaveBeenCalledWith(
        expect.objectContaining({ autoOpenIncidentAfterMin: null }),
      ),
    );
  });
  it.each(["Expected status", "Display order"])(
    "keeps %s required after clearing",
    async (label) => {
      render(<ComponentFormDialog open onOpenChange={vi.fn()} />);
      change(label, "5");
      change(label, "");
      await userEvent.click(screen.getByRole("button", { name: "Create" }));
      await waitFor(() =>
        expect(screen.getByLabelText(label, { exact: true })).toHaveAttribute(
          "aria-invalid",
          "true",
        ),
      );
      expect(mocks.component).not.toHaveBeenCalled();
    },
  );
  it("submits undefined for all cleared optional plan numbers", async () => {
    mocks.plan.mockResolvedValue({});
    render(<PlanFormDialog open onOpenChange={vi.fn()} />);
    change("Code", "fixture");
    change("Name", "Fixture");
    for (const label of [
      "Monthly price (cents)",
      "Yearly price (cents)",
      "Trial days",
      "Max seats",
      "Max projects",
      "Max clients",
      "Monthly API call limit",
    ]) {
      change(label, "10");
      change(label, "");
      expect(screen.getByLabelText(label)).toHaveValue(null);
    }
    await userEvent.click(screen.getByRole("button", { name: "Create plan" }));
    await waitFor(() => expect(mocks.plan).toHaveBeenCalledOnce());
    const value = mocks.plan.mock.calls[0][0];
    for (const key of [
      "monthlyPriceCents",
      "yearlyPriceCents",
      "trialDays",
      "maxSeats",
      "maxProjects",
      "maxClients",
      "monthlyApiCallsLimit",
    ])
      expect(value[key]).toBeUndefined();
  });
  it.each([false, true])(
    "supports refund amount entry and cleared full-refund state (%s)",
    async (clear) => {
      vi.stubGlobal(
        "fetch",
        vi.fn().mockResolvedValue({
          ok: true,
          json: async () => ({
            invoices: [
              {
                id: "invoice",
                amountPaidCents: 10000,
                currencyCode: "USD",
                externalInvoiceId: "in_fixture",
                paidAt: null,
                invoiceUrl: null,
                status: "paid",
              },
            ],
          }),
        }),
      );
      mocks.refund.mockResolvedValue({ refund: { amountCents: clear ? 10000 : 1250 } });
      render(
        <RefundInvoiceDialog
          open
          onOpenChange={vi.fn()}
          subscriptionId="fixture"
          orgName="Fixture"
        />,
      );
      await userEvent.click(await screen.findByRole("button", { name: /\$100/ }));
      change("Amount (optional)", "12.50");
      if (clear) change("Amount (optional)", "");
      await userEvent.click(screen.getByRole("button", { name: "Refund" }));
      await waitFor(() =>
        expect(mocks.refund).toHaveBeenCalledWith(
          expect.objectContaining({ invoiceId: "invoice", amountCents: clear ? undefined : 1250 }),
        ),
      );
    },
  );
  it.each([Number.NaN, Number.POSITIVE_INFINITY, -1])(
    "rejects invalid optional numeric values %s",
    (value) => {
      expect(planFormSchema.safeParse({ name: "Fixture", maxSeats: value }).success).toBe(false);
      expect(
        componentFormSchema.safeParse({ ...validComponent, autoOpenIncidentAfterMin: value })
          .success,
      ).toBe(false);
    },
  );
});
