import "server-only";
import { AsyncLocalStorage } from "node:async_hooks";
import { DomainError } from "@/server/domain-errors";
import { WORKSPACE_HEADER } from "@/config/workspace";
import type { OrganizationSettingsContext } from "@/server/organization-settings";
import type { Session } from "@/server/auth/auth";

type WorkspaceScope = {
  kind: "request" | "actor";
  expectedOrganizationId: string | null;
  required: boolean;
  userId?: string;
  organization?: Promise<OrganizationSettingsContext | null>;
  session?: Session | null;
};
const scopes = new AsyncLocalStorage<WorkspaceScope>();
export const getWorkspaceScope = () => scopes.getStore();
export function workspaceConflict(code = "WORKSPACE_CHANGED") {
  return new DomainError(
    "Your workspace has changed. Reload this page before continuing.",
    409,
    code,
  );
}
export function validateWorkspaceId(value: unknown): string {
  if (
    typeof value !== "string" ||
    !value ||
    value.length > 256 ||
    value.trim() !== value ||
    /[\s,]/.test(value)
  )
    throw workspaceConflict("WORKSPACE_CONTEXT_REQUIRED");
  return value;
}

/** Scope the whole handler, including awaits; never use enterWith or process-global actors. */
export function withWorkspaceRequest<T extends (...args: never[]) => unknown>(handler: T): T {
  const wrapped = (...args: unknown[]) => {
    const request = args[0] as Request | undefined;
    const url = request?.url ? new URL(request.url) : undefined;
    const install =
      request?.method === "GET" && url?.pathname === "/api/integrations/slack/install";
    const queryValues =
      request?.method === "GET" ? (url?.searchParams.getAll("_workspace") ?? []) : [];
    const queryBinding =
      queryValues.length === 1 ? queryValues[0] : queryValues.length > 1 ? "" : null;
    return scopes.run(
      {
        kind: "request",
        expectedOrganizationId: request?.headers?.get(WORKSPACE_HEADER) ?? queryBinding,
        required: !["GET", "HEAD", "OPTIONS"].includes(request?.method ?? "GET") || install,
      },
      () => handler(...(args as never[])),
    );
  };
  return wrapped as unknown as T;
}

export function withWorkspaceAction<T>(
  organizationId: string | undefined,
  operation: () => Promise<T>,
): Promise<T> {
  return scopes.run(
    { kind: "request", expectedOrganizationId: organizationId ?? null, required: true },
    operation,
  );
}

export type WorkspaceActor = Readonly<{
  userId: string;
  organizationId: string;
  session?: Session | null;
}>;
export type ResolvedWorkspaceActor = Readonly<{
  userId: string;
  organizationId: string;
  organization: Readonly<OrganizationSettingsContext>;
}>;
/** Trusted server composition entry: fresh account/membership checks; no active-org cookie. */
export async function runWithWorkspaceActor<T>(
  actor: WorkspaceActor,
  operation: (actor: ResolvedWorkspaceActor) => Promise<T>,
): Promise<T> {
  const userId = validateWorkspaceId(actor.userId);
  const organizationId = validateWorkspaceId(actor.organizationId);
  const { loadAccountLifecycle, isAccountEligible } =
    await import("@/server/auth/account-eligibility");
  if (!isAccountEligible(await loadAccountLifecycle(userId)))
    throw DomainError.forbidden("Account access is unavailable.");
  return scopes.run(
    {
      kind: "actor",
      expectedOrganizationId: organizationId,
      required: true,
      userId,
      session: actor.session,
    },
    async () => {
      const { getOrganizationSettingsContextForUser } =
        await import("@/server/organization-settings");
      const organization = await getOrganizationSettingsContextForUser(userId);
      if (!organization) throw DomainError.forbidden("Workspace access is unavailable.");
      return operation(
        Object.freeze({ userId, organizationId, organization: Object.freeze(organization) }),
      );
    },
  );
}
