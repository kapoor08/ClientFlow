import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Controller, type Control, type FieldValues } from "react-hook-form";
import type { ReactNode } from "react";
const mocks = vi.hoisted(() => ({
  change: vi.fn(),
  cancel: vi.fn(),
  refresh: vi.fn(),
  success: vi.fn(),
  error: vi.fn(),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: mocks.refresh }) }));
vi.mock("sonner", () => ({ toast: { success: mocks.success, error: mocks.error } }));
vi.mock("@/server/actions/admin/billing", () => ({
  changePlanAction: mocks.change,
  cancelAtPeriodEndAction: mocks.cancel,
}));
vi.mock("@/components/admin/billing/ExtendTrialDialog", () => ({ ExtendTrialDialog: () => null }));
vi.mock("@/components/admin/billing/RefundInvoiceDialog", () => ({
  RefundInvoiceDialog: () => null,
}));
vi.mock("@/components/data-table/RowActions", () => ({
  BASE_BTN: "",
  DANGER_BTN: "",
  WARNING_BTN: "",
  TooltipProvider: ({ children }: { children: ReactNode }) => children,
  TipButton: ({ label, onClick }: { label: string; onClick: () => void }) => (
    <button onClick={onClick}>{label}</button>
  ),
}));
vi.mock("@/components/form", () => ({
  ControlledSelect: ({
    control,
    name,
    label,
    options,
    disabled,
  }: {
    control: Control<FieldValues>;
    name: string;
    label: string;
    options: { value: string; label: string }[];
    disabled?: boolean;
  }) => (
    <Controller
      name={name}
      control={control}
      render={({ field }) => (
        <label>
          {label}
          <select {...field} disabled={disabled}>
            {options.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </label>
      )}
    />
  ),
  ControlledTextarea: ({
    control,
    name,
    label,
    disabled,
  }: {
    control: Control<FieldValues>;
    name: string;
    label: string;
    disabled?: boolean;
  }) => (
    <Controller
      name={name}
      control={control}
      render={({ field }) => (
        <label>
          {label}
          <textarea {...field} disabled={disabled} />
        </label>
      )}
    />
  ),
}));
import { BillingRowActions } from "@/components/admin/billing/BillingRowActions";
import { ChangePlanDialog } from "@/components/admin/billing/ChangePlanDialog";
const options = [
  { value: "plan-current", label: "Professional" },
  { value: "plan-next", label: "Enterprise" },
];
const props = {
  subscriptionId: "subscription",
  orgName: "Fixture",
  currentPlanId: "plan-current",
  currentPlanName: "Professional",
  planOptions: options,
  open: true,
  onOpenChange: vi.fn(),
};
beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("admin plan selection", () => {
  const renewalRow = {
    id: "subscription",
    organizationId: "org",
    planId: "plan-current",
    planCode: "professional",
    planName: "Professional",
    orgName: "Fixture",
    status: "active",
    cancelAtPeriodEnd: false,
    stripeSubscriptionId: "sub_fixture",
    stripeCustomerId: "cus_fixture",
    billingCycle: "monthly",
    currentPeriodEnd: null,
    monthlyPriceCents: 100,
    yearlyPriceCents: null,
    mrrCents: 100,
  };
  it.each([false, true])(
    "does not change billing when confirmation is canceled (%s)",
    async (cancelAtPeriodEnd) => {
      render(
        <BillingRowActions
          subscription={{ ...renewalRow, cancelAtPeriodEnd }}
          planOptions={options}
        />,
      );
      const trigger = screen.getByRole("button", {
        name: cancelAtPeriodEnd ? "Resume renewal" : "Cancel at period end",
      });
      await userEvent.click(trigger);
      expect(screen.getByRole("alertdialog")).toHaveTextContent("Fixture");
      await userEvent.click(
        within(screen.getByRole("alertdialog")).getByRole("button", { name: "Cancel" }),
      );
      expect(mocks.cancel).not.toHaveBeenCalled();
      expect(mocks.refresh).not.toHaveBeenCalled();
      await waitFor(() => expect(trigger).toHaveFocus());
    },
  );
  it.each([false, true])(
    "offers the correct renewal action when cancellation is %s",
    async (cancelAtPeriodEnd) => {
      mocks.cancel.mockResolvedValue({});
      render(
        <BillingRowActions
          subscription={{ ...renewalRow, cancelAtPeriodEnd }}
          planOptions={options}
        />,
      );
      await userEvent.click(
        screen.getByRole("button", {
          name: cancelAtPeriodEnd ? "Resume renewal" : "Cancel at period end",
        }),
      );
      expect(mocks.cancel).not.toHaveBeenCalled();
      await userEvent.click(
        within(screen.getByRole("alertdialog")).getByRole("button", {
          name: cancelAtPeriodEnd ? "Resume renewal" : "Schedule cancellation",
        }),
      );
      await waitFor(() =>
        expect(mocks.cancel).toHaveBeenCalledWith("subscription", !cancelAtPeriodEnd),
      );
      await waitFor(() => expect(mocks.refresh).toHaveBeenCalledOnce());
      expect(mocks.success).toHaveBeenCalledWith(expect.stringContaining("Stripe"));
    },
  );
  it.each(["canceled", "incomplete_expired"])(
    "does not offer renewal controls for %s",
    (status) => {
      render(<BillingRowActions subscription={{ ...renewalRow, status }} planOptions={options} />);
      expect(
        screen.queryByRole("button", { name: "Cancel at period end" }),
      ).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Resume renewal" })).not.toBeInTheDocument();
    },
  );
  it("does not offer provider cancellation for an unlinked subscription", () => {
    render(
      <BillingRowActions
        subscription={{ ...renewalRow, stripeSubscriptionId: null }}
        planOptions={options}
      />,
    );
    expect(screen.queryByRole("button", { name: "Cancel at period end" })).not.toBeInTheDocument();
  });
  it("displays provider failure without a success toast or refresh", async () => {
    mocks.cancel.mockResolvedValue({ error: "Unable to confirm the change." });
    render(<BillingRowActions subscription={renewalRow} planOptions={options} />);
    await userEvent.click(screen.getByRole("button", { name: "Cancel at period end" }));
    await userEvent.click(
      within(screen.getByRole("alertdialog")).getByRole("button", {
        name: "Schedule cancellation",
      }),
    );
    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent("Unable to confirm the change."),
    );
    expect(mocks.success).not.toHaveBeenCalled();
    expect(mocks.refresh).not.toHaveBeenCalled();
  });
  it("wires the plan ID from the billing row rather than the organization ID", async () => {
    render(
      <BillingRowActions
        subscription={{
          id: "subscription",
          organizationId: "different-organization",
          planId: "plan-current",
          planCode: "professional",
          planName: "Professional",
          orgName: "Fixture",
          status: "active",
          cancelAtPeriodEnd: false,
          stripeSubscriptionId: null,
          billingCycle: "monthly",
          currentPeriodEnd: null,
          monthlyPriceCents: 100,
          yearlyPriceCents: null,
          mrrCents: 100,
          stripeCustomerId: null,
        }}
        planOptions={options}
      />,
    );
    await userEvent.click(screen.getByRole("button", { name: "Change plan" }));
    expect(screen.getByRole("combobox", { name: "New plan" })).toHaveValue("plan-current");
    expect(screen.getByRole("dialog").querySelector('button[type="submit"]')).toBeDisabled();
  });
  it("resets canceled drafts and uses new subscription/plan props when reopened", async () => {
    const { rerender } = render(<ChangePlanDialog {...props} />);
    const u = userEvent.setup();
    await u.selectOptions(screen.getByRole("combobox"), "plan-next");
    await u.type(screen.getByLabelText("Reason"), "Draft reason");
    rerender(<ChangePlanDialog {...props} open={false} />);
    rerender(
      <ChangePlanDialog {...props} subscriptionId="other-sub" currentPlanId="plan-next" open />,
    );
    expect(screen.getByRole("combobox")).toHaveValue("plan-next");
    expect(screen.getByLabelText("Reason")).toHaveValue("");
  });
  it("keeps a retired current plan visible while requiring an active replacement", async () => {
    render(<ChangePlanDialog {...props} planOptions={[options[1]]} />);
    expect(screen.getByRole("combobox")).toHaveValue("plan-current");
    expect(
      screen.getByRole("option", { name: "Professional (current, inactive)" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Change plan" })).toBeDisabled();
    await userEvent.selectOptions(screen.getByRole("combobox"), "plan-next");
    expect(screen.getByRole("button", { name: "Change plan" })).toBeEnabled();
  });
  it("submits the selected active plan and retains server validation errors for retry", async () => {
    mocks.change
      .mockResolvedValueOnce({ error: "The selected plan is inactive. Select an active plan." })
      .mockResolvedValueOnce({});
    render(<ChangePlanDialog {...props} />);
    const u = userEvent.setup();
    await u.selectOptions(screen.getByRole("combobox"), "plan-next");
    await u.type(screen.getByLabelText("Reason"), "Support override");
    await u.click(screen.getByRole("button", { name: "Change plan" }));
    await waitFor(() =>
      expect(mocks.error).toHaveBeenCalledWith(
        "The selected plan is inactive. Select an active plan.",
      ),
    );
    expect(mocks.change).toHaveBeenCalledWith({
      subscriptionId: "subscription",
      newPlanId: "plan-next",
      reason: "Support override",
    });
    expect(props.onOpenChange).not.toHaveBeenCalled();
    expect(mocks.refresh).not.toHaveBeenCalled();
    const retry = await screen.findByRole("button", { name: "Change plan" });
    await waitFor(() => expect(retry).toBeEnabled());
    await u.click(retry);
    await waitFor(() => expect(props.onOpenChange).toHaveBeenCalledWith(false));
    expect(mocks.refresh).toHaveBeenCalledOnce();
  });
});
