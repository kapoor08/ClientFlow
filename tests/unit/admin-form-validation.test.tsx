import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useForm } from "react-hook-form";
import type { ComponentProps } from "react";
import { PLAN_LIMITS } from "@/config/plan-limits";
import { z } from "zod";
import { zodResolver } from "@hookform/resolvers/zod";
const mocks = vi.hoisted(() => ({
  component: vi.fn(),
  update: vi.fn(),
  incident: vi.fn(),
  plan: vi.fn(),
  updatePlan: vi.fn(),
}));
vi.mock("@/server/actions/admin/status-components", () => ({
  createComponentAction: mocks.component,
  updateComponentAction: mocks.update,
}));
vi.mock("@/server/actions/admin/status-incidents", () => ({
  createIncidentAction: mocks.incident,
}));
vi.mock("@/server/actions/admin/plans", () => ({
  createPlanAction: mocks.plan,
  updatePlanAction: mocks.updatePlan,
}));
import { ComponentFormDialog } from "@/components/admin/status/ComponentFormDialog";
import { IncidentFormDialog } from "@/components/admin/status/IncidentFormDialog";
import { PlanFormDialog } from "@/components/admin/plans/PlanFormDialog";
import { ControlledSelect } from "@/components/form/controlled/select/ControlledSelect";
import type { AdminStatusComponent } from "@/server/admin/status-components";
const component = { id: "fixture", name: "Public API", slug: "api" } as AdminStatusComponent;
beforeEach(() => {
  vi.resetAllMocks();
});
afterEach(cleanup);
function invalidField(label: string) {
  const field = screen.getByLabelText(label, { exact: true });
  expect(field).toHaveAttribute("aria-invalid", "true");
  const descriptions = (field.getAttribute("aria-describedby") ?? "")
    .split(" ")
    .map((id) => document.getElementById(id)?.textContent ?? "")
    .join(" ");
  expect(descriptions.length).toBeGreaterThan(0);
  return field;
}
describe("admin dialog validation feedback", () => {
  it("shows nested signal probe errors when editing a component", async () => {
    render(
      <ComponentFormDialog
        open
        onOpenChange={vi.fn()}
        component={{
          ...component,
          probeConfig: { kind: "signal", signalKey: "", staleAfterMin: 0 },
        }}
      />,
    );
    await userEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await screen.findByRole("alert");
    invalidField("Signal key");
    invalidField("Stale after (min)");
    expect(mocks.update).not.toHaveBeenCalled();
  });
  it("shows price errors in the edit-plan flow", async () => {
    const plan: NonNullable<ComponentProps<typeof PlanFormDialog>["plan"]> = {
      id: "plan-fixture",
      name: "Fixture",
      code: "free",
      description: null,
      features: [],
      currencyCode: "USD",
      monthlyPriceCents: 0,
      yearlyPriceCents: null,
      trialDays: null,
      maxSeats: null,
      maxProjects: null,
      maxClients: null,
      monthlyApiCallsLimit: null,
      displayOrder: 0,
      recommendedBadge: null,
      stripeProductId: null,
      stripeMonthlyPriceId: null,
      stripeYearlyPriceId: null,
      isActive: true,
      createdAt: new Date(),
      updatedAt: new Date(),
      limits: [],
      configLimits: PLAN_LIMITS.free,
    };
    render(<PlanFormDialog open onOpenChange={vi.fn()} plan={plan} />);
    fireEvent.change(screen.getByLabelText("Monthly price (cents)"), { target: { value: "-1" } });
    await userEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await screen.findByRole("alert");
    invalidField("Monthly price (cents)");
    expect(mocks.updatePlan).not.toHaveBeenCalled();
  });
  it("shows nested HTTP and required-field errors and focuses the summary", async () => {
    render(<ComponentFormDialog open onOpenChange={vi.fn()} />);
    await userEvent.click(screen.getByRole("button", { name: "Create" }));
    const summary = await screen.findByRole("alert");
    expect(summary).toHaveFocus();
    invalidField("Name");
    invalidField("Slug");
    invalidField("URL");
    expect(summary).toHaveTextContent("URL: Probe URL is required");
    await userEvent.click(
      within(summary).getByRole("button", { name: "URL: Probe URL is required" }),
    );
    expect(screen.getByLabelText("URL", { exact: true })).toHaveFocus();
    expect(mocks.component).not.toHaveBeenCalled();
  });
  it("retains helper descriptions while associating numeric validation errors", async () => {
    render(<ComponentFormDialog open onOpenChange={vi.fn()} />);
    fireEvent.change(screen.getByLabelText("Expected status"), { target: { value: "999" } });
    fireEvent.change(screen.getByLabelText("Auto-open incident after (min)"), {
      target: { value: "-1" },
    });
    await userEvent.click(screen.getByRole("button", { name: "Create" }));
    await screen.findByRole("alert");
    const field = invalidField("Expected status");
    const ids = field.getAttribute("aria-describedby")!.split(" ");
    expect(ids).toHaveLength(2);
    expect(document.getElementById(ids[0])).toHaveTextContent("200 normally");
    invalidField("Auto-open incident after (min)");
    expect(mocks.component).not.toHaveBeenCalled();
  });
  it("clears corrected field errors and submits a valid component", async () => {
    mocks.component.mockResolvedValue({});
    const close = vi.fn();
    render(<ComponentFormDialog open onOpenChange={close} />);
    await userEvent.click(screen.getByRole("button", { name: "Create" }));
    await screen.findByRole("alert");
    for (const [label, value] of [
      ["Name", "API"],
      ["Slug", "api"],
      ["URL", "{APP_URL}/api/health"],
    ])
      fireEvent.change(screen.getByLabelText(label, { exact: true }), { target: { value } });
    await userEvent.click(screen.getByRole("button", { name: "Create" }));
    await waitFor(() => expect(mocks.component).toHaveBeenCalledOnce());
    await waitFor(() => expect(close).toHaveBeenCalledWith(false));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
  it("shows title, body and affected-component errors without opening an incident", async () => {
    render(<IncidentFormDialog open onOpenChange={vi.fn()} components={[component]} />);
    await userEvent.click(screen.getByRole("button", { name: "Open incident" }));
    const summary = await screen.findByRole("alert");
    expect(summary).toHaveFocus();
    invalidField("Title");
    invalidField("Initial update");
    expect(screen.getByRole("group", { name: "Affected components" })).toHaveAccessibleDescription(
      "Select at least one component",
    );
    expect(mocks.incident).not.toHaveBeenCalled();
  });
  it("shows the cross-field maintenance date error and focuses its End field", async () => {
    render(<IncidentFormDialog open onOpenChange={vi.fn()} components={[component]} />);
    await userEvent.click(screen.getByLabelText("This is scheduled maintenance"));
    fireEvent.change(screen.getByLabelText("Start"), { target: { value: "2099-01-02T10:00" } });
    fireEvent.change(screen.getByLabelText("End"), { target: { value: "2099-01-01T10:00" } });
    await userEvent.click(screen.getByRole("button", { name: "Open incident" }));
    const summary = await screen.findByRole("alert");
    invalidField("End");
    await userEvent.click(
      within(summary).getByRole("button", { name: "End: End must be after start" }),
    );
    expect(screen.getByLabelText("End")).toHaveFocus();
    expect(mocks.incident).not.toHaveBeenCalled();
  });
  it("submits a corrected incident without stale errors", async () => {
    mocks.incident.mockResolvedValue({});
    const close = vi.fn();
    render(<IncidentFormDialog open onOpenChange={close} components={[component]} />);
    await userEvent.click(screen.getByRole("button", { name: "Open incident" }));
    await screen.findByRole("alert");
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "API incident" } });
    fireEvent.change(screen.getByLabelText("Initial update"), {
      target: { value: "Investigating elevated latency" },
    });
    await userEvent.click(screen.getByRole("checkbox", { name: /Public API/ }));
    await userEvent.click(screen.getByRole("button", { name: "Open incident" }));
    await waitFor(() =>
      expect(mocks.incident).toHaveBeenCalledWith(
        expect.objectContaining({ title: "API incident", componentIds: ["fixture"] }),
      ),
    );
    await waitFor(() => expect(close).toHaveBeenCalledWith(false));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
  it.each([
    "Monthly price (cents)",
    "Yearly price (cents)",
    "Trial days",
    "Display order",
    "Max seats",
    "Max projects",
    "Max clients",
    "Monthly API call limit",
  ])("shows the invalid %s field", async (label) => {
    render(<PlanFormDialog open onOpenChange={vi.fn()} />);
    fireEvent.change(screen.getByLabelText(label), { target: { value: "-1" } });
    await userEvent.click(screen.getByRole("button", { name: "Create plan" }));
    await screen.findByRole("alert");
    invalidField(label);
    expect(mocks.plan).not.toHaveBeenCalled();
  });
  it("shows client-side validation for overlong feature text", async () => {
    render(<PlanFormDialog open onOpenChange={vi.fn()} />);
    fireEvent.change(screen.getByLabelText("Features (one per line)"), {
      target: { value: "x".repeat(201) },
    });
    await userEvent.click(screen.getByRole("button", { name: "Create plan" }));
    const summary = await screen.findByRole("alert");
    expect(summary).toHaveTextContent("Features:");
    invalidField("Features (one per line)");
    expect(mocks.plan).not.toHaveBeenCalled();
  });
});

function SelectForm() {
  const form = useForm({
    resolver: zodResolver(z.object({ kind: z.string().min(1, "Choose a kind") })),
    defaultValues: { kind: "" },
  });
  return (
    <form onSubmit={form.handleSubmit(() => {})}>
      <ControlledSelect
        control={form.control}
        name="kind"
        label="Kind"
        description="Choose the probe type"
        options={[{ value: "http", label: "HTTP" }]}
      />
      <button type="submit">Validate</button>
    </form>
  );
}
it("associates a select resolver error and helper text with its actual trigger", async () => {
  render(<SelectForm />);
  await userEvent.click(screen.getByRole("button", { name: "Validate" }));
  await waitFor(() =>
    expect(screen.getByRole("combobox", { name: "Kind" })).toHaveAttribute("aria-invalid", "true"),
  );
  expect(screen.getByRole("combobox", { name: "Kind" })).toHaveAccessibleDescription(
    "Choose the probe type Choose a kind",
  );
});
