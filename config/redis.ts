export type RedisEnvironment = {
  NODE_ENV?: string;
  UPSTASH_REDIS_REST_URL?: string;
  UPSTASH_REDIS_REST_TOKEN?: string;
};
export class RedisConfigurationError extends Error {
  constructor(readonly fields: readonly string[]) {
    super(`Invalid required Redis configuration: ${fields.join(", ")}.`);
    this.name = "RedisConfigurationError";
  }
}
/** Pure, Edge-safe validation. Never include supplied values or parser causes. */
export function readRedisConfiguration(env: RedisEnvironment = process.env) {
  const fields: string[] = [];
  let url: URL | undefined;
  try {
    const value = env.UPSTASH_REDIS_REST_URL;
    if (!value || value !== value.trim()) throw new Error();
    url = new URL(value);
    if (
      url.protocol !== "https:" ||
      !url.hostname ||
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      url.pathname !== "/"
    )
      throw new Error();
  } catch {
    fields.push("UPSTASH_REDIS_REST_URL");
  }
  const token = env.UPSTASH_REDIS_REST_TOKEN;
  if (!token || /\s/.test(token)) fields.push("UPSTASH_REDIS_REST_TOKEN");
  if (fields.length) throw new RedisConfigurationError(fields);
  return { url: url!.origin, token: token! };
}
