export const E2E_BASE_URL = "http://127.0.0.1:3187";
/** @param {Record<string, string | undefined>} [env] */
export function assertE2EOptIn(env = process.env) {
  if (env.CLIENTFLOW_E2E_TESTS !== "1")
    throw new Error("Opt in with CLIENTFLOW_E2E_TESTS=1 to the disposable E2E runner.");
  if (env.PLAYWRIGHT_BASE_URL && env.PLAYWRIGHT_BASE_URL !== E2E_BASE_URL)
    throw new Error("E2E cannot target a supplied application URL.");
  if (env.TEST_USER_EMAIL || env.TEST_USER_PASSWORD)
    throw new Error("E2E uses provisioned synthetic accounts; remove credential overrides.");
}
/** @param {string[]} args */
export function e2eArguments(args) {
  // Never forward config, base-URL, setup or output overrides to Playwright.
  for (const arg of args) {
    if (
      !["--ui", "--list"].includes(arg) &&
      !/^--project=(public|authenticated)$/.test(arg) &&
      !/^--grep=.{1,300}$/.test(arg)
    )
      throw new Error(
        "Supported E2E arguments: --ui, --list, --project=public|authenticated, --grep=pattern.",
      );
  }
  return args;
}
