import { Resolver } from "node:dns/promises";
import { request } from "node:https";
import { isIP } from "node:net";
import { isPublicAddress } from "../../shared/node/public-address.mjs";
export function publicUrl(value) {
  if (
    typeof value !== "string" ||
    value.length > 2048 ||
    value !== value.trim() ||
    /[\s\\\u0000-\u001f\u007f]/.test(value) ||
    !value.startsWith("https://")
  )
    throw new Error("Invalid monitor URL.");
  const url = new URL(value),
    hostname = url.hostname.replace(/\.$/, "");
  if (/^https:\/\/[^/?#]*@/.test(value)) throw new Error("Monitor URL credentials are forbidden.");
  if (
    url.username ||
    url.password ||
    url.port ||
    url.search ||
    url.hash ||
    !hostname.includes(".") ||
    isIP(hostname) ||
    hostname.includes(":") ||
    /(?:^|\.)(?:localhost|local|internal|invalid|lan|home|onion|arpa)$/.test(hostname)
  )
    throw new Error("Monitor destinations require public HTTPS hostnames.");
  url.hostname = hostname;
  return url;
}
export async function resolveTarget(url) {
  const resolver = new Resolver({ timeout: 2000, tries: 1 });
  const timer = setTimeout(() => resolver.cancel(), 5000);
  try {
    const results = await Promise.allSettled([
      resolver.resolve4(url.hostname),
      resolver.resolve6(url.hostname),
    ]);
    const addresses = results.flatMap((result) =>
      result.status === "fulfilled" ? result.value : [],
    );
    if (
      !addresses.length ||
      addresses.length > 32 ||
      addresses.some((address) => !isPublicAddress(address))
    )
      throw new Error("Unsafe or unavailable monitor DNS.");
    return { address: addresses[0], family: isIP(addresses[0]) };
  } finally {
    clearTimeout(timer);
    resolver.cancel();
  }
}
// Pin a checked DNS answer, preserve TLS hostname verification, reject redirects.
// No cookies, provider tokens, proxy settings or app credentials are attached.
export async function requestPublic(value, discardBody = false) {
  const url = publicUrl(value),
    target = await resolveTarget(url);
  return new Promise((resolve, reject) => {
    const fail = () => reject(new Error("Public probe request failed."));
    const req = request(
      {
        hostname: url.hostname,
        servername: url.hostname,
        port: 443,
        path: url.pathname,
        method: "GET",
        agent: false,
        rejectUnauthorized: true,
        family: target.family,
        headers: {
          Accept: "text/html, application/json",
          "User-Agent": "ClientFlow-External-Monitor/1",
        },
        lookup: (_host, _options, callback) => callback(null, target.address, target.family),
        signal: AbortSignal.timeout(10000),
        maxHeaderSize: 16384,
      },
      (response) => {
        response.on("error", fail);
        response.on("aborted", fail);
        const status = response.statusCode ?? 0,
          type = String(response.headers["content-type"] || "");
        if (status >= 300 && status < 400) {
          response.destroy();
          fail();
          return;
        }
        if (discardBody) {
          resolve({ status, type, body: "" });
          response.destroy();
          return;
        }
        const chunks = [];
        let bytes = 0;
        response.on("data", (chunk) => {
          bytes += chunk.length;
          if (bytes > 65536) {
            response.destroy();
            fail();
          } else chunks.push(chunk);
        });
        response.on("end", () =>
          resolve({ status, type, body: Buffer.concat(chunks).toString("utf8") }),
        );
      },
    );
    req.on("error", fail);
    req.end();
  });
}
