import { assertCronAuth, runCron } from "@/server/cron/guard";
import { drainDomainOutbox, pruneDomainOutbox } from "@/server/outbox/worker";
export const maxDuration = 60;
export async function POST(request: Request) {
  const denied = assertCronAuth(request);
  if (denied) return denied;
  return runCron("domain-outbox", async () => ({
    ...(await drainDomainOutbox()),
    ...(await pruneDomainOutbox()),
  }));
}
export const GET = POST;
