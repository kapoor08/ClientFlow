// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest, NextResponse } from "next/server";
import type { ReactElement } from "react";
import {
  toClientDetailResponse,
  toClientListResponse,
  toClientSummaryDto,
} from "@/server/clients/transport";
import type { ClientListResponse } from "@/shared/contracts/clients";
const mocks = vi.hoisted(() => ({
  list: vi.fn(),
  detail: vi.fn(),
  session: vi.fn(),
  http: vi.fn(),
}));
vi.mock("@/server/clients", () => ({
  listClientsForUser: mocks.list,
  getClientDetailForUser: mocks.detail,
  createClientForUser: vi.fn(),
  updateClientForUser: vi.fn(),
  deleteClientForUser: vi.fn(),
}));
vi.mock("@/server/auth/workspace-scope", () => ({
  withWorkspaceRequest: (handler: unknown) => handler,
  withWorkspaceAction: (_id: string, work: () => unknown) => work(),
}));
vi.mock("@/server/auth/session", () => ({ getServerSession: mocks.session }));
vi.mock("@/server/api/helpers", () => ({
  requireAuth: async () => ({ userId: "actor" }),
  ApiError: class extends Error {
    constructor(
      message: string,
      public status: number,
    ) {
      super(message);
    }
  },
  apiErrorResponse: (error: { status?: number }) =>
    NextResponse.json({ error: "Unavailable" }, { status: error.status || 500 }),
}));
vi.mock("@/core/infrastructure", () => ({ http: mocks.http }));
vi.mock("@/server/auth/page-access", () => ({
  readModuleForPage: (work: () => unknown) => work(),
}));
vi.mock("@/server/subscription/plan-enforcement", () => ({ getClientCapStatus: vi.fn() }));
vi.mock("@/components/tables/ClientsTable", () => ({ ClientsTable: () => null }));
vi.mock("@/components/layout/templates/ListPageLayout", () => ({ ListPageLayout: () => null }));
vi.mock("@/components/common/AtLimitNewButton", () => ({ AtLimitNewButton: () => null }));
vi.mock("@/core/clients/searchParams", () => ({
  clientsSearchParamsCache: { parse: () => ({ page: 1, pageSize: 10 }) },
}));
import { GET } from "@/app/api/clients/route";
import { GET as detailGet } from "@/app/api/clients/[id]/route";
import { listClients } from "@/core/clients/repository";
import { loadMoreClientsAction } from "@/server/actions/clients";
import ClientsPage from "@/app/(protected)/clients/index";

const stamp = new Date("2026-12-08T10:00:00.000Z");
const record = {
  id: "client-a",
  name: "Client",
  company: null,
  contactName: null,
  contactEmail: null,
  contactPhone: null,
  status: "active" as const,
  projectCount: null,
  createdAt: stamp,
  updatedAt: stamp,
  organizationId: "private-org",
  futurePrivateColumn: "must-not-leak",
};
const pagination = {
  page: 1,
  pageSize: 10,
  total: 1,
  pageCount: 1,
  hasNextPage: false,
  hasPreviousPage: false,
  privateCursor: "must-not-leak",
};
const access = {
  visible: true,
  canCreate: false,
  canEdit: true,
  canDelete: false,
  canReadProjects: false,
  organizationId: "org-a",
  organizationName: "Workspace",
  roleKey: "member",
  privatePolicy: "must-not-leak",
};
const service = () => ({ clients: [record], pagination, access, privateReceipt: "must-not-leak" });

beforeEach(() => {
  vi.clearAllMocks();
  mocks.list.mockResolvedValue(service());
  mocks.session.mockResolvedValue({ user: { id: "actor" } });
  mocks.detail.mockResolvedValue({
    access,
    client: { ...record, notes: "Authorized notes" },
    linkedProjects: [
      {
        id: "project-a",
        name: "Project",
        status: "active",
        dueDate: null,
        updatedAt: stamp,
        privateField: "must-not-leak",
      },
    ],
  });
});
describe("CF-097 client transport boundaries", () => {
  it("projects HTTP JSON into the actual browser repository without service-only fields", async () => {
    mocks.http.mockImplementation(async () =>
      (await GET(new NextRequest("http://localhost/api/clients"))).json(),
    );
    const result = await listClients();
    expect(result).toEqual(toClientListResponse(service()));
    expect(result.clients[0].createdAt).toBe(stamp.toISOString());
    expect(result.clients[0].projectCount).toBeNull();
    expect(JSON.stringify(result)).not.toContain("must-not-leak");
    expect(result.clients[0]).not.toHaveProperty("organizationId");
  });
  it("gives the initial RSC table and load-more action exactly the same DTOs as HTTP", async () => {
    const page = (await ClientsPage({ searchParams: Promise.resolve({}) })) as ReactElement<{
      children: ReactElement<{ clients: ClientListResponse["clients"] }>;
    }>;
    const initial = page.props.children.props.clients;
    const more = await loadMoreClientsAction({ page: 2, pageSize: 10 }, "org-a");
    const response = await GET(new NextRequest("http://localhost/api/clients"));
    expect(initial).toEqual((await response.json()).clients);
    expect(more).toEqual(initial);
    expect(initial[0].createdAt).toBe(stamp.toISOString());
    expect(mocks.list).toHaveBeenCalledWith("actor", expect.objectContaining({ page: 2 }));
  });
  it("projects detail and linked-project dates/nulls without leaking internal tenant fields", async () => {
    const response = await detailGet(new NextRequest("http://localhost/api/clients/client-a"), {
      params: Promise.resolve({ id: "client-a" }),
    });
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body.client.notes).toBe("Authorized notes");
    expect(body.linkedProjects[0]).toEqual({
      id: "project-a",
      name: "Project",
      status: "active",
      dueDate: null,
      updatedAt: stamp.toISOString(),
    });
    expect(JSON.stringify(body)).not.toContain("must-not-leak");
    expect(body.client).not.toHaveProperty("organizationId");
  });
  it.each([403, 404])("preserves detail %s handling before transport mapping", async (status) => {
    mocks.detail.mockResolvedValue({
      access: status === 403 ? null : access,
      client: null,
      linkedProjects: [],
    });
    expect(
      (
        await detailGet(new NextRequest("http://localhost/api/clients/missing"), {
          params: Promise.resolve({ id: "missing" }),
        })
      ).status,
    ).toBe(status);
  });
  it("keeps absent workspace/access and unauthenticated action results empty", async () => {
    const result = toClientListResponse({ clients: [], pagination, access: null });
    expect(result.access).toBeNull();
    expect(result.clients).toEqual([]);
    mocks.session.mockResolvedValue(null);
    expect(await loadMoreClientsAction({ page: 1, pageSize: 10 })).toEqual([]);
    expect(mocks.list).not.toHaveBeenCalled();
  });
  it("preserves visible zero counts, nullable dates and source records without mutation", () => {
    expect(
      toClientListResponse({ ...service(), clients: [{ ...record, projectCount: 0 }] }).clients[0]
        .projectCount,
    ).toBe(0);
    const detail = toClientDetailResponse({
      client: { ...record, notes: null },
      linkedProjects: [{ id: "p", name: "P", status: "active", dueDate: stamp, updatedAt: stamp }],
    });
    expect(detail.linkedProjects[0].dueDate).toBe(stamp.toISOString());
    expect(detail.client.notes).toBeNull();
    expect(record.createdAt).toBe(stamp);
    expect(toClientSummaryDto(record)).not.toHaveProperty("projectCount");
    expect(Object.keys(toClientSummaryDto(record))).toEqual([
      "id",
      "name",
      "company",
      "contactName",
      "contactEmail",
      "contactPhone",
      "status",
      "createdAt",
      "updatedAt",
    ]);
  });
});
