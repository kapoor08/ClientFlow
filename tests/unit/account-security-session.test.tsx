import { beforeEach, afterEach, describe, it, expect, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
const mocks = vi.hoisted(() => ({
  session: {
    isPending: false,
    error: null as null | { status: number },
    data: { user: { id: "admin" }, session: { id: "old" } } as null | {
      user: { id: string };
      session: { id: string };
    },
  },
  reload: vi.fn(),
  begin: vi.fn(),
}));
vi.mock("@/utils/auth-client", () => ({ authClient: { useSession: () => mocks.session } }));
vi.mock("@/core/infrastructure/document-navigation", () => ({ reloadDocument: mocks.reload }));
vi.mock("@/core/infrastructure/query-transition", () => ({
  registerQueryClient: () => () => {},
  beginQueryTransition: mocks.begin,
  queryTransitionSnapshot: () => ({ blocked: false }),
}));
import { AuthenticatedQueryProvider } from "@/providers/QueryProvider";
const identity = { userId: "admin", sessionId: "old" };
beforeEach(() => {
  vi.clearAllMocks();
  mocks.session.data = { user: { id: "admin" }, session: { id: "old" } };
  mocks.session.error = null;
});
afterEach(cleanup);
describe("account-security session rotation", () => {
  it("retains MFA setup state during same-user rotation only when explicitly allowed", () => {
    const ui = (allow = false) => (
      <AuthenticatedQueryProvider identity={identity} allowSessionRotation={allow}>
        <p>Save backup codes</p>
      </AuthenticatedQueryProvider>
    );
    const view = render(ui(true));
    mocks.session.data = { user: { id: "admin" }, session: { id: "new" } };
    view.rerender(ui(true));
    expect(screen.getByText("Save backup codes")).toBeVisible();
    expect(mocks.reload).not.toHaveBeenCalled();
    view.rerender(ui());
    expect(mocks.reload).toHaveBeenCalledTimes(1);
  });
  it.each(["different-user", "revoked"])("still protects %s sessions", async (kind) => {
    if (kind === "different-user")
      mocks.session.data = { user: { id: "other" }, session: { id: "new" } };
    else {
      mocks.session.data = null;
      mocks.session.error = { status: 401 };
    }
    render(
      <AuthenticatedQueryProvider identity={identity} allowSessionRotation>
        <p>Private controls</p>
      </AuthenticatedQueryProvider>,
    );
    await waitFor(() => expect(mocks.reload).toHaveBeenCalled());
    expect(screen.queryByText("Private controls")).not.toBeInTheDocument();
  });
});
