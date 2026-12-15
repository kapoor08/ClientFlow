import { beforeEach, afterEach, describe, it, expect, vi } from "vitest";
import { render, screen, cleanup, fireEvent, waitFor } from "@testing-library/react";
const mocks = vi.hoisted(() => ({ fetch: vi.fn(), push: vi.fn(), signOut: vi.fn() }));
vi.mock("@/core/infrastructure/workspace-fetch", () => ({ workspaceFetch: mocks.fetch }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: mocks.push }) }));
vi.mock("@/core/auth/repository", () => ({ signOutAndNavigate: mocks.signOut }));
import PlansPage from "@/components/plans/PlansPage";
const plan = {
  code: "professional",
  name: "Professional",
  description: null,
  monthlyPriceCents: 2900,
  yearlyPriceCents: null,
  currencyCode: "USD",
  features: [],
  recommendedBadge: null,
  trialDays: null,
};
const recovery = { state: "new", canStartTrial: true, trialDays: 7, canCheckout: true };
beforeEach(() => vi.resetAllMocks());
afterEach(cleanup);
describe("plans recovery controls", () => {
  it.each(["canceled", "trial-expired", "history", "payment-required"])(
    "does not offer another trial for %s",
    (state) => {
      render(
        <PlansPage
          account={{ email: "fixture@example.invalid", workspaceName: "Fixture" }}
          recovery={{
            ...recovery,
            state,
            canStartTrial: false,
            trialDays: null,
            canCheckout: state !== "payment-required",
          }}
          canManageBilling
          plans={[plan]}
        />,
      );
      expect(screen.queryByRole("button", { name: /free trial/i })).not.toBeInTheDocument();
      expect(screen.getByRole("link", { name: "Manage existing billing" })).toHaveAttribute(
        "href",
        "/billing",
      );
      expect(screen.getByRole("button", { name: "Continue to checkout" })).toHaveProperty(
        "disabled",
        state === "payment-required",
      );
    },
  );
  it("shows configured first-trial length and requires confirmed access before navigation", async () => {
    mocks.fetch.mockResolvedValue({ ok: true, json: async () => ({ ok: true }) });
    render(
      <PlansPage
        account={{ email: "fixture@example.invalid", workspaceName: "Fixture" }}
        recovery={recovery}
        canManageBilling
        plans={[plan]}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Start my 7-day free trial" }));
    await waitFor(() => expect(screen.getByRole("alert")).toBeVisible());
    expect(mocks.push).not.toHaveBeenCalled();
    mocks.fetch.mockResolvedValue({ ok: true, json: async () => ({ ok: true, hasAccess: true }) });
    fireEvent.click(screen.getByRole("button", { name: "Start my 7-day free trial" }));
    await waitFor(() => expect(mocks.push).toHaveBeenCalledWith("/dashboard"));
  });
  it("keeps an ineligible response on the page with a visible error", async () => {
    mocks.fetch.mockResolvedValue({
      ok: false,
      json: async () => ({ error: "Another trial is unavailable." }),
    });
    render(
      <PlansPage
        account={{ email: "fixture@example.invalid", workspaceName: "Fixture" }}
        recovery={recovery}
        canManageBilling
        plans={[plan]}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Start my 7-day free trial" }));
    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent("Another trial is unavailable."),
    );
    expect(mocks.push).not.toHaveBeenCalled();
  });
  it("does not let ordinary members initiate billing mutations", () => {
    render(
      <PlansPage
        account={{ email: "fixture@example.invalid", workspaceName: "Fixture" }}
        recovery={recovery}
        canManageBilling={false}
        plans={[plan]}
      />,
    );
    expect(screen.getByRole("status")).toHaveTextContent("Ask a workspace owner");
    expect(screen.getByRole("button", { name: "Continue to checkout" })).toBeDisabled();
    expect(screen.queryByRole("button", { name: /free trial/i })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Sign out and switch account" })).toBeEnabled();
  });
  it("shows account identity even without plans and fences billing while switching", async () => {
    mocks.signOut.mockReturnValue(new Promise(() => {}));
    render(
      <PlansPage
        account={{ email: "fixture@example.invalid", workspaceName: "Fixture" }}
        recovery={recovery}
        canManageBilling
        plans={[plan]}
      />,
    );
    expect(screen.getByRole("region", { name: "Current account" })).toHaveTextContent(
      "fixture@example.invalid",
    );
    fireEvent.click(screen.getByRole("button", { name: "Sign out and switch account" }));
    expect(screen.getByRole("button", { name: "Continue to checkout" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Start my 7-day free trial" })).toBeDisabled();
    expect(mocks.fetch).not.toHaveBeenCalled();
  });
  it("keeps account switching available with an empty catalog", () => {
    render(
      <PlansPage
        account={{ email: "fixture@example.invalid", workspaceName: "Fixture" }}
        recovery={recovery}
        canManageBilling={false}
        plans={[]}
      />,
    );
    expect(screen.getByText("No plans are currently available.")).toBeVisible();
    expect(screen.getByRole("button", { name: "Sign out and switch account" })).toBeEnabled();
  });
  it("prevents account switching during trial creation and restores it after rejection", async () => {
    let finish!: (response: unknown) => void;
    mocks.fetch.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    render(
      <PlansPage
        account={{ email: "fixture@example.invalid", workspaceName: "Fixture" }}
        recovery={recovery}
        canManageBilling
        plans={[plan]}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Start my 7-day free trial" }));
    const switchAccount = screen.getByRole("button", { name: "Sign out and switch account" });
    expect(switchAccount).toBeDisabled();
    fireEvent.click(switchAccount);
    expect(mocks.signOut).not.toHaveBeenCalled();
    finish({ ok: false, json: async () => ({ error: "Trial is unavailable." }) });
    await waitFor(() => expect(switchAccount).toBeEnabled());
    expect(mocks.fetch).toHaveBeenCalledExactlyOnceWith("/api/billing/trial", { method: "POST" });
  });
});
