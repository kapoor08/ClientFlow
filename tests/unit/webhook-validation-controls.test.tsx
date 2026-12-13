import { afterEach, beforeEach, describe, it, expect, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
const mocks = vi.hoisted(() => ({ mutate: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: mocks.error } }));
vi.mock("@/core/webhooks/useCase", () => ({
  useWebhooks: () => ({ data: { webhooks: [] }, isLoading: false, isError: false }),
  useCreateWebhook: () => ({ mutate: mocks.mutate, isPending: false }),
  useUpdateWebhook: () => ({ mutate: vi.fn() }),
  useDeleteWebhook: () => ({ mutate: vi.fn() }),
}));
vi.mock("@/components/settings", async () => ({
  CreateWebhookDialog: (await import("../../components/settings/CreateWebhookDialog"))
    .CreateWebhookDialog,
  WebhookCard: () => null,
}));
import WebhooksPage from "@/app/(protected)/settings/webhooks/page";
beforeEach(() => vi.clearAllMocks());
afterEach(cleanup);
function open() {
  render(<WebhooksPage />);
  fireEvent.click(screen.getByRole("button", { name: "Add Webhook" }));
  fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Endpoint" } });
  fireEvent.change(screen.getByLabelText("Endpoint URL"), {
    target: { value: "https://receiver.example/hooks" },
  });
  fireEvent.click(screen.getByRole("checkbox", { name: "task.created" }));
}
describe("CF-049 webhook form validation", () => {
  it.each([
    ["Name", "x".repeat(201), "Webhook name must be 200 characters or fewer."],
    ["Endpoint URL", "relative-path", "Webhook URL must be an absolute URL."],
  ])("rejects invalid %s before invoking the mutation", (label, value, message) => {
    open();
    fireEvent.change(screen.getByLabelText(label), { target: { value } });
    fireEvent.click(screen.getByRole("button", { name: "Create Webhook" }));
    expect(mocks.mutate).not.toHaveBeenCalled();
    expect(mocks.error).toHaveBeenCalledWith(message);
  });
  it("submits the shared schema's normalized fields", () => {
    open();
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "  Endpoint  " } });
    fireEvent.click(screen.getByRole("button", { name: "Create Webhook" }));
    expect(mocks.mutate).toHaveBeenCalledWith(
      { name: "Endpoint", url: "https://receiver.example/hooks", events: ["task.created"] },
      expect.any(Object),
    );
    expect(mocks.error).not.toHaveBeenCalled();
  });
  it("shows the server destination policy and supplies matching input limits", () => {
    open();
    expect(screen.getByLabelText("Name")).toHaveAttribute("maxlength", "200");
    expect(screen.getByLabelText("Endpoint URL")).toHaveAttribute("maxlength", "2048");
    expect(screen.getByLabelText("Endpoint URL")).toHaveAccessibleDescription(
      "Use a public HTTPS endpoint on port 443, without credentials or a fragment.",
    );
  });
});
