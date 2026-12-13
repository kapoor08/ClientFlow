import { readFileSync, realpathSync } from "node:fs";
import { join, resolve } from "node:path";
import { assertE2EOptIn, E2E_BASE_URL } from "../../scripts/e2e/options.mjs";

export function e2eEnvironment(env: Record<string, string | undefined> = process.env) {
  assertE2EOptIn(env);
  const name = env.CLIENTFLOW_CRITICAL_APP_NAME || "";
  const identity = env.CLIENTFLOW_CRITICAL_IDENTITY || "";
  if (
    env.CLIENTFLOW_CRITICAL_TESTS !== "1" ||
    !/^cf087-app-[A-Za-z0-9_-]+$/.test(name) ||
    !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(identity)
  )
    throw new Error("Use npm run test:e2e through its disposable environment runner.");
  // The owning runner fixes Playwright's cwd to the repository. Avoid
  // import.meta in .ts config dependencies: Playwright loads these as CJS.
  const root = resolve(process.cwd());
  const directory = join(root, "test-results", name);
  const marker = `/__cf087_${identity}.txt`;
  if (realpathSync(directory) !== join(realpathSync(join(root, "test-results")), name))
    throw new Error("E2E project must be an owned directory, not a linked application.");
  if (readFileSync(join(directory, "public", marker.slice(1)), "utf8") !== identity)
    throw new Error("E2E fixture identity does not match its owned project.");
  return {
    baseURL: E2E_BASE_URL,
    identity,
    marker,
    statePath: join(directory, "e2e-auth-state.json"),
  };
}

export type WorkspaceProof = {
  url: string;
  organizationId: string | null;
  userId: unknown;
  roleKey: unknown;
  canManage: unknown;
  canCreateClient: boolean;
  clientIds: unknown[];
};
export function assertReadyWorkspace(proof: WorkspaceProof) {
  if (
    proof.url !== `${E2E_BASE_URL}/clients` ||
    proof.organizationId !== "gate-org-a" ||
    proof.userId !== "gate-user-owner" ||
    proof.roleKey !== "owner" ||
    proof.canManage !== true ||
    !proof.canCreateClient ||
    !proof.clientIds.includes("gate-client-a") ||
    proof.clientIds.includes("gate-client-b")
  )
    throw new Error("E2E setup did not reach the provisioned workspace with owner permissions.");
}
