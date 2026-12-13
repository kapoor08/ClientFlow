import { inngest } from "@/server/queue/inngest-client";
import { runBillingRecovery } from "@/server/billing/recovery";
export const billingRecoveryFn = inngest.createFunction(
  {
    id: "billing-event-recovery",
    name: "Recover billing events and pending effects",
    concurrency: { limit: 1 },
    retries: 2,
  },
  { cron: "*/5 * * * *" },
  async ({ step }) => step.run("recover-persisted-billing-work", runBillingRecovery),
);
