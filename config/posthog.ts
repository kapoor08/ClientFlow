export const DEFAULT_POSTHOG_HOST = "https://us.i.posthog.com";

/** Shared by the browser SDK and deployment CSP; never interpolate raw env into a header. */
export function postHogEndpoints(host = DEFAULT_POSTHOG_HOST, production = true) {
  const value = host.trim();
  const invalid = () =>
    new Error(
      "NEXT_PUBLIC_POSTHOG_HOST must be an HTTPS URL or a same-origin path without credentials, query or fragment.",
    );
  if (!value || /[\s;'"<>\\?#]/.test(value)) throw invalid();
  if (value.startsWith("/") && !value.startsWith("//")) {
    if (/[?#]/.test(value)) throw invalid();
    const path = value.replace(/\/+$/, "");
    if (!path) throw invalid();
    return { apiHost: path, assetHost: path, origins: [] as string[] };
  }
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw invalid();
  }
  if (
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    url.hostname.includes("*") ||
    (url.protocol !== "https:" &&
      !(
        url.protocol === "http:" &&
        !production &&
        ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)
      ))
  )
    throw invalid();
  const cloud = /^(app|us|eu|us-assets|eu-assets)(\.i)?\.posthog\.com$/.exec(url.hostname);
  if (cloud) {
    // Cloud hosts are aliases for regional ingestion. Custom proxies keep their path.
    if (url.port || url.pathname !== "/") throw invalid();
    const region = cloud[1].startsWith("eu") ? "eu" : "us";
    const apiHost = `https://${region}.i.posthog.com`;
    const assetHost = `https://${region}-assets.i.posthog.com`;
    return { apiHost, assetHost, origins: [apiHost, assetHost] };
  }
  // The installed SDK's regional detector matches these prefixes without a
  // hostname boundary. Refuse lookalikes rather than silently routing elsewhere.
  if (/^(app|us|eu|us-assets|eu-assets)(\.i)?\.posthog\.com/i.test(url.hostname)) throw invalid();
  const apiHost = url.href.replace(/\/+$/, "");
  return { apiHost, assetHost: apiHost, origins: [url.origin] };
}
