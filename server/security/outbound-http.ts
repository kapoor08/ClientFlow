import "server-only";
import { isIP } from "node:net";
import { isPublicAddress } from "@/shared/node/public-address.mjs";
export { isPublicAddress };
import { lookup } from "node:dns/promises";
import { request } from "node:https";

export class UnsafeOutboundUrlError extends Error {
  readonly status = 422;
  readonly code = "UNSAFE_OUTBOUND_URL";
  constructor(
    message = "Use a public HTTPS destination on port 443 without credentials or a fragment.",
    readonly responseStatus: number | null = null,
  ) {
    super(message);
    this.name = "UnsafeOutboundUrlError";
  }
}
export class OutboundRequestError extends Error {
  readonly status = 502;
  readonly code = "OUTBOUND_REQUEST_FAILED";
  constructor() {
    super("The outbound HTTPS request could not be completed.");
    this.name = "OutboundRequestError";
  }
}

/** WHATWG parsing canonicalizes decimal/octal/hex IPv4 and encoded host variants. */
export function parsePublicHttpsUrl(value: unknown): URL {
  if (typeof value !== "string" || value.length > 2048) throw new UnsafeOutboundUrlError();
  const text = value.trim();
  if (!/^https:\/\//i.test(text)) throw new UnsafeOutboundUrlError();
  if (/[\s\\]/.test(text) || /[\u0000-\u001f\u007f]/.test(text)) throw new UnsafeOutboundUrlError();
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    throw new UnsafeOutboundUrlError();
  }
  if (
    url.protocol !== "https:" ||
    url.port ||
    url.username ||
    url.password ||
    url.hash ||
    /^https:\/\/[^/?#]*@/i.test(text)
  )
    throw new UnsafeOutboundUrlError();
  const host = url.hostname.replace(/^\[|\]$/g, "").replace(/\.$/, "");
  if (!host || host.includes("%")) throw new UnsafeOutboundUrlError();
  if (isIP(host)) {
    if (!isPublicAddress(host)) throw new UnsafeOutboundUrlError();
  } else if (
    !host.includes(".") ||
    /(?:^|\.)(?:localhost|local|internal|home|lan|onion|arpa)$/.test(host)
  )
    throw new UnsafeOutboundUrlError();
  if (!isIP(host)) url.hostname = host;
  return url;
}

async function withDeadline<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) throw new OutboundRequestError();
  let abort!: () => void;
  const deadline = new Promise<never>((_, reject) => {
    abort = () => reject(new OutboundRequestError());
    signal.addEventListener("abort", abort, { once: true });
  });
  try {
    return await Promise.race([work, deadline]);
  } finally {
    signal.removeEventListener("abort", abort);
  }
}

export async function resolvePublicHttpsUrl(value: unknown, signal = AbortSignal.timeout(5_000)) {
  const url = parsePublicHttpsUrl(value);
  const host = url.hostname.replace(/^\[|\]$/g, "");
  const literalFamily = isIP(host);
  let addresses: { address: string; family: number }[];
  try {
    addresses = literalFamily
      ? [{ address: host, family: literalFamily }]
      : await withDeadline(lookup(host, { all: true, verbatim: true }), signal);
  } catch {
    throw new OutboundRequestError();
  }
  if (signal.aborted) throw new OutboundRequestError();
  if (
    !Array.isArray(addresses) ||
    !addresses.length ||
    addresses.some(
      (a) =>
        !a ||
        typeof a.address !== "string" ||
        !isPublicAddress(a.address) ||
        a.family !== isIP(a.address),
    )
  )
    throw new UnsafeOutboundUrlError(
      "The destination must resolve exclusively to public addresses.",
    );
  return { url, address: addresses[0].address, family: addresses[0].family as 4 | 6 };
}

type OutboundOptions = {
  method?: "GET" | "POST";
  headers?: Record<string, string>;
  body?: string;
  timeoutMs?: number;
  discardBody?: boolean;
};

/** No proxy/global fetch, DNS re-resolution, shared socket reuse or redirect following. */
export async function safeOutboundRequest(
  value: unknown,
  options: OutboundOptions = {},
): Promise<Response> {
  const signal = AbortSignal.timeout(options.timeoutMs ?? 10_000);
  const target = await resolvePublicHttpsUrl(value, signal);
  const host = target.url.hostname.replace(/^\[|\]$/g, "");
  return new Promise((resolve, reject) => {
    const fail = () => reject(new OutboundRequestError());
    const req = request(
      {
        hostname: host,
        port: 443,
        path: target.url.pathname + target.url.search,
        method: options.method ?? "GET",
        headers: options.headers,
        agent: false,
        family: target.family,
        servername: isIP(host) ? undefined : host,
        rejectUnauthorized: true,
        lookup: (_host, _options, callback) => callback(null, target.address, target.family),
        signal,
        maxHeaderSize: 16_384,
      },
      (res) => {
        res.on("error", fail);
        const status = res.statusCode ?? 0;
        if (status >= 300 && status < 400) {
          reject(new UnsafeOutboundUrlError("Outbound redirects are not allowed.", status));
          res.destroy();
          return;
        }
        if (status < 200 || status > 599) {
          fail();
          res.destroy();
          return;
        }
        const headers = new Headers();
        for (const [name, val] of Object.entries(res.headers))
          if (val !== undefined) headers.set(name, Array.isArray(val) ? val.join(", ") : val);
        if (options.discardBody) {
          resolve(new Response(null, { status, headers }));
          res.destroy();
          return;
        }
        let bytes = 0;
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => {
          bytes += chunk.length;
          if (bytes > 1_048_576) {
            fail();
            res.destroy();
            return;
          }
          chunks.push(chunk);
        });
        res.on("aborted", fail);
        res.on("end", () =>
          resolve(
            new Response(
              [204, 205].includes(status) ? null : new Uint8Array(Buffer.concat(chunks)),
              { status, headers },
            ),
          ),
        );
      },
    );
    req.on("error", fail);
    req.end(options.body);
  });
}
