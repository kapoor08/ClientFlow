import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { eq, inArray } from "drizzle-orm";
import { db } from "@/server/db/client";
import { user } from "@/db/auth-schema";
import { organizations, roles, organizationMemberships } from "@/db/schemas/access";
import { plans, subscriptions, organizationCurrentSubscriptions } from "@/db/schemas/billing";
import { clients, projects, projectFiles, fileUploadIntents } from "@/db/schemas/work";
import { runWithWorkspaceActor } from "@/server/auth/workspace-scope";
import {
  getFilesModuleAccessForUser,
  listAllFilesForUser,
  listFilesForProject,
  getSignedUploadParams,
  saveFileForUser,
  deleteFileForUser,
} from "@/server/files";
import { uploadProjectContent } from "@/server/files/content";
import { UploadIntentError } from "@/server/files/errors";
const prefix = randomUUID();
const id = (name: string) => `${prefix}-${name}`;
const as = <T>(actor: string, operation: () => Promise<T>) =>
  runWithWorkspaceActor({ userId: id(actor), organizationId: id("org") }, operation);
const overrides: Record<
  string,
  Record<string, { visible?: boolean; canCreate?: boolean; canDelete?: boolean }>
> = {
  a: { "portal-files": { visible: true }, "portal-projects": { visible: false } },
  b: { "portal-files": { visible: true } },
  hidden: { files: { visible: false, canCreate: true, canDelete: true } },
  creator: { files: { visible: true, canCreate: true, canDelete: false } },
  deleter: { files: { visible: true, canCreate: false, canDelete: true } },
  hiddenProjects: { projects: { visible: false } },
  hiddenClients: { clients: { visible: false } },
};
beforeAll(async () => {
  await db
    .insert(organizations)
    .values(["org", "foreign"].map((name) => ({ id: id(name), name, slug: id(name) })));
  await db
    .insert(plans)
    .values({ id: id("plan"), code: "professional", name: "File fixture" })
    .onConflictDoNothing({ target: plans.code });
  const [plan] = await db
    .select({ id: plans.id })
    .from(plans)
    .where(eq(plans.code, "professional"));
  await db.insert(subscriptions).values({
    id: id("subscription"),
    organizationId: id("org"),
    planId: plan.id,
    status: "active",
  });
  await db
    .insert(organizationCurrentSubscriptions)
    .values({ id: id("current"), organizationId: id("org"), subscriptionId: id("subscription") });
  await db
    .insert(roles)
    .values(
      ["owner", "member", "client"].map((key) => ({
        id: id(`role-${key}`),
        key,
        name: key,
        scope: "organization",
      })),
    )
    .onConflictDoNothing({ target: [roles.scope, roles.key] });
  const roleIds = new Map(
    (
      await db
        .select({ id: roles.id, key: roles.key })
        .from(roles)
        .where(eq(roles.scope, "organization"))
    ).map((row) => [row.key, row.id]),
  );
  const actors = [
    "owner",
    "a",
    "b",
    "hidden",
    "creator",
    "deleter",
    "hiddenProjects",
    "hiddenClients",
  ];
  await db.insert(user).values(
    actors.map((name) => ({
      id: id(name),
      name,
      email: `${id(name)}@example.invalid`,
      emailVerified: true,
    })),
  );
  await db.insert(organizationMemberships).values(
    actors.map((name) => ({
      id: id(`member-${name}`),
      userId: id(name),
      organizationId: id("org"),
      roleId: roleIds.get(
        name === "owner" ? "owner" : ["a", "b"].includes(name) ? "client" : "member",
      )!,
      status: "active",
      permissionOverrides: overrides[name] ?? null,
    })),
  );
  await db.insert(clients).values(
    ["a", "b", "foreign"].map((name) => ({
      id: id(`client-${name}`),
      organizationId: id(name === "foreign" ? "foreign" : "org"),
      name: `Confidential ${name}`,
      contactEmail: `${id(name)}@example.invalid`,
      status: "active",
    })),
  );
  await db.insert(projects).values(
    ["a", "b", "archived", "foreign"].map((name) => ({
      id: id(`project-${name}`),
      organizationId: id(name === "foreign" ? "foreign" : "org"),
      clientId: id(`client-${name === "archived" ? "a" : name}`),
      name: `Project ${name}`,
      status: "planning",
    })),
  );
  const receipts = ["a", "b", "archived", "foreign"].map((name) => ({
    name,
    receipt: randomUUID(),
  }));
  await db.insert(fileUploadIntents).values(
    receipts.map(({ name, receipt }) => ({
      id: receipt,
      organizationId: id(name === "foreign" ? "foreign" : "org"),
      projectId: id(`project-${name}`),
      userId: id("owner"),
      storageKey: `clientflow/${id(name === "foreign" ? "foreign" : "org")}/projects/${id(`project-${name}`)}/${receipt}.txt`,
      resourceType: "raw" as const,
      uploadProtocol: "bounded-v1" as const,
      contentVerifiedAt: new Date(),
      expiresAt: new Date(Date.now() + 900000),
      cleanupAfter: new Date(Date.now() + 900000),
    })),
  );
  await db.insert(projectFiles).values(
    receipts.map(({ name, receipt }) => ({
      id: id(`file-${name}`),
      organizationId: id(name === "foreign" ? "foreign" : "org"),
      projectId: id(`project-${name}`),
      uploadedByUserId: id("owner"),
      uploadIntentId: receipt,
      resourceType: "raw" as const,
      storageProvider: "cloudinary",
      storageKey: `clientflow/${id(name === "foreign" ? "foreign" : "org")}/projects/${id(`project-${name}`)}/${receipt}.txt`,
      storageUrl: `https://fixture.invalid/${name}`,
      fileName: `private-${name}.txt`,
    })),
  );
  await db
    .update(projects)
    .set({ deletedAt: new Date() })
    .where(eq(projects.id, id("project-archived")));
});
afterAll(async () => {
  await db
    .delete(organizationMemberships)
    .where(eq(organizationMemberships.organizationId, id("org")));
  await db
    .delete(organizationCurrentSubscriptions)
    .where(eq(organizationCurrentSubscriptions.organizationId, id("org")));
  await db.delete(subscriptions).where(eq(subscriptions.id, id("subscription")));
  await db.delete(roles).where(
    inArray(
      roles.id,
      ["owner", "member", "client"].map((key) => id(`role-${key}`)),
    ),
  );
  await db.delete(plans).where(eq(plans.id, id("plan")));
});
describe("CF-100 real file permissions and project/client scope", () => {
  it.each(["a", "b"])(
    "restricts client %s list/search/count/project reads and denies all writes",
    async (actor) => {
      await as(actor, async () => {
        const result = await listAllFilesForUser(id(actor));
        expect(result.files.map((row) => row.id)).toEqual([id(`file-${actor}`)]);
        expect(result.pagination.total).toBe(1);
        expect(result.files[0]).toMatchObject({ clientId: null, clientName: null });
        if (actor === "a") expect(result.files[0].projectName).toBeNull();
        expect(result.access).toMatchObject({ canCreate: false, canDelete: false });
        expect((await listFilesForProject(id(actor), id(`project-${actor}`))).files).toHaveLength(
          1,
        );
        for (const target of [actor === "a" ? "b" : "a", "archived", "foreign", "missing"]) {
          expect((await listFilesForProject(id(actor), id(`project-${target}`))).files).toEqual([]);
          expect(
            (await listAllFilesForUser(id(actor), { projectId: id(`project-${target}`) }))
              .pagination.total,
          ).toBe(0);
          await expect(
            getSignedUploadParams(id(actor), id(`project-${target}`)),
          ).rejects.toMatchObject({ status: 403 });
          await expect(deleteFileForUser(id(actor), id(`file-${target}`))).rejects.toMatchObject({
            status: 403,
          });
        }
        expect(
          (
            await listAllFilesForUser(id(actor), {
              query: actor === "a" ? "private-b" : "private-a",
            })
          ).pagination.total,
        ).toBe(0);
      });
    },
  );
  it("keeps count/rows consistent and excludes archived/foreign projects for staff", async () => {
    const result = await as("owner", () => listAllFilesForUser(id("owner")));
    expect(result.files.map((row) => row.id).sort()).toEqual([id("file-a"), id("file-b")].sort());
    expect(result.pagination.total).toBe(2);
    for (const target of ["archived", "foreign", "missing"])
      await expect(
        as("owner", () => getSignedUploadParams(id("owner"), id(`project-${target}`))),
      ).rejects.toBeInstanceOf(UploadIntentError);
  });
  it.each(["hidden", "hiddenProjects"])(
    "enforces custom visibility denial for %s",
    async (actor) => {
      await expect(as(actor, () => listAllFilesForUser(id(actor)))).rejects.toMatchObject({
        status: 403,
      });
      await expect(
        as(actor, () => getSignedUploadParams(id(actor), id("project-a"))),
      ).rejects.toMatchObject({ status: 403 });
      await expect(
        as(actor, () => deleteFileForUser(id(actor), id("file-a"))),
      ).rejects.toMatchObject({ status: 403 });
    },
  );
  it("separates delete-only and create-only grants before any provider work", async () => {
    expect(await as("creator", () => getFilesModuleAccessForUser(id("creator")))).toMatchObject({
      canCreate: true,
      canDelete: false,
    });
    expect(await as("deleter", () => getFilesModuleAccessForUser(id("deleter")))).toMatchObject({
      canCreate: false,
      canDelete: true,
    });
    await expect(
      as("creator", () => deleteFileForUser(id("creator"), id("file-a"))),
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      as("deleter", () =>
        saveFileForUser(id("deleter"), {} as Parameters<typeof saveFileForUser>[1]),
      ),
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      as("deleter", () =>
        uploadProjectContent(
          id("deleter"),
          "intent",
          new Request("http://localhost", { method: "POST", body: "fixture" }),
        ),
      ),
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      as("deleter", () => deleteFileForUser(id("deleter"), id("file-foreign"))),
    ).rejects.toMatchObject({ status: 404 });
    await expect(
      as("deleter", () => deleteFileForUser(id("deleter"), id("file-archived"))),
    ).rejects.toMatchObject({ status: 404 });
  });
  it("does not expose client labels when the client module is hidden", async () => {
    const result = await as("hiddenClients", () => listAllFilesForUser(id("hiddenClients")));
    expect(result.files).toHaveLength(2);
    expect(result.files.every((row) => row.clientName === null && row.clientId === null)).toBe(
      true,
    );
  });
  it("reevaluates client visibility and linkage after a read", async () => {
    await db
      .update(organizationMemberships)
      .set({ permissionOverrides: { "portal-files": { visible: false } } })
      .where(eq(organizationMemberships.id, id("member-b")));
    await expect(
      as("b", () => listFilesForProject(id("b"), id("project-b"))),
    ).rejects.toMatchObject({ status: 403 });
    await db
      .update(clients)
      .set({ deletedAt: new Date() })
      .where(eq(clients.id, id("client-a")));
    expect((await as("a", () => listAllFilesForUser(id("a")))).files).toEqual([]);
  });
});
