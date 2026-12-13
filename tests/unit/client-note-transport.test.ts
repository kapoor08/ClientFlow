// @vitest-environment node
import { isValidElement, type ReactElement } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ClientNoteDto } from "@/shared/contracts/clients";
const mocks = vi.hoisted(() => ({
  notes: vi.fn(),
  detail: vi.fn(),
  edit: vi.fn(),
  access: vi.fn(),
}));
vi.mock("@/server/client-notes", () => ({ getClientNotes: mocks.notes }));
vi.mock("@/server/clients", () => ({
  getClientDetailForUser: mocks.detail,
  getClientForEditForUser: mocks.edit,
  getClientModuleAccessForUser: mocks.access,
}));
vi.mock("@/server/auth/session", () => ({
  getServerSession: async () => ({ user: { id: "actor" } }),
}));
vi.mock("@/server/auth/page-access", () => ({
  readModuleForPage: (work: () => unknown) => work(),
}));
vi.mock("@/components/clients", () => ({
  ClientNotesSection: () => null,
  ClientDetailCard: () => null,
  ClientLinkedProjects: () => null,
}));
vi.mock("@/components/forms/clients", () => ({ ClientForm: () => null }));
vi.mock("@/components/layout/templates/ListPageLayout", () => ({ ListPageLayout: () => null }));
vi.mock("@/components/common/Breadcrumbs", () => ({ Breadcrumbs: () => null }));
import { toClientNoteDto } from "@/server/clients/transport";
import ClientDetailPage from "@/app/(protected)/clients/[id]/index";
import EditClientPage from "@/app/(protected)/clients/[id]/edit/page";
import { ClientNotesSection } from "@/components/clients";

const created = new Date("2026-12-13T09:00:00.000Z");
const updated = new Date("2026-12-13T10:30:00.000Z");
const note = {
  id: "note-a",
  clientId: "client-a",
  organizationId: "org-a",
  type: "general",
  content: "Follow-up discussion",
  createdByUserId: null,
  createdAt: created,
  updatedAt: updated,
  futurePrivateColumn: "do-not-serialize",
};
const access = {
  visible: true,
  canCreate: false,
  canEdit: true,
  canDelete: false,
  canReadProjects: true,
  organizationId: "org-a",
  organizationName: "Workspace",
  roleKey: "owner",
};
beforeEach(() => {
  vi.clearAllMocks();
  mocks.notes.mockResolvedValue([note]);
  mocks.access.mockResolvedValue(access);
  mocks.detail.mockResolvedValue({
    access,
    client: {
      id: "client-a",
      name: "Client",
      company: null,
      contactName: null,
      contactEmail: null,
      contactPhone: null,
      status: "active",
      notes: null,
      projectCount: 0,
      createdAt: created,
      updatedAt: updated,
    },
    linkedProjects: [],
  });
  mocks.edit.mockResolvedValue({ access, client: { id: "client-a", values: { name: "Client" } } });
});

function find(
  node: unknown,
  predicate: (element: ReactElement<Record<string, unknown>>) => boolean,
): ReactElement<Record<string, unknown>> | undefined {
  if (Array.isArray(node)) {
    for (const child of node) {
      const match = find(child, predicate);
      if (match) return match;
    }
    return;
  }
  if (!isValidElement<Record<string, unknown>>(node)) return;
  return predicate(node) ? node : find(node.props.children, predicate);
}

describe("CF-097 client activity transport", () => {
  it("allows only the reviewed wire fields, serializes dates and retains nullable author identity", () => {
    const result = toClientNoteDto(note);
    expect(Object.keys(result)).toEqual([
      "id",
      "clientId",
      "type",
      "content",
      "createdByUserId",
      "createdAt",
      "updatedAt",
    ]);
    expect(result).toMatchObject({
      createdByUserId: null,
      createdAt: created.toISOString(),
      updatedAt: updated.toISOString(),
    });
    expect(JSON.parse(JSON.stringify(result))).toEqual(result);
    expect(result).not.toHaveProperty("organizationId");
    expect(result).not.toHaveProperty("futurePrivateColumn");
    expect(note.createdAt).toBe(created);
    expect(
      toClientNoteDto({ ...note, createdByUserId: "author", type: "legacy-type" }),
    ).toMatchObject({ createdByUserId: "author", type: "legacy-type" });
  });
  it.each(["detail", "edit"])(
    "maps the actual %s page's activity before passing browser props",
    async (page) => {
      let tree: unknown = await (page === "detail" ? ClientDetailPage : EditClientPage)({
        params: Promise.resolve({ id: "client-a" }),
      });
      if (page === "edit") {
        const loader = find(
          tree,
          (element) =>
            typeof element.type === "function" &&
            "organizationId" in element.props &&
            "clientId" in element.props,
        );
        if (!loader) throw new Error("Expected the server-side notes loader");
        tree = await (loader.type as (props: unknown) => Promise<unknown>)(loader.props);
      }
      const component = find(tree, (element) => element.type === ClientNotesSection);
      expect(component).toBeDefined();
      const props = component!.props as { initialNotes: ClientNoteDto[]; canWrite: boolean };
      expect(props.initialNotes).toEqual([toClientNoteDto(note)]);
      expect(props.canWrite).toBe(true);
      expect(mocks.notes).toHaveBeenCalledWith("client-a", "org-a");
      expect(JSON.stringify(props.initialNotes)).not.toContain("do-not-serialize");
    },
  );
});
