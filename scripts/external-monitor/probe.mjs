import { publicUrl, requestPublic } from "./network.mjs";
const mediaTypeIs = (value, expected) =>
  typeof value === "string" && value.split(";", 1)[0].trim().toLowerCase() === expected;
export function monitorConfiguration(env) {
  if (env.CLIENTFLOW_EXTERNAL_MONITOR_ENABLED !== "1")
    throw new Error("External monitor is not enabled.");
  const origin = publicUrl(env.CLIENTFLOW_MONITOR_ORIGIN),
    fallback = publicUrl(env.CLIENTFLOW_MONITOR_FALLBACK_URL);
  if (
    origin.pathname !== "/" ||
    origin.hostname === fallback.hostname ||
    !/^[a-zA-Z0-9][a-zA-Z0-9._/-]{0,119}$/.test(env.CLIENTFLOW_MONITOR_INDEPENDENCE_REVIEW || "")
  )
    throw new Error("Review an independently hosted fallback before enabling monitoring.");
  return { origin: origin.origin, fallback: fallback.href };
}
export function healthyReadiness(response, now = new Date()) {
  if (response.status !== 200 || !mediaTypeIs(response.type, "application/json")) return false;
  try {
    const body = JSON.parse(response.body),
      stamp = Date.parse(body.ts);
    return (
      body.status === "ok" &&
      body.db === "ok" &&
      Number.isFinite(stamp) &&
      Math.abs(now.getTime() - stamp) <= 300000
    );
  } catch {
    return false;
  }
}
export async function collectMonitor(
  config,
  transport = requestPublic,
  pause = (ms) => new Promise((ok) => setTimeout(ok, ms)),
) {
  const rounds = [];
  for (let attempt = 0; attempt < 2; attempt++) {
    const [app, db] = await Promise.allSettled([
      transport(config.origin + "/", true),
      transport(config.origin + "/api/health"),
    ]);
    rounds.push({
      application:
        app.status === "fulfilled" &&
        app.value.status === 200 &&
        mediaTypeIs(app.value.type, "text/html"),
      databaseReadiness: db.status === "fulfilled" && healthyReadiness(db.value),
    });
    if (!attempt) await pause(1000);
  }
  let fallbackReachable = false;
  try {
    const result = await transport(config.fallback);
    fallbackReachable =
      result.status === 200 &&
      mediaTypeIs(result.type, "text/html") &&
      result.body.includes('data-clientflow-emergency="1"');
  } catch {
    /* fixed summary only */
  }
  const successes = rounds.filter((round) => round.application && round.databaseReadiness).length;
  return {
    version: 1,
    checkedAt: new Date().toISOString(),
    applicationState:
      successes === 2 ? "reachable" : successes === 1 ? "intermittent" : "unavailable",
    rounds,
    fallbackReachable,
    requiresAttention: successes !== 2 || !fallbackReachable,
    notificationDeliveryVerified: false,
    scope: "public-readiness-only",
  };
}
export const monitorExitCode = (result) => (result.requiresAttention ? 1 : 0);
