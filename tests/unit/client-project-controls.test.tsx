import { beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import type { ClientListItemDto as ClientListItem } from "@/shared/contracts/clients";
import type { ProjectListItem } from "@/server/projects";
vi.mock("next/link", () => ({
  default: ({ href, children }: { href: string; children: ReactNode }) => (
    <a href={href}>{children}</a>
  ),
}));

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ refresh: vi.fn() }),
}));
vi.mock("nuqs", () => {
  const parser = { withDefault: () => parser, withOptions: () => parser };
  return { parseAsString: parser, useQueryState: () => ["", vi.fn()] };
});
vi.mock("@/core/auth", () => ({ getUserInitials: () => "R" }));
vi.mock("@/core/clients/useCase", () => ({ useDeleteClient: () => ({ mutateAsync: vi.fn() }) }));
vi.mock("@/core/projects/useCase", () => ({ useDeleteProject: () => ({ mutateAsync: vi.fn() }) }));
vi.mock("@/server/actions/clients", () => ({ loadMoreClientsAction: vi.fn() }));
vi.mock("@/server/actions/projects", () => ({ loadMoreProjectsAction: vi.fn() }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/components/data-table", () => ({
  DataTable: ({
    data,
    columns,
    emptyAction,
  }: {
    data: unknown[];
    columns: Array<{ key: string; cell: (row: unknown) => ReactNode }>;
    emptyAction: ReactNode;
  }) => (
    <div>
      {data.length
        ? columns.find((column) => column.key === "actions")!.cell(data[0])
        : emptyAction}
    </div>
  ),
  DateRangeFilter: () => null,
  FiltersPopover: () => null,
  RowActions: ({ editHref, onDelete }: { editHref?: string; onDelete?: () => void }) => (
    <>
      {editHref && <a href={editHref}>Edit record</a>}
      {onDelete && <button onClick={onDelete}>Delete record</button>}
    </>
  ),
}));
vi.mock("@/components/data-table/RowActions", () => ({
  TooltipProvider: ({ children }: { children: ReactNode }) => <>{children}</>,
  TipButton: ({
    label,
    onClick,
    disabled,
  }: {
    label: string;
    onClick: () => void;
    disabled: boolean;
  }) => (
    <button onClick={onClick} disabled={disabled}>
      {label}
    </button>
  ),
}));

import { ClientsTable } from "@/components/tables/ClientsTable";
import { ProjectsTable } from "@/components/tables/ProjectsTable";
import { buildPaginationMeta } from "@/utils/pagination";
const pagination = buildPaginationMeta(1, 1, 10);
const client = { id: "row-a", name: "Record" } as ClientListItem;
const project = { id: "row-a", name: "Record" } as ProjectListItem;
const capabilities = [
  { name: "read-only", canCreate: false, canEdit: false, canDelete: false },
  { name: "create-only", canCreate: true, canEdit: false, canDelete: false },
  { name: "edit-only", canCreate: false, canEdit: true, canDelete: false },
  { name: "delete-only", canCreate: false, canEdit: false, canDelete: true },
  { name: "full", canCreate: true, canEdit: true, canDelete: true },
];
describe("CF-010: action-specific client/project controls", () => {
  beforeEach(() => cleanup());
  it.each(capabilities)("client controls for $name", (flags) => {
    const view = render(<ClientsTable clients={[client]} pagination={pagination} {...flags} />);
    expect(!!screen.queryByRole("link", { name: "Edit record" })).toBe(flags.canEdit);
    expect(!!screen.queryByRole("button", { name: "Delete record" })).toBe(flags.canDelete);
    view.rerender(<ClientsTable clients={[]} pagination={pagination} {...flags} />);
    expect(!!screen.queryByRole("link", { name: "Create Client" })).toBe(flags.canCreate);
  });
  it.each(capabilities)("project controls for $name", (flags) => {
    const view = render(<ProjectsTable projects={[project]} pagination={pagination} {...flags} />);
    expect(!!screen.queryByRole("link", { name: "Edit record" })).toBe(flags.canEdit);
    expect(!!screen.queryByRole("button", { name: "Delete record" })).toBe(flags.canDelete);
    view.rerender(<ProjectsTable projects={[]} pagination={pagination} {...flags} />);
    expect(!!screen.queryByRole("link", { name: "Create Project" })).toBe(flags.canCreate);
  });
  it.each(capabilities)("archived project restore for $name", (flags) => {
    render(<ProjectsTable projects={[project]} pagination={pagination} archivedOnly {...flags} />);
    expect(!!screen.queryByRole("button", { name: "Restore project" })).toBe(flags.canDelete);
    expect(screen.queryByRole("link", { name: "Edit record" })).not.toBeInTheDocument();
  });
});
