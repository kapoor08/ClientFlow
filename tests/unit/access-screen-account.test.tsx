import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
const mocks = vi.hoisted(() => ({ session: vi.fn(), organization: vi.fn() }));
vi.mock("@/server/auth/session", () => ({ getServerSession: mocks.session }));
vi.mock("@/server/organization-settings", () => ({
  getOrganizationSettingsContextForUser: mocks.organization,
}));
vi.mock("@/server/actions/onboarding", () => ({ finishOnboardingAction: vi.fn() }));
vi.mock("@/core/auth/repository", () => ({ signOutAndNavigate: vi.fn() }));
vi.mock("@/providers/QueryProvider", () => ({
  AuthenticatedQueryProvider: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("@/server/security/ip-allowlist", () => ({
  getClientIp: () => "192.0.2.1",
  isIpAllowed: () => false,
}));
import OnboardingLayout from "@/app/(onboarding)/layout";
import Unauthorized from "@/app/unauthorized";
import IpBlockedPage from "@/app/ip-blocked/page";
beforeEach(() => {
  vi.clearAllMocks();
  mocks.session.mockResolvedValue({
    user: { id: "fixture", email: "fixture@example.invalid" },
    session: { id: "fixture-session" },
  });
  mocks.organization.mockResolvedValue(null);
});
afterEach(cleanup);
describe("server account labels on access screens", () => {
  it("keeps account switching outside onboarding forms when no organization exists", async () => {
    render(await OnboardingLayout({ children: <p>Setup content</p> }));
    const account = screen.getByRole("region", { name: "Current account" });
    expect(account).toHaveTextContent("fixture@example.invalid");
    expect(account.closest("form")).toBeNull();
    expect(screen.getByText("Setup content")).toBeVisible();
  });
  it("shows account switching for an authenticated access denial", async () => {
    render(await Unauthorized());
    expect(screen.getByRole("region", { name: "Current account" })).toHaveTextContent(
      "fixture@example.invalid",
    );
    expect(screen.queryByRole("link", { name: "Sign In" })).toBeNull();
  });
  it("retains the sign-in link for an anonymous access denial", async () => {
    mocks.session.mockResolvedValue(null);
    render(await Unauthorized());
    expect(screen.getByRole("link", { name: "Sign In" })).toHaveAttribute("href", "/auth/sign-in");
    expect(screen.queryByRole("region", { name: "Current account" })).toBeNull();
  });
  it("shows the current account when IP access is denied to a full session", async () => {
    mocks.organization.mockResolvedValue({ ipAllowlist: ["198.51.100.0/24"] });
    render(await IpBlockedPage());
    expect(screen.getByRole("region", { name: "Current account" })).toHaveTextContent(
      "fixture@example.invalid",
    );
    expect(mocks.session).toHaveBeenCalledWith({ action: "authentication" });
  });
  it("does not invent an identity when the IP-blocked screen has no full session", async () => {
    mocks.session.mockResolvedValue(null);
    render(await IpBlockedPage());
    expect(screen.queryByRole("region", { name: "Current account" })).toBeNull();
    expect(screen.getByRole("link", { name: "Back to Sign In" })).toBeVisible();
  });
});
