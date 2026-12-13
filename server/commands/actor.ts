import "server-only";
import { DomainError } from "@/server/domain-errors";

export type CommandCapability =
  | "clients:create"
  | "projects:create"
  | "tasks:create"
  | "tasks:assign-many";
export type CommandActor = Readonly<{
  kind: "session" | "api-key";
  organizationId: string;
  userId: string | null;
  capabilities: readonly CommandCapability[];
}>;
const issued = new WeakSet<object>();
/** Trusted adapter only. Authenticate/revalidate the principal and derive grants before issuing. */
export function issueCommandActor(
  principal:
    | { kind: "session"; organizationId: string; userId: string }
    | { kind: "api-key"; organizationId: string },
  capabilities: readonly CommandCapability[],
): CommandActor {
  const validId = (value: unknown) =>
    typeof value === "string" && value.length > 0 && value.length <= 256 && value.trim() === value;
  if (
    !["session", "api-key"].includes(principal.kind) ||
    !validId(principal.organizationId) ||
    (principal.kind === "session" && !validId(principal.userId))
  )
    throw DomainError.forbidden("Invalid command principal.");
  const actor = Object.freeze({
    kind: principal.kind,
    organizationId: principal.organizationId,
    userId: principal.kind === "session" ? principal.userId : null,
    capabilities: Object.freeze([...new Set(capabilities)]),
  });
  issued.add(actor);
  return actor;
}
export function assertCommandCapability(actor: CommandActor, capability: CommandCapability): void {
  if (!actor || !issued.has(actor) || !actor.capabilities.includes(capability))
    throw DomainError.forbidden("This actor cannot perform the requested command.");
}
