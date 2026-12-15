import { beforeEach, afterEach, describe, it, expect, vi } from "vitest";
import { act, cleanup, render, screen, within, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { axe } from "vitest-axe";
const mocks = vi.hoisted(() => ({ fetch: vi.fn(), refresh: vi.fn(), success: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: mocks.refresh }) }));
vi.mock("sonner", () => ({ toast: { success: mocks.success } }));
import { ApiKeyActions } from "@/components/admin/api-keys/ApiKeyActions";
import { WebhookActions } from "@/components/admin/webhooks/WebhookActions";
const success = () => ({ ok: true, status: 200, json: async () => ({ ok: true }) });
const key = () => (
  <ApiKeyActions
    keyId="key-fixture"
    keyName="Monitoring"
    keyPrefix="cf_public"
    orgName="Acme"
    isActive
  />
);
const webhook = () => (
  <WebhookActions webhookId="hook-fixture" webhookName="Notifications" orgName="Acme" isActive />
);
const cases = [
  {
    show: key,
    trigger: "Revoke",
    title: "Revoke API key?",
    confirm: "Revoke key",
    target: "Monitoring",
    method: "PATCH",
    endpoint: "/api/admin/api-keys/key-fixture",
    body: { action: "revoke" },
  },
  {
    show: key,
    trigger: "Delete",
    title: "Delete API key?",
    confirm: "Delete key",
    target: "Monitoring",
    method: "DELETE",
    endpoint: "/api/admin/api-keys/key-fixture",
    body: undefined,
  },
  {
    show: webhook,
    trigger: "Deactivate",
    title: "Deactivate webhook?",
    confirm: "Deactivate webhook",
    target: "Notifications",
    method: "PATCH",
    endpoint: "/api/admin/webhooks/hook-fixture",
    body: { action: "deactivate" },
  },
  {
    show: webhook,
    trigger: "Delete",
    title: "Delete webhook?",
    confirm: "Delete webhook",
    target: "Notifications",
    method: "DELETE",
    endpoint: "/api/admin/webhooks/hook-fixture",
    body: undefined,
  },
];
beforeEach(() => {
  vi.resetAllMocks();
  mocks.fetch.mockResolvedValue(success());
  vi.stubGlobal("fetch", mocks.fetch);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
it("passes supported axe checks for a named confirmation with safe initial focus", async () => {
  render(key());
  await userEvent.click(screen.getByRole("button", { name: "Delete" }));
  expect(await axe(document.body)).toHaveNoViolations();
});
it("keeps revocation and deactivation unavailable for inactive rows", () => {
  render(
    <>
      <ApiKeyActions
        keyId="key-fixture"
        keyName="Monitoring"
        keyPrefix="cf_public"
        orgName="Acme"
        isActive={false}
      />
      <WebhookActions
        webhookId="hook-fixture"
        webhookName="Notifications"
        orgName="Acme"
        isActive={false}
      />
    </>,
  );
  expect(screen.queryByRole("button", { name: "Revoke" })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Deactivate" })).not.toBeInTheDocument();
  expect(screen.getAllByRole("button", { name: "Delete" })).toHaveLength(2);
  expect(mocks.fetch).not.toHaveBeenCalled();
});
describe.each(cases)("confirmation for $title", (testCase) => {
  async function open() {
    render(testCase.show());
    const trigger = screen.getByRole("button", { name: testCase.trigger });
    await userEvent.click(trigger);
    const dialog = screen.getByRole("alertdialog", { name: testCase.title });
    return { dialog, trigger };
  }
  it("identifies the target, focuses Cancel and sends no request when canceled or escaped", async () => {
    const { dialog, trigger } = await open();
    expect(dialog).toHaveAccessibleDescription(expect.stringContaining(testCase.target));
    expect(dialog).toHaveTextContent("Acme");
    expect(mocks.fetch).not.toHaveBeenCalled();
    expect(within(dialog).getByRole("button", { name: "Cancel" })).toHaveFocus();
    await userEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(trigger).toHaveFocus());
    await userEvent.click(trigger);
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    expect(mocks.fetch).not.toHaveBeenCalled();
    expect(mocks.refresh).not.toHaveBeenCalled();
  });
  it("sends exactly the intended request only after confirmation", async () => {
    const { dialog } = await open();
    expect(mocks.fetch).not.toHaveBeenCalled();
    await userEvent.click(within(dialog).getByRole("button", { name: testCase.confirm }));
    await waitFor(() => expect(mocks.refresh).toHaveBeenCalledOnce());
    expect(mocks.fetch).toHaveBeenCalledOnce();
    const [url, init] = mocks.fetch.mock.calls[0];
    expect(url).toBe(testCase.endpoint);
    expect(init.method).toBe(testCase.method);
    expect(init.body ? JSON.parse(init.body) : undefined).toEqual(testCase.body);
    expect(mocks.success).toHaveBeenCalledOnce();
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });
  it("retains the dialog on permission failure and allows an explicit retry", async () => {
    mocks.fetch.mockResolvedValueOnce({ ok: false, status: 403 });
    const { dialog } = await open();
    await userEvent.click(within(dialog).getByRole("button", { name: testCase.confirm }));
    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent("Sign in with a platform-admin account"),
    );
    expect(mocks.refresh).not.toHaveBeenCalled();
    expect(mocks.success).not.toHaveBeenCalled();
    await userEvent.click(within(dialog).getByRole("button", { name: testCase.confirm }));
    await waitFor(() => expect(mocks.refresh).toHaveBeenCalledOnce());
    expect(mocks.fetch).toHaveBeenCalledTimes(2);
  });
});
it("blocks duplicate requests and dismissal while confirmation is pending", async () => {
  let finish!: (value: ReturnType<typeof success>) => void;
  mocks.fetch.mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  render(key());
  await userEvent.click(screen.getByRole("button", { name: "Delete" }));
  const dialog = screen.getByRole("alertdialog");
  await userEvent.dblClick(within(dialog).getByRole("button", { name: "Delete key" }));
  expect(mocks.fetch).toHaveBeenCalledOnce();
  expect(dialog).toHaveAttribute("aria-busy", "true");
  expect(within(dialog).getByRole("button", { name: "Cancel" })).toBeDisabled();
  expect(within(dialog).getByRole("button", { name: "Deleting…" })).toBeDisabled();
  await userEvent.keyboard("{Escape}");
  expect(dialog).toBeVisible();
  await act(async () => finish(success()));
  await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
  expect(mocks.fetch).toHaveBeenCalledOnce();
});
it.each([404, 409, 429, 500])(
  "keeps status %s failures actionable without exposing response bodies",
  async (status) => {
    mocks.fetch.mockResolvedValue({
      ok: false,
      status,
      json: async () => ({ error: "private database parameters" }),
    });
    render(key());
    await userEvent.click(screen.getByRole("button", { name: "Delete" }));
    await userEvent.click(
      within(screen.getByRole("alertdialog")).getByRole("button", { name: "Delete key" }),
    );
    const error = await screen.findByRole("alert");
    expect(error).not.toHaveTextContent("private");
    expect(error.textContent).toMatch(/Refresh|Wait/);
    expect(mocks.refresh).not.toHaveBeenCalled();
  },
);
it("does not mistake a successful HTTP response with an invalid payload for a confirmed mutation", async () => {
  mocks.fetch.mockResolvedValue({
    ok: true,
    status: 200,
    json: async () => ({ error: "private details" }),
  });
  render(webhook());
  await userEvent.click(screen.getByRole("button", { name: "Delete" }));
  await userEvent.click(
    within(screen.getByRole("alertdialog")).getByRole("button", { name: "Delete webhook" }),
  );
  expect(await screen.findByRole("alert")).toHaveTextContent("Unable to confirm");
  expect(mocks.success).not.toHaveBeenCalled();
});
it("reports uncertain network failures without exposing exception details", async () => {
  mocks.fetch.mockRejectedValue(new Error("private provider credentials"));
  render(key());
  await userEvent.click(screen.getByRole("button", { name: "Delete" }));
  await userEvent.click(
    within(screen.getByRole("alertdialog")).getByRole("button", { name: "Delete key" }),
  );
  const error = await screen.findByRole("alert");
  expect(error).toHaveTextContent("check this item's state before retrying");
  expect(error).not.toHaveTextContent("private");
  expect(mocks.success).not.toHaveBeenCalled();
  expect(mocks.refresh).not.toHaveBeenCalled();
});
