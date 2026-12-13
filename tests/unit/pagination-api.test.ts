// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
const mocks = vi.hoisted(() => ({
  session: vi.fn(),
  key: vi.fn(),
  list: vi.fn(),
  select: vi.fn(),
}));
vi.mock("@/server/auth/session", () => ({ getServerSession: mocks.session }));
vi.mock("@/server/auth/api-key-request", () => ({ authenticateApiKeyRequest: mocks.key }));
vi.mock("@/server/db/client", () => ({ db: { select: mocks.select } }));
vi.mock("@/db/schema", () => import("../../db/schema"));
vi.mock("@/server/clients", () => ({
  listClientsForUser: mocks.list,
  createClientForUser: vi.fn(),
}));
vi.mock("@/server/tasks", () => ({ listTasksForUser: mocks.list, createTaskForUser: vi.fn() }));
vi.mock("@/server/projects", () => ({ listProjectsForUser: mocks.list }));
vi.mock("@/server/files", () => ({
  listAllFilesForUser: mocks.list,
  listFilesForProject: mocks.list,
  saveFileForUser: vi.fn(),
}));
import { GET as clientsGet } from "@/app/api/clients/route";
import { GET as tasksGet } from "@/app/api/tasks/route";
import { GET as filesGet } from "@/app/api/files/route";
import { GET as v1Get } from "@/app/api/v1/clients/route";
import { ApiError } from "@/server/api/helpers";
import { loadMoreClientsAction } from "@/server/actions/clients";
import { loadMoreProjectsAction } from "@/server/actions/projects";
import { loadMoreFilesAction } from "@/server/actions/files";
const request = (query: string) => new NextRequest(`http://localhost/api/clients?${query}`);
beforeEach(() => {
  vi.clearAllMocks();
  mocks.session.mockResolvedValue({ user: { id: "actor" } });
  mocks.key.mockResolvedValue({ organizationId: "org", keyId: "key" });
  mocks.list.mockResolvedValue({
    access: { organizationId: "org" },
    clients: [],
    tasks: [],
    projects: [],
    files: [],
    pagination: { page: 1, pageSize: 10 },
  });
});

describe("pagination Server Action boundaries", () => {
  const actions = [loadMoreClientsAction, loadMoreProjectsAction, loadMoreFilesAction];
  it.each([
    { page: -1, pageSize: 10 },
    { page: 1.5, pageSize: 10 },
    { page: Infinity, pageSize: 10 },
    { page: 1, pageSize: 201 },
    { page: 1, pageSize: 500 },
    { page: 52, pageSize: 200 },
  ])("rejects invalid browser options %j before services", async (params) => {
    for (const action of actions)
      await expect(action(params)).rejects.toMatchObject({ name: "ZodError" });
    expect(mocks.list).not.toHaveBeenCalled();
  });
  it("keeps authentication ahead of pagination validation", async () => {
    mocks.session.mockResolvedValue(null);
    for (const action of actions)
      expect(await action({ page: Infinity, pageSize: 500 })).toEqual([]);
    expect(mocks.list).not.toHaveBeenCalled();
  });
  it("preserves supported browser batches and their service options", async () => {
    for (const action of actions) {
      expect(await action({ page: 2, pageSize: 200 })).toEqual([]);
      expect(mocks.list).toHaveBeenLastCalledWith(
        "actor",
        expect.objectContaining({ page: 2, pageSize: 200 }),
      );
    }
  });
});
describe("pagination HTTP boundaries", () => {
  it("preserves the v1 client field set and offset envelope with explicit ISO transport mapping", async () => {
    const stamp = new Date("2026-12-08T10:00:00.000Z");
    const row = {
      id: "client-a",
      name: "Client",
      company: null,
      contactName: null,
      contactEmail: null,
      contactPhone: null,
      status: "active",
      createdAt: stamp,
      updatedAt: stamp,
      futurePrivateColumn: "must-not-leak",
    };
    const offset = vi.fn().mockResolvedValue([row]);
    const limit = vi.fn(() => ({ offset }));
    mocks.select.mockReturnValue({
      from: () => ({ where: () => ({ orderBy: () => ({ limit }) }) }),
    });
    const response = await v1Get(request("limit=2&offset=3"));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      data: [
        {
          id: "client-a",
          name: "Client",
          company: null,
          contactName: null,
          contactEmail: null,
          contactPhone: null,
          status: "active",
          createdAt: stamp.toISOString(),
          updatedAt: stamp.toISOString(),
        },
      ],
      limit: 2,
      offset: 3,
    });
    expect(limit).toHaveBeenCalledWith(2);
    expect(offset).toHaveBeenCalledWith(3);
  });
  it.each([
    "page=-1",
    "page=1.5",
    "page=Infinity",
    "page=NaN",
    "page=1e2",
    "page=1000000",
    "pageSize=0",
    "pageSize=201",
    "pageSize=5000",
    "pageSize=garbage",
    "pageSize=Infinity",
    "page=52&pageSize=200",
    "page=1&page=2",
    "pageSize=10&pageSize=20",
  ])("rejects %s before list queries", async (query) => {
    for (const handler of [clientsGet, tasksGet, filesGet]) {
      const response = await handler(request(query));
      expect(response.status).toBe(422);
      expect(await response.json()).toMatchObject({ code: "VALIDATION_FAILED" });
    }
    expect(mocks.list).not.toHaveBeenCalled();
    expect(mocks.select).not.toHaveBeenCalled();
  });
  it.each([
    "limit=1.5",
    "limit=Infinity",
    "limit=-1",
    "limit=201",
    "offset=-1",
    "offset=1.5",
    "offset=Infinity",
    "offset=10001",
    "offset=garbage",
    "offset=0&offset=1",
  ])("rejects v1 %s before SQL", async (query) => {
    expect((await v1Get(request(query))).status).toBe(422);
    expect(mocks.select).not.toHaveBeenCalled();
  });
  it("authenticates before validating pagination", async () => {
    mocks.session.mockResolvedValue(null);
    mocks.key.mockRejectedValue(new ApiError("Unauthorized", 401));
    expect((await clientsGet(request("page=Infinity"))).status).toBe(401);
    expect((await v1Get(request("offset=Infinity"))).status).toBe(401);
    expect(mocks.list).not.toHaveBeenCalled();
  });
  it("forwards the validated values unchanged to the service", async () => {
    expect((await clientsGet(request("page=2&pageSize=200"))).status).toBe(200);
    expect(mocks.list).toHaveBeenCalledWith(
      "actor",
      expect.objectContaining({ page: 2, pageSize: 200 }),
    );
  });
  it("validates pagination even on the legacy project-file branch", async () => {
    expect((await filesGet(request("projectId=project&pageSize=Infinity"))).status).toBe(422);
    expect(mocks.list).not.toHaveBeenCalled();
  });
});
