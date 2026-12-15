// @vitest-environment node
import { beforeEach, describe, it, expect, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  session: vi.fn(),
  context: vi.fn(),
  recovery: vi.fn(),
  trial: vi.fn(),
  plan: vi.fn(),
  checkout: vi.fn(),
}));
vi.mock("@/server/auth/session", () => ({ getServerSession: mocks.session }));
vi.mock("@/db/schema", () => import("../../db/schema"));
vi.mock("@/db/auth-schema", () => import("../../db/auth-schema"));
vi.mock("@/server/organization-settings", () => ({
  getOrganizationSettingsContextForUser: mocks.context,
}));
vi.mock("@/server/subscription/recovery", () => ({
  getBillingRecovery: mocks.recovery,
  startInitialTrial: mocks.trial,
}));
vi.mock("@/server/db/tenant-db", () => ({
  dbForTenant: () => ({
    select: () => ({ from: () => ({ where: () => ({ limit: mocks.plan }) }) }),
  }),
}));
vi.mock("@/server/third-party/stripe", () => ({
  stripe: { checkout: { sessions: { create: mocks.checkout } } },
  STRIPE_PRICE_MAP: { professional: "price_legacy" },
  withStripeBreaker: (_name: string, fn: () => unknown) => fn(),
  StripeCircuitOpenError: class extends Error {},
}));
import { POST as trial } from "@/app/api/billing/trial/route";
import { POST as checkout } from "@/app/api/billing/checkout/route";
import { DomainError } from "@/server/domain-errors";
const request = (planCode = "professional") =>
  new Request("http://localhost/api/billing/checkout", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ planCode, organizationId: "attacker-org" }),
  });
beforeEach(() => {
  vi.clearAllMocks();
  mocks.session.mockResolvedValue({ user: { id: "actor", email: "synthetic@example.invalid" } });
  mocks.context.mockResolvedValue({ organizationId: "verified-org", canManageSettings: true });
  mocks.recovery.mockResolvedValue({ canCheckout: true });
  mocks.plan.mockResolvedValue([{ stripeMonthlyPriceId: "price_fixture", isActive: true }]);
  mocks.checkout.mockResolvedValue({ url: "https://checkout.stripe.com/synthetic" });
  mocks.trial.mockResolvedValue({ ok: true, hasAccess: true });
});
describe("billing recovery API boundaries", () => {
  it("reports canceled-trial ineligibility explicitly without success", async () => {
    mocks.trial.mockRejectedValue(
      new DomainError("Another trial is unavailable.", 409, "TRIAL_INELIGIBLE"),
    );
    const response = await trial();
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: "TRIAL_INELIGIBLE" });
  });
  it("confirms trial access and scopes the mutation to the verified workspace", async () => {
    const response = await trial();
    expect(await response.json()).toEqual({ ok: true, hasAccess: true });
    expect(mocks.trial).toHaveBeenCalledWith("verified-org");
  });
  it("does not create checkout when the current subscription requires management", async () => {
    mocks.recovery.mockResolvedValue({ canCheckout: false });
    const response = await checkout(request());
    expect(response.status).toBe(409);
    expect(mocks.checkout).not.toHaveBeenCalled();
  });
  it("uses a real active catalog plan and server-controlled organization metadata", async () => {
    const response = await checkout(request());
    expect(response.status).toBe(200);
    expect(mocks.checkout).toHaveBeenCalledWith(
      expect.objectContaining({
        metadata: { organizationId: "verified-org", planCode: "professional" },
        line_items: [{ price: "price_fixture", quantity: 1 }],
      }),
    );
  });
  it.each(["missing", "free"])(
    "rejects %s plan instead of accepting environment fallback alone",
    async (code) => {
      mocks.plan.mockResolvedValue(
        code === "missing" ? [] : [{ stripeMonthlyPriceId: "price_free", isActive: true }],
      );
      expect((await checkout(request(code === "missing" ? "professional" : "free"))).status).toBe(
        404,
      );
      expect(mocks.checkout).not.toHaveBeenCalled();
    },
  );
  it.each(["trial", "checkout"])("denies ordinary-member %s", async (kind) => {
    mocks.context.mockResolvedValue({ organizationId: "verified-org", canManageSettings: false });
    const response = kind === "trial" ? await trial() : await checkout(request());
    expect(response.status).toBe(403);
    expect(mocks.trial).not.toHaveBeenCalled();
    expect(mocks.checkout).not.toHaveBeenCalled();
  });
});
