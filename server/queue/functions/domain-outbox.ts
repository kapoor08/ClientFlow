import { inngest } from "@/server/queue/inngest-client";
import { drainDomainOutbox, pruneDomainOutbox } from "@/server/outbox/worker";
export const domainOutboxFn = inngest.createFunction(
  { id: "domain-outbox", concurrency: { limit: 1 }, retries: 2 },
  { cron: "* * * * *" },
  async ({ step }) => {
    const delivered = await step.run("drain-durable-domain-deliveries", () => drainDomainOutbox());
    const pruned = await step.run("prune-completed-domain-history", () => pruneDomainOutbox());
    return { ...delivered, ...pruned };
  },
);
