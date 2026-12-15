import "server-only";
import { request } from "node:http";
import { approvedHttpProbe } from "./probe-policy";
import type { ProbeConfig } from "@/db/schemas/status";

/** Explicit development/test app origin only. Pin localhost to loopback, never resolve DNS. */
export async function localProbeRequest(
  input: Extract<ProbeConfig, { kind: "http" }>,
  headers: Record<string, string>,
): Promise<number> {
  const target = approvedHttpProbe(input);
  if (!target.local) throw new Error("Local probe policy denied.");
  const url = target.url;
  return new Promise((resolve, reject) => {
    const req = request(
      {
        hostname: url.hostname === "[::1]" ? "::1" : "127.0.0.1",
        port: url.port || 80,
        path: url.pathname + url.search,
        method: input.method,
        headers: { ...headers, Host: url.host },
        agent: false,
        signal: AbortSignal.timeout(5000),
        maxHeaderSize: 16384,
      },
      (response) => {
        const status = response.statusCode ?? 0;
        response.on("error", () => reject(new Error("Local probe failed.")));
        response.destroy();
        if (status >= 300 && status < 400) reject(new Error("Probe redirects are not allowed."));
        else if (status < 200 || status > 599) reject(new Error("Local probe failed."));
        else resolve(status);
      },
    );
    req.on("error", () => reject(new Error("Local probe failed.")));
    req.end(input.body);
  });
}
