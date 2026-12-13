import "server-only";
import { recoverBillingEvents } from "./event-processor";
import { drainBillingEffects } from "./event-effects";
export async function runBillingRecovery() {
  const events = await recoverBillingEvents(10);
  const effects = await drainBillingEffects(undefined, 10);
  return { events, effects };
}
