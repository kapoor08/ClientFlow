import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderToString } from "react-dom/server";
const mocks = vi.hoisted(() => ({ signOut: vi.fn(), error: vi.fn() }));
vi.mock("@/core/auth/repository", () => ({ signOutAndNavigate: mocks.signOut }));
vi.mock("sonner", () => ({ toast: { error: mocks.error } }));
import { AccountAccessControls } from "@/components/auth/AccountAccessControls";

beforeEach(() => vi.resetAllMocks());
afterEach(cleanup);
const account = { email: "owner@example.invalid", workspaceName: "Recovery workspace" };
describe("account switching on access-gated screens", () => {
  it("server renders only reviewed account labels with the action disabled before hydration", () => {
    const html = renderToString(<AccountAccessControls {...account} />);
    expect(html).toContain(account.email);
    expect(html).toContain(account.workspaceName);
    expect(html).toContain('disabled=""');
  });
  it("works without a query provider or workspace and supports keyboard activation", async () => {
    mocks.signOut.mockResolvedValue(null);
    render(<AccountAccessControls email={account.email} />);
    expect(screen.getByRole("region", { name: "Current account" })).toHaveTextContent(
      account.email,
    );
    expect(screen.queryByText(/Workspace:/)).toBeNull();
    const user = userEvent.setup();
    await user.tab();
    await user.keyboard("{Enter}");
    expect(mocks.signOut).toHaveBeenCalledExactlyOnceWith("/auth/sign-in");
    expect(screen.getByRole("button", { name: "Switching account..." })).toBeDisabled();
  });
  it("locks duplicate activations until the shared logout completes and signals the parent", async () => {
    let resolve!: () => void;
    mocks.signOut.mockReturnValue(
      new Promise<void>((done) => {
        resolve = done;
      }),
    );
    const pending = vi.fn();
    render(<AccountAccessControls {...account} onPendingChange={pending} />);
    const button = screen.getByRole("button", { name: "Sign out and switch account" });
    fireEvent.click(button);
    fireEvent.click(button);
    expect(mocks.signOut).toHaveBeenCalledTimes(1);
    expect(pending).toHaveBeenCalledExactlyOnceWith(true);
    await act(async () => resolve());
    expect(button).toBeDisabled();
  });
  it("disables switching while a billing operation is in flight", () => {
    render(<AccountAccessControls {...account} disabled />);
    fireEvent.click(screen.getByRole("button", { name: "Sign out and switch account" }));
    expect(mocks.signOut).not.toHaveBeenCalled();
  });
  it("reports a safe failure and allows retry without echoing provider details", async () => {
    mocks.signOut.mockRejectedValueOnce(new Error("private credential detail"));
    const pending = vi.fn();
    render(<AccountAccessControls {...account} onPendingChange={pending} />);
    fireEvent.click(screen.getByRole("button", { name: "Sign out and switch account" }));
    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent(
        "Unable to switch accounts. Please try again.",
      ),
    );
    expect(mocks.error).toHaveBeenCalledWith("Unable to switch accounts. Please try again.");
    expect(screen.queryByText(/private credential/)).toBeNull();
    expect(pending.mock.calls).toEqual([[true], [false]]);
    mocks.signOut.mockResolvedValue(null);
    fireEvent.click(screen.getByRole("button", { name: "Sign out and switch account" }));
    await waitFor(() => expect(mocks.signOut).toHaveBeenCalledTimes(2));
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
