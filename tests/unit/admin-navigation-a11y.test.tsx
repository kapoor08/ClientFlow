import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { axe } from "vitest-axe";
import { Pencil, Eye, Loader2 } from "lucide-react";
vi.mock("next/navigation", () => ({ usePathname: () => "/admin/billing" }));
vi.mock("@/core/auth/repository", () => ({ signOutUser: vi.fn() }));
import { TipButton, TipLink, TooltipProvider } from "@/components/data-table/RowActions";
import { AdminShell } from "@/components/layout/admin/AdminShell";
import { ADMIN_NAV_ITEMS } from "@/constants/admin/navigation";
// jsdom has no layout observer; keep the real tooltip and its focus behavior.
beforeEach(() =>
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  ),
);
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
const user = { name: "Synthetic admin", email: "admin@example.invalid" };

describe("named admin icon actions", () => {
  it("names buttons before tooltip interaction and preserves keyboard activation", async () => {
    const activate = vi.fn();
    const keyboard = userEvent.setup();
    render(
      <TooltipProvider>
        <TipButton label="Edit plan" onClick={activate}>
          <Pencil />
        </TipButton>
      </TooltipProvider>,
    );
    const button = screen.getByRole("button", { name: "Edit plan" });
    await keyboard.tab();
    expect(button).toHaveFocus();
    await keyboard.keyboard("{Enter}");
    await keyboard.keyboard(" ");
    expect(activate).toHaveBeenCalledTimes(2);
  });
  it("retains the button name through loading/disabled states", async () => {
    const activate = vi.fn();
    const { rerender } = render(
      <TooltipProvider>
        <TipButton label="Retry delivery" onClick={activate}>
          <Pencil />
        </TipButton>
      </TooltipProvider>,
    );
    rerender(
      <TooltipProvider>
        <TipButton label="Retry delivery" onClick={activate} disabled>
          <Loader2 />
        </TipButton>
      </TooltipProvider>,
    );
    const button = screen.getByRole("button", { name: "Retry delivery" });
    expect(button).toBeDisabled();
    await userEvent.click(button);
    expect(activate).not.toHaveBeenCalled();
  });
  it("names icon links and preserves their URL and download attributes", () => {
    render(
      <TooltipProvider>
        <TipLink
          href="/fixture.csv"
          label="Download report"
          download="report.csv"
          target="_blank"
          rel="noopener noreferrer"
        >
          <Eye />
        </TipLink>
      </TooltipProvider>,
    );
    const link = screen.getByRole("link", { name: "Download report" });
    expect(link).toHaveAttribute("href", "/fixture.csv");
    expect(link).toHaveAttribute("download", "report.csv");
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
  });
  it("has no axe violations for reusable icon controls", async () => {
    const { container } = render(
      <TooltipProvider>
        <TipButton label="Edit plan" onClick={() => {}}>
          <Pencil />
        </TipButton>
        <TipLink href="/admin/plans" label="View plans">
          <Eye />
        </TipLink>
      </TooltipProvider>,
    );
    expect(await axe(container)).toHaveNoViolations();
  });
});

describe("admin sidebar accessibility", () => {
  it("keeps navigation names, destinations and current-page state across collapse", async () => {
    render(
      <AdminShell user={user}>
        <h1>Billing</h1>
      </AdminShell>,
    );
    const nav = screen.getByRole("navigation", { name: "Platform administration" });
    for (const item of ADMIN_NAV_ITEMS)
      expect(within(nav).getByRole("link", { name: item.label })).toHaveAttribute(
        "href",
        item.href,
      );
    expect(within(nav).getByRole("link", { name: "Billing" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    const collapse = screen.getByRole("button", { name: "Collapse admin sidebar" });
    expect(collapse).toHaveAttribute("aria-expanded", "true");
    expect(collapse).toHaveAttribute("aria-controls", nav.id);
    await userEvent.click(collapse);
    const expand = screen.getByRole("button", { name: "Expand admin sidebar" });
    expect(expand).toHaveAttribute("aria-expanded", "false");
    for (const item of ADMIN_NAV_ITEMS)
      expect(within(nav).getByRole("link", { name: item.label })).toHaveAttribute(
        "href",
        item.href,
      );
    expect(
      within(nav)
        .getAllByRole("link")
        .filter((link) => link.hasAttribute("aria-current")),
    ).toHaveLength(1);
    await userEvent.click(expand);
    expect(screen.getByRole("button", { name: "Collapse admin sidebar" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
  });
  it("has no axe violations while expanded or collapsed and supports keyboard toggling", async () => {
    const keyboard = userEvent.setup();
    const { container } = render(
      <AdminShell user={user}>
        <h1>Billing</h1>
      </AdminShell>,
    );
    expect(await axe(container)).toHaveNoViolations();
    screen.getByRole("button", { name: "Collapse admin sidebar" }).focus();
    await keyboard.keyboard("{Enter}");
    expect(screen.getByRole("button", { name: "Expand admin sidebar" })).toHaveFocus();
    expect(await axe(container)).toHaveNoViolations();
    await keyboard.keyboard(" ");
    expect(screen.getByRole("button", { name: "Collapse admin sidebar" })).toHaveFocus();
  });
});
