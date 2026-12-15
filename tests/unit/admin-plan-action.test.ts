import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  session: vi.fn(),
  change: vi.fn(),
  extend: vi.fn(),
  cancel: vi.fn(),
  revalidate: vi.fn(),
  diagnostic: vi.fn(),
}));
vi.mock("@/server/auth/session", () => ({ getServerSession: mocks.session }));
vi.mock("@/server/admin/billing", () => ({
  changeSubscriptionPlan: mocks.change,
  extendTrial: mocks.extend,
  setCancelAtPeriodEnd: mocks.cancel,
}));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidate }));
vi.mock("@/server/observability/diagnostics", () => ({ reportDiagnostic: mocks.diagnostic }));
import {
  changePlanAction,
  extendTrialAction,
  cancelAtPeriodEndAction,
} from "@/server/actions/admin/billing";
import { DomainError } from "@/server/domain-errors";
const input = { subscriptionId: "sub", newPlanId: "plan", reason: "Support override" };
beforeEach(() => {
  vi.resetAllMocks();
  mocks.session.mockResolvedValue({ user: { id: "admin", isPlatformAdmin: true } });
});

describe("admin cancellation action", () => {
  it.each([true, false])("forwards %s and authenticated actor", async (value) => {
    expect(await cancelAtPeriodEndAction("sub", value)).toEqual({});
    expect(mocks.cancel).toHaveBeenCalledWith("sub", value, "admin");
    expect(mocks.revalidate).toHaveBeenCalledWith("/admin/billing");
  });
  it("rejects unauthorized requests", async () => {
    mocks.session.mockResolvedValue(null);
    expect(await cancelAtPeriodEndAction("sub", true)).toEqual({ error: "Unauthorized." });
    expect(mocks.cancel).not.toHaveBeenCalled();
  });
  it("rejects invalid IDs and non-boolean values", async () => {
    expect(await cancelAtPeriodEndAction("", true)).toHaveProperty("error");
    expect(await cancelAtPeriodEndAction("sub", "false" as unknown as boolean)).toHaveProperty(
      "error",
    );
    expect(mocks.cancel).not.toHaveBeenCalled();
  });
  it("returns expected domain errors without success revalidation", async () => {
    mocks.cancel.mockRejectedValue(
      DomainError.conflict("Stripe confirmed the change, but local confirmation failed."),
    );
    expect(await cancelAtPeriodEndAction("sub", true)).toEqual({
      error: "Stripe confirmed the change, but local confirmation failed.",
    });
    expect(mocks.revalidate).not.toHaveBeenCalled();
  });
  it("hides provider errors and warns that the result is unconfirmed", async () => {
    mocks.cancel.mockRejectedValue(new Error("private provider credentials"));
    expect(await cancelAtPeriodEndAction("sub", true)).toEqual({
      error: "Unable to confirm the change. Refresh billing and check Stripe before retrying.",
    });
    expect(mocks.revalidate).not.toHaveBeenCalled();
  });
});
describe("admin plan-change action", () => {
  it.each([null, { user: { id: "owner", isPlatformAdmin: false } }])(
    "denies non-platform actors",
    async (session) => {
      mocks.session.mockResolvedValue(session);
      expect(await changePlanAction(input)).toEqual({ error: "Unauthorized." });
      expect(mocks.change).not.toHaveBeenCalled();
    },
  );
  it("validates inputs before invoking the service", async () => {
    expect(await changePlanAction({ ...input, newPlanId: "" })).toHaveProperty("error");
    expect(mocks.change).not.toHaveBeenCalled();
  });
  it("returns expected domain failures without treating them as successful changes", async () => {
    mocks.change.mockRejectedValue(DomainError.validation("The selected plan is inactive."));
    expect(await changePlanAction(input)).toEqual({ error: "The selected plan is inactive." });
    expect(mocks.revalidate).not.toHaveBeenCalled();
  });
  it("does not expose unexpected database/provider errors", async () => {
    mocks.change.mockRejectedValue(new Error("private SQL parameters"));
    expect(await changePlanAction(input)).toEqual({
      error: "Unable to change the plan. Please try again.",
    });
    expect(mocks.diagnostic).toHaveBeenCalledOnce();
    expect(mocks.revalidate).not.toHaveBeenCalled();
  });
  it("changes the requested plan for the authenticated actor and refreshes billing", async () => {
    expect(await changePlanAction(input)).toEqual({});
    expect(mocks.change).toHaveBeenCalledWith("sub", "plan", "admin", "Support override");
    expect(mocks.session).toHaveBeenCalledWith({ action: "platform-admin" });
    expect(mocks.revalidate).toHaveBeenCalledWith("/admin/billing");
  });
});

describe.each([
  {
    name: "plan change",
    action: changePlanAction,
    service: mocks.change,
    values: input,
    args: ["sub", "plan", "admin", "Customer request"],
  },
  {
    name: "trial extension",
    action: extendTrialAction,
    service: mocks.extend,
    values: { subscriptionId: "sub", days: 7, reason: "Customer request" },
    args: ["sub", 7, "admin", "Customer request"],
  },
])("$name audit reason boundary", ({ action, service, values, args }) => {
  it("passes the trimmed reason and authenticated actor to the service", async () => {
    expect(await action({ ...values, reason: "  Customer request  " })).toEqual({});
    expect(service).toHaveBeenCalledWith(...args);
  });
  it.each(["", "   ", "ab", "x".repeat(501)])("rejects invalid reasons %#", async (reason) => {
    expect(await action({ ...values, reason })).toHaveProperty("error");
    expect(service).not.toHaveBeenCalled();
    expect(mocks.revalidate).not.toHaveBeenCalled();
  });
  it("rejects non-platform actors", async () => {
    mocks.session.mockResolvedValue({ user: { id: "owner", isPlatformAdmin: false } });
    expect(await action(values)).toEqual({ error: "Unauthorized." });
    expect(service).not.toHaveBeenCalled();
  });
  it("returns domain failures without revalidating", async () => {
    service.mockRejectedValue(DomainError.conflict("Refresh billing and try again."));
    expect(await action(values)).toEqual({ error: "Refresh billing and try again." });
    expect(mocks.revalidate).not.toHaveBeenCalled();
  });
  it("hides unexpected audit errors and does not report success", async () => {
    service.mockRejectedValue(new Error("private database details"));
    const result = await action(values);
    expect(result.error).toContain("Please try again.");
    expect(result.error).not.toContain("private");
    expect(mocks.revalidate).not.toHaveBeenCalled();
  });
});
