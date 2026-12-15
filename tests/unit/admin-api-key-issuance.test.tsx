import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
const mocks = vi.hoisted(() => ({ switchAccount: vi.fn() }));
vi.mock("@/core/auth/repository", () => ({ signOutAndNavigate: mocks.switchAccount }));
vi.mock("@/components/admin/api-keys", () => ({ ApiKeysTable: () => <div>Key review table</div> }));
import AdminApiKeysPage from "@/app/admin/api-keys";
import { buildPaginationMeta } from "@/utils/pagination";

beforeEach(() => vi.resetAllMocks());
afterEach(cleanup);
const show = () =>
  render(<AdminApiKeysPage data={[]} pagination={buildPaginationMeta(0, 1, 20)} />);

describe("platform admin key-issuance guidance", () => {
  it("shows the organization issuance path even when the key list is empty", async () => {
    show();
    expect(
      screen.getByRole("heading", { name: "Create a key in an organization workspace" }),
    ).toBeVisible();
    expect(screen.getByText(/separate organization Owner or Admin account/)).toBeVisible();
    expect(screen.getByText(/Select the intended organization/)).toBeVisible();
    expect(screen.getByRole("link", { name: "organization" })).toHaveAttribute(
      "href",
      "/admin/organizations",
    );
    expect(screen.getByRole("link", { name: "subscription" })).toHaveAttribute(
      "href",
      "/admin/billing",
    );
    // Workspace navigation requires a deliberate account switch, not a link denied by the current session.
    expect(document.querySelector('a[href="/settings/api-keys"]')).toBeNull();
    await userEvent.click(screen.getByText("Use a key for status monitoring"));
    expect(screen.getByText(/A monitoring key grants organization API access/)).toBeVisible();
    expect(screen.getAllByText("STATUS_MONITORING_API_KEY")).toHaveLength(2);
    expect(screen.getByText("X-API-Key")).toBeVisible();
    expect(screen.getByText(/raw value is only displayed once/)).toBeVisible();
    expect(mocks.switchAccount).not.toHaveBeenCalled();
  });

  it("uses the shared logout/navigation boundary and keeps the action disabled until navigation", async () => {
    let complete!: () => void;
    mocks.switchAccount.mockReturnValue(
      new Promise<void>((resolve) => {
        complete = resolve;
      }),
    );
    show();
    await userEvent.click(screen.getByRole("button", { name: "Sign out and switch account" }));
    expect(mocks.switchAccount).toHaveBeenCalledExactlyOnceWith(
      "/auth/sign-in?redirectTo=%2Fsettings%2Fapi-keys",
    );
    expect(screen.getByRole("button", { name: "Switching account..." })).toBeDisabled();
    await act(async () => complete());
    expect(screen.getByRole("button", { name: "Switching account..." })).toBeDisabled();
  });

  it("shows a safe error and permits retry when the shared switch operation fails", async () => {
    mocks.switchAccount.mockRejectedValueOnce(new Error("private provider detail"));
    mocks.switchAccount.mockResolvedValueOnce(null);
    show();
    await userEvent.click(screen.getByRole("button", { name: "Sign out and switch account" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Unable to switch accounts. Please try again.",
    );
    expect(screen.queryByText("private provider detail")).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Sign out and switch account" }));
    await waitFor(() => expect(mocks.switchAccount).toHaveBeenCalledTimes(2));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});
