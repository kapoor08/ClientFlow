import { sendEmailFn } from "./send-email";
import { billingRecoveryFn } from "./billing-recovery";
import { uploadCleanupFn } from "./upload-cleanup";
import { domainOutboxFn } from "./domain-outbox";

/**
 * Registry of all Inngest functions. Imported by the route handler at
 * `app/api/inngest/route.ts` and exposed as a single `serve()` endpoint.
 *
 * Domain mutation delivery uses a PostgreSQL outbox drained by the scheduled
 * function; no event enqueue is required in the mutation request.
 */
export const inngestFunctions = [sendEmailFn, billingRecoveryFn, uploadCleanupFn, domainOutboxFn];
