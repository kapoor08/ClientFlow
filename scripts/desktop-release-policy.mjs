import { existsSync } from "node:fs";
export function releaseRequirements(platform) {
  if (platform === "mac")
    return [
      "CSC_LINK",
      "CSC_KEY_PASSWORD",
      "APPLE_API_KEY",
      "APPLE_API_KEY_ID",
      "APPLE_API_ISSUER",
      "APPLE_TEAM_ID",
    ];
  if (platform === "win") return ["WIN_CSC_LINK", "WIN_CSC_KEY_PASSWORD", "WIN_SIGNER_THUMBPRINT"];
  throw new Error("Signed releases currently support mac and win only.");
}
/** @param {string} platform
 * @param {Record<string, string | undefined>} [env]
 */
export function assertReleaseEnvironment(
  platform,
  env = process.env,
  host = process.platform,
  exists = existsSync,
) {
  const keys = releaseRequirements(platform);
  const missing = keys.filter((key) => typeof env[key] !== "string" || !env[key].trim());
  if (missing.length) throw new Error(`Missing release configuration: ${missing.join(", ")}.`);
  const certificate = env[platform === "mac" ? "CSC_LINK" : "WIN_CSC_LINK"];
  if (
    certificate.length < 128 ||
    certificate.length > 1e7 ||
    !/^[A-Za-z0-9+/]+={0,2}$/.test(certificate) ||
    Buffer.from(certificate, "base64")[0] !== 0x30
  )
    throw new Error(
      "Certificate must be a base64-encoded PKCS#12 value, not a URL or repository file.",
    );
  if (host !== (platform === "mac" ? "darwin" : "win32"))
    throw new Error("Signed packaging requires the native platform runner.");
  if (env.CSC_IDENTITY_AUTO_DISCOVERY === "false" || env.CSC_NAME === "-")
    throw new Error("Release signing must not be disabled or ad-hoc.");
  if (platform === "mac") {
    if (
      !exists(env.APPLE_API_KEY) ||
      !/^[A-Z0-9]{10}$/.test(env.APPLE_TEAM_ID) ||
      !/^[A-Z0-9]{10}$/.test(env.APPLE_API_KEY_ID) ||
      !/^[a-f0-9-]{36}$/i.test(env.APPLE_API_ISSUER)
    )
      throw new Error("Invalid Apple release configuration.");
  } else if (!/^[a-f0-9]{40}$/i.test(env.WIN_SIGNER_THUMBPRINT))
    throw new Error("Invalid Windows signer thumbprint.");
}
/** @param {Record<string, string | undefined>} [env]
 * @returns {Record<string, string | undefined>}
 */
export function developmentEnvironment(env = process.env) {
  const clean = { ...env, CSC_IDENTITY_AUTO_DISCOVERY: "false" };
  for (const key of Object.keys(clean))
    if (/^(CSC_|WIN_CSC_|APPLE_)/.test(key) && key !== "CSC_IDENTITY_AUTO_DISCOVERY")
      delete clean[key];
  return clean;
}
