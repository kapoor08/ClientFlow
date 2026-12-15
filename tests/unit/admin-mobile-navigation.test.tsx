import { beforeEach, afterEach, describe, it, expect, vi } from "vitest";
import { act, cleanup, render, screen, within, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { axe } from "vitest-axe";
const environment = vi.hoisted(() => ({ pathname: "/admin/billing", desktop: false }));
vi.mock("next/navigation", () => ({ usePathname: () => environment.pathname }));
vi.mock("@/core/auth/repository", () => ({ signOutUser: vi.fn() }));
import { AdminShell } from "@/components/layout/admin/AdminShell";
import { ADMIN_NAV_ITEMS } from "@/constants/admin/navigation";
const listeners = new Set<() => void>();
const user = { name: "Synthetic admin", email: "admin@example.invalid" };
const shell = () => (
  <AdminShell user={user}>
    <h1>Billing</h1>
  </AdminShell>
);
beforeEach(() => {
  environment.pathname = "/admin/billing";
  environment.desktop = false;
  listeners.clear();
  vi.stubGlobal("matchMedia", () => ({
    get matches() {
      return environment.desktop;
    },
    addEventListener: (_name: string, listener: () => void) => listeners.add(listener),
    removeEventListener: (_name: string, listener: () => void) => listeners.delete(listener),
  }));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
async function open() {
  const trigger = screen.getByRole("button", { name: "Open admin navigation" });
  await userEvent.click(trigger);
  const dialog = await screen.findByRole("dialog", { name: "Admin navigation" });
  return { trigger, dialog };
}
describe("mobile admin navigation", () => {
  it("opens a named modal with every destination and returns focus after Escape", async () => {
    render(shell());
    const { trigger, dialog } = await open();
    expect(trigger).toHaveAttribute("aria-expanded", "true");
    const nav = within(dialog).getByRole("navigation", { name: "Mobile platform administration" });
    for (const item of ADMIN_NAV_ITEMS)
      expect(within(nav).getByRole("link", { name: item.label })).toHaveAttribute(
        "href",
        item.href,
      );
    expect(within(nav).getByRole("link", { name: "Billing" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    await waitFor(() => expect(trigger).toHaveFocus());
    expect(trigger).toHaveAttribute("aria-expanded", "false");
  });
  it("closes with its explicit close control", async () => {
    render(shell());
    await open();
    await userEvent.click(screen.getByRole("button", { name: "Close admin navigation" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });
  it("closes after selecting the current destination", async () => {
    render(shell());
    const { dialog } = await open();
    const link = within(dialog).getByRole("link", { name: "Billing" });
    link.addEventListener("click", (event) => event.preventDefault()); // Routing is checked in Chromium.
    await userEvent.click(link);
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });
  it("dismisses on external route changes", async () => {
    const view = render(shell());
    await open();
    environment.pathname = "/admin/plans";
    view.rerender(shell());
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });
  it("dismisses on resize to desktop and removes its media listener", async () => {
    render(shell());
    await open();
    expect(listeners.size).toBe(1);
    act(() => {
      environment.desktop = true;
      listeners.forEach((listener) => listener());
    });
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(listeners.size).toBe(0);
    await waitFor(() =>
      expect(
        within(screen.getByRole("navigation", { name: "Platform administration" })).getByRole(
          "link",
          { name: "Billing" },
        ),
      ).toHaveFocus(),
    );
  });
  it("traps keyboard focus and passes supported axe checks while open", async () => {
    render(shell());
    const { dialog } = await open();
    expect(dialog).toContainElement(document.activeElement as HTMLElement);
    const keyboard = userEvent.setup();
    await keyboard.tab({ shift: true });
    expect(dialog).toContainElement(document.activeElement as HTMLElement);
    await keyboard.tab();
    expect(dialog).toContainElement(document.activeElement as HTMLElement);
    expect(await axe(document.body)).toHaveNoViolations();
  });
});
