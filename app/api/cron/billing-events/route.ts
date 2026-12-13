import { assertCronAuth, runCron } from "@/server/cron/guard";
import { runBillingRecovery } from "@/server/billing/recovery";
export const maxDuration = 300;
export async function GET(request: Request) {
  const denied = assertCronAuth(request);
  if (denied) return denied;
  return runCron("billing-events", runBillingRecovery);
}
export const POST = GET;
