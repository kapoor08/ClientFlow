import {
  readRedisConfiguration,
  RedisConfigurationError,
  type RedisEnvironment,
} from "@/config/redis";
import { emitRateLimitEvent } from "./rate-limit-events";

/** Configuration validation only: Redis connectivity is checked on bounded requests. */
export function validateRateLimitStartup(env: RedisEnvironment = process.env) {
  try {
    readRedisConfiguration(env);
  } catch (error) {
    if (!(error instanceof RedisConfigurationError)) throw error;
    const development = env.NODE_ENV === "development";
    const event = {
      event: "rate_limit.configuration_invalid",
      level: development ? "warn" : "error",
      fields: error.fields,
      policy: development ? "local_development" : "fail_closed",
    };
    emitRateLimitEvent(development ? "warn" : "error", event);
    if (!development) throw error;
  }
}
