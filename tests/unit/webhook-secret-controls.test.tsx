import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
const mocks = vi.hoisted(() => ({ fetch: vi.fn(), copy: vi.fn(), error: vi.fn(), query: vi.fn() }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: mocks.error } }));
vi.mock("@/components/ui/tooltip", () => ({
  TooltipProvider: ({ children }: { children: ReactNode }) => <>{children}</>,
  Tooltip: ({ children }: { children: ReactNode }) => <>{children}</>,
  TooltipTrigger: ({ children }: { children: ReactNode }) => <>{children}</>,
  TooltipContent: () => null,
}));
vi.mock("@/core/webhooks/useCase", () => ({
  useWebhooks: mocks.query,
  useCreateWebhook: () => ({ mutate: vi.fn(), isPending: false }),
  useUpdateWebhook: () => ({ mutate: vi.fn(), isPending: false }),
  useDeleteWebhook: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock("@/components/settings", async () => ({
  WebhookCard: (await import("../../components/settings/WebhookCard")).WebhookCard,
  CreateWebhookDialog: () => null,
}));
import { WebhookCard } from "@/components/settings/WebhookCard";
import WebhooksPage from "@/app/(protected)/settings/webhooks/page";
const secret = "wh_UI_SENTINEL_SECRET";
const item = {
  id: "hook-a",
  name: "Endpoint",
  url: "https://receiver.example/hooks",
  events: ["task.created"],
  isActive: true,
  lastTriggeredAt: null,
  createdAt: "2026-11-22T00:00:00.000Z",
};
function card() {
  return render(<WebhookCard webhook={item} onToggle={vi.fn()} onDelete={vi.fn()} />);
}
async function reveal() {
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Reveal signing secret" }));
  });
}
beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(document, "hidden", "get").mockReturnValue(false);
  vi.stubGlobal("fetch", mocks.fetch);
  mocks.fetch.mockResolvedValue({ ok: true, json: async () => ({ secret }) });
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText: mocks.copy },
  });
  mocks.copy.mockResolvedValue(undefined);
  mocks.query.mockReturnValue({ data: { webhooks: [item] }, isLoading: false, isError: false });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
describe("on-demand signing secret controls", () => {
  it("does not fetch, display or offer copying a cached secret on initial render", () => {
    const legacyItem = { ...item, secret };
    render(<WebhookCard webhook={legacyItem} onToggle={vi.fn()} onDelete={vi.fn()} />);
    expect(screen.getByText("Signing secret hidden")).toBeInTheDocument();
    expect(screen.queryByText(secret)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Copy signing secret" })).not.toBeInTheDocument();
    expect(mocks.fetch).not.toHaveBeenCalled();
  });
  it("reveals by explicit POST, permits explicit copy, and fetches again after hiding", async () => {
    card();
    await reveal();
    expect(mocks.fetch).toHaveBeenCalledExactlyOnceWith(
      "/api/webhooks/hook-a/secret",
      expect.objectContaining({ method: "POST" }),
    );
    expect(screen.getByText(secret)).toBeInTheDocument();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Copy signing secret" }));
    });
    expect(mocks.copy).toHaveBeenCalledExactlyOnceWith(secret);
    fireEvent.click(screen.getByRole("button", { name: "Hide signing secret" }));
    expect(screen.queryByText(secret)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Copy signing secret" })).not.toBeInTheDocument();
    await reveal();
    expect(mocks.fetch).toHaveBeenCalledTimes(2);
  });
  it.each([403, 404, 500])(
    "does not display or copy response secrets after HTTP %s",
    async (status) => {
      mocks.fetch.mockResolvedValue({
        ok: false,
        status,
        json: async () => ({ secret, error: "Denied" }),
      });
      card();
      await reveal();
      expect(screen.queryByText(secret)).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Copy signing secret" })).not.toBeInTheDocument();
      expect(mocks.error).toHaveBeenCalledWith("Unable to reveal signing secret.");
    },
  );
  it("clears the revealed value after 60 seconds", async () => {
    vi.useFakeTimers();
    card();
    await reveal();
    expect(screen.getByText(secret)).toBeInTheDocument();
    act(() => vi.advanceTimersByTime(60_000));
    expect(screen.queryByText(secret)).not.toBeInTheDocument();
  });
  it("clears the revealed value when the tab is hidden", async () => {
    card();
    await reveal();
    vi.spyOn(document, "hidden", "get").mockReturnValue(true);
    fireEvent(document, new Event("visibilitychange"));
    expect(screen.queryByText(secret)).not.toBeInTheDocument();
  });
  it("discards a reveal response that arrives after unmount", async () => {
    let complete!: (value: unknown) => void;
    mocks.fetch.mockReturnValue(
      new Promise((resolve) => {
        complete = resolve;
      }),
    );
    const view = card();
    fireEvent.click(screen.getByRole("button", { name: "Reveal signing secret" }));
    expect(screen.getByRole("button", { name: "Reveal signing secret" })).toBeDisabled();
    view.unmount();
    await act(async () => {
      complete({ ok: true, json: async () => ({ secret }) });
    });
    card();
    expect(screen.queryByText(secret)).not.toBeInTheDocument();
    expect(mocks.fetch).toHaveBeenCalledOnce();
  });
  it("hides cached cards and management controls when the list is denied", () => {
    mocks.query.mockReturnValue({
      data: { webhooks: [{ ...item, secret }] },
      isLoading: false,
      isError: true,
      error: new Error("Only workspace administrators can manage webhooks."),
    });
    render(<WebhooksPage />);
    expect(screen.getByRole("alert")).toHaveTextContent("Only workspace administrators");
    expect(screen.queryByText("Endpoint")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Reveal signing secret" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Add Webhook/ })).not.toBeInTheDocument();
    expect(mocks.fetch).not.toHaveBeenCalled();
  });
});
