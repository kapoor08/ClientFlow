import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { http, HttpError } from "@/core/infrastructure/http";
import * as files from "@/core/files/repository";
import * as detail from "@/core/task-detail/repository";
import { listTasks } from "@/core/tasks/repository";
import { listClients } from "@/core/clients/repository";
import { listProjects } from "@/core/projects/repository";
import { fetchActivity } from "@/core/activity/repository";
import { getAnalytics } from "@/core/analytics/repository";
import { fetchBillingContext } from "@/core/billing/repository";
import { fetchDashboardContext } from "@/core/dashboard/repository";
import { listInvitations, getAssignableRoles } from "@/core/invitations/repository";
import { fetchInvoices } from "@/core/invoices/repository";
import { fetchNotifications, fetchPreferences } from "@/core/notifications/repository";
import { listProjectTemplates } from "@/core/project-templates/repository";
import { listSessions } from "@/core/security/repository";
import { listColumns } from "@/core/task-columns/repository";
import { listTeamMembers } from "@/core/team/repository";
import { listWebhooks } from "@/core/webhooks/repository";

const fetchMock = vi.fn();
beforeEach(() => {
  vi.clearAllMocks();
  fetchMock.mockImplementation(async () => new Response('{"ok":true}'));
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => vi.unstubAllGlobals());
const readCases: [string, (signal: AbortSignal) => Promise<unknown>][] = [
  ["activity", (signal) => fetchActivity({}, { signal })],
  ["analytics", (signal) => getAnalytics({}, { signal })],
  ["billing", (signal) => fetchBillingContext({ signal })],
  ["dashboard", (signal) => fetchDashboardContext({ signal })],
  ["clients", (signal) => listClients({}, { signal })],
  ["projects", (signal) => listProjects({}, { signal })],
  ["files", (signal) => files.listFiles("project", { signal })],
  ["all files", (signal) => files.listAllFiles({}, { signal })],
  ["invitations", (signal) => listInvitations({}, { signal })],
  ["roles", (signal) => getAssignableRoles({ signal })],
  ["invoices", (signal) => fetchInvoices({}, { signal })],
  ["notifications", (signal) => fetchNotifications({ signal })],
  ["preferences", (signal) => fetchPreferences({ signal })],
  ["templates", (signal) => listProjectTemplates({ signal })],
  ["sessions", (signal) => listSessions({ signal })],
  ["columns", (signal) => listColumns({ signal })],
  ["task detail", (signal) => detail.getTaskDetail("task", { signal })],
  ["comments", (signal) => detail.listComments("task", {}, { signal })],
  ["task activity", (signal) => detail.listActivity("task", {}, { signal })],
  ["subtasks", (signal) => detail.listSubtasks("task", { signal })],
  ["attachments", (signal) => detail.listAttachments("task", { signal })],
  ["attachment signing", (signal) => detail.getAttachmentSignedParams("task", { signal })],
  ["tasks", (signal) => listTasks({}, { signal })],
  ["team", (signal) => listTeamMembers({ signal })],
  ["webhooks", (signal) => listWebhooks({ signal })],
];
describe("CF-070 HTTP cancellation", () => {
  it.each(readCases)("threads caller signals through the %s repository", async (_name, read) => {
    const controller = new AbortController();
    await read(controller.signal);
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(fetchMock.mock.calls[0][1].signal).toBe(controller.signal);
  });
  it("does not dispatch an already canceled request", async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(http("/api/files", { signal: controller.signal })).rejects.toBe(
      controller.signal.reason,
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it("rejects late fetch success when transport ignores cancellation", async () => {
    let resolve!: (value: Response) => void;
    fetchMock.mockImplementation(
      () =>
        new Promise<Response>((r) => {
          resolve = r;
        }),
    );
    const controller = new AbortController(),
      pending = http("/api/files", { signal: controller.signal });
    controller.abort();
    resolve(new Response('{"private":"old context"}'));
    await expect(pending).rejects.toBe(controller.signal.reason);
  });
  it("preserves cancellation during JSON decoding instead of returning an empty object", async () => {
    let resolve!: (value: unknown) => void;
    const json = vi.fn(
      () =>
        new Promise((r) => {
          resolve = r;
        }),
    );
    fetchMock.mockResolvedValue({ ok: true, status: 200, json });
    const controller = new AbortController(),
      pending = http("/api/files", { signal: controller.signal });
    await Promise.resolve();
    await Promise.resolve();
    controller.abort();
    resolve({ private: "old context" });
    await expect(pending).rejects.toBe(controller.signal.reason);
  });
  it("does not swallow a body AbortError when no explicit signal was supplied", async () => {
    const reason = new DOMException("Body aborted", "AbortError");
    fetchMock.mockResolvedValue({ status: 200, ok: true, json: () => Promise.reject(reason) });
    await expect(http("/api/files")).rejects.toBe(reason);
  });
  it("retains JSON, mutation, 204 and HTTP error contracts", async () => {
    await http("/api/tasks", { method: "PATCH", body: { title: "New" } });
    expect(fetchMock.mock.calls[0][1]).toMatchObject({ method: "PATCH", body: '{"title":"New"}' });
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 204 }));
    expect(await http("/api/tasks")).toBeUndefined();
    fetchMock.mockResolvedValueOnce(new Response('{"error":"Denied"}', { status: 403 }));
    await expect(http("/api/tasks")).rejects.toMatchObject({
      name: "HttpError",
      status: 403,
      message: "Denied",
    });
    expect(new HttpError("No", 400)).toBeInstanceOf(Error);
  });
});
