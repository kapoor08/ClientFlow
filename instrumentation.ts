/** Run in both Node and Edge instances; imports remain runtime-neutral. */
export async function register() {
  const { validateRateLimitStartup } = await import("@/server/rate-limit-startup");
  validateRateLimitStartup();
}
