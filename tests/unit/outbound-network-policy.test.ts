// @vitest-environment node
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { EventEmitter } from "node:events";
import type { RequestOptions } from "node:https";
const mocks = vi.hoisted(() => ({ dns: vi.fn(), request: vi.fn() }));
vi.mock("node:dns/promises", () => ({ lookup: mocks.dns }));
vi.mock("node:https", () => ({ request: mocks.request }));
import {
  isPublicAddress,
  parsePublicHttpsUrl,
  resolvePublicHttpsUrl,
  safeOutboundRequest,
  UnsafeOutboundUrlError,
  OutboundRequestError,
} from "@/server/security/outbound-http";
import { discoverOidcEndpoints, exchangeCodeForTokens, verifyIdToken } from "@/server/security/sso";
import { postToPowerAutomate } from "@/server/integrations/teams/client";
import { postToIncomingWebhook } from "@/server/integrations/slack/client";
let status: number,
  body: string,
  headers: Record<string, string>,
  chunks: Buffer[] | undefined,
  fail: boolean,
  hang: boolean,
  aborted: boolean;
const publicAddress = "93.184.216.34";
const publicV6 = "2606:4700:4700::1111";
beforeEach(() => {
  vi.clearAllMocks();
  status = 200;
  body = '{"ok":true}';
  headers = {};
  chunks = undefined;
  fail = false;
  hang = false;
  aborted = false;
  mocks.dns.mockResolvedValue([{ address: publicAddress, family: 4 }]);
  mocks.request.mockImplementation(
    (options: RequestOptions, callback: (response: unknown) => void) => {
      const req = Object.assign(new EventEmitter(), { end: vi.fn(), destroy: vi.fn() });
      options.signal?.addEventListener("abort", () => req.emit("error", new Error("aborted")), {
        once: true,
      });
      req.end.mockImplementation(() =>
        queueMicrotask(() => {
          if (fail) {
            req.emit("error", new Error("private token=SECRET_DIAGNOSTIC"));
            return;
          }
          if (hang) return;
          const res = Object.assign(new EventEmitter(), {
            statusCode: status,
            headers,
            destroyed: false,
            destroy: vi.fn(),
          });
          res.destroy.mockImplementation(() => {
            res.destroyed = true;
            return res;
          });
          callback(res);
          if (res.destroyed) return;
          if (aborted) {
            res.emit("aborted");
            return;
          }
          for (const chunk of chunks ?? [Buffer.from(body)]) {
            if (!res.destroyed) res.emit("data", chunk);
          }
          if (!res.destroyed) res.emit("end");
        }),
      );
      return req;
    },
  );
});
afterEach(() => vi.restoreAllMocks());
describe("public HTTPS address policy", () => {
  it.each([
    "0.0.0.0",
    "10.2.3.4",
    "100.100.100.200",
    "127.0.0.1",
    "127.255.1.1",
    "169.254.169.254",
    "172.16.1.1",
    "172.31.255.255",
    "192.0.0.9",
    "192.0.2.1",
    "192.31.196.1",
    "192.52.193.1",
    "192.88.99.1",
    "192.168.1.1",
    "192.175.48.1",
    "198.18.0.1",
    "198.19.0.1",
    "198.51.100.1",
    "203.0.113.1",
    "224.0.0.1",
    "240.0.0.1",
    "255.255.255.255",
    "168.63.129.16",
    "::",
    "::1",
    "::ffff:127.0.0.1",
    "::ffff:8.8.8.8",
    "64:ff9b::a00:1",
    "64:ff9b:1::1",
    "100::1",
    "fc00::1",
    "fd00:ec2::254",
    "fe80::1",
    "ff02::1",
    "2001::1",
    "2001:2::1",
    "2001:20::1",
    "2001:db8::1",
    "2002:7f00:1::",
    "2620:4f:8000::1",
    "2606:4700::1111%eth0",
    "3ffe::1",
    "3fff::1",
    "not-an-ip",
  ])("blocks special/non-public address %s", (address) =>
    expect(isPublicAddress(address)).toBe(false),
  );
  it.each([
    publicAddress,
    "8.8.8.8",
    "1.1.1.1",
    "172.32.0.1",
    "100.128.0.1",
    publicV6,
    "2001:4860:4860::8888",
  ])("permits public address %s", (address) => expect(isPublicAddress(address)).toBe(true));
  it.each([
    "http://receiver.example/hooks",
    "file:///etc/passwd",
    "gopher://127.0.0.1",
    "https:receiver.example/hooks",
    "https://receiver.example:8443/hooks",
    "https://user:pass@receiver.example/hooks",
    "https://@receiver.example/hooks",
    "https://receiver.example/#fragment",
    "https://localhost/",
    "https://localhost./",
    "https://service.local/",
    "https://metadata.google.internal/",
    "https://service/",
    "https://receiver.example\\@127.0.0.1/",
    "https://receiver.example/a b",
    "https://rece\niver.example/",
    "https://127.1/",
    "https://2130706433/",
    "https://0x7f000001/",
    "https://0177.0.0.1/",
    "https://%31%32%37.0.0.1/",
    "https://169.254.169.254/latest/meta-data/",
    "https://[::1]/",
    "https://[::ffff:7f00:1]/",
    "https://[fe80::1%25eth0]/",
  ])("rejects %s before DNS or sockets", async (url) => {
    await expect(
      safeOutboundRequest(url, { method: "POST", body: "credential" }),
    ).rejects.toBeInstanceOf(UnsafeOutboundUrlError);
    expect(mocks.dns).not.toHaveBeenCalled();
    expect(mocks.request).not.toHaveBeenCalled();
  });
  it("normalizes host casing/trailing dots/default TLS port while preserving the signed path/query", () => {
    expect(parsePublicHttpsUrl(" https://Receiver.Example.:443/hooks?q=one%20two ").href).toBe(
      "https://receiver.example/hooks?q=one%20two",
    );
  });
  it.each([null, undefined, 123, {}, "", "x".repeat(2049)])(
    "fails closed on malformed URL input %#",
    async (value) => {
      await expect(resolvePublicHttpsUrl(value)).rejects.toBeInstanceOf(UnsafeOutboundUrlError);
      expect(mocks.dns).not.toHaveBeenCalled();
    },
  );
  it.each(
    [
      [],
      [{ address: "127.0.0.1", family: 4 }],
      [
        { address: publicAddress, family: 4 },
        { address: "10.0.0.1", family: 4 },
      ],
      [
        { address: publicAddress, family: 4 },
        { address: "fd00::1", family: 6 },
      ],
      [{ address: "::ffff:127.0.0.1", family: 6 }],
      [{ address: publicAddress, family: 6 }],
      [{ address: "invalid", family: 4 }],
    ].map((answers) => ({ answers })),
  )("rejects empty, mixed, private or malformed DNS answers %#", async ({ answers }) => {
    mocks.dns.mockResolvedValue(answers);
    await expect(safeOutboundRequest("https://receiver.example/hooks")).rejects.toBeInstanceOf(
      UnsafeOutboundUrlError,
    );
    expect(mocks.request).not.toHaveBeenCalled();
  });
  it("does not connect after DNS resolution fails", async () => {
    mocks.dns.mockRejectedValue(new Error("private DNS data"));
    await expect(safeOutboundRequest("https://receiver.example/hooks")).rejects.toBeInstanceOf(
      OutboundRequestError,
    );
    expect(mocks.request).not.toHaveBeenCalled();
  });
});
describe("pinned TLS request boundary", () => {
  it("uses the validated address without resolving again, and preserves TLS hostname, Host and body", async () => {
    const response = await safeOutboundRequest("https://receiver.example/hooks?key=value", {
      method: "POST",
      headers: { "X-Signature": "signature" },
      body: "signed-body",
    });
    expect(await response.json()).toEqual({ ok: true });
    expect(mocks.dns).toHaveBeenCalledExactlyOnceWith("receiver.example", {
      all: true,
      verbatim: true,
    });
    const options = mocks.request.mock.calls[0][0];
    expect(options).toMatchObject({
      hostname: "receiver.example",
      servername: "receiver.example",
      port: 443,
      family: 4,
      agent: false,
      rejectUnauthorized: true,
      path: "/hooks?key=value",
      method: "POST",
      headers: { "X-Signature": "signature" },
    });
    mocks.dns.mockResolvedValue([{ address: "127.0.0.1", family: 4 }]);
    const connect = vi.fn();
    options.lookup("receiver.example", {}, connect);
    expect(connect).toHaveBeenCalledWith(null, publicAddress, 4);
    expect(mocks.dns).toHaveBeenCalledOnce();
    expect(mocks.request.mock.results[0].value.end).toHaveBeenCalledWith("signed-body");
  });
  it("re-resolves for a later operation and blocks rebinding before a second socket", async () => {
    await safeOutboundRequest("https://receiver.example/hooks");
    mocks.dns.mockResolvedValue([{ address: "169.254.169.254", family: 4 }]);
    await expect(safeOutboundRequest("https://receiver.example/hooks")).rejects.toBeInstanceOf(
      UnsafeOutboundUrlError,
    );
    expect(mocks.dns).toHaveBeenCalledTimes(2);
    expect(mocks.request).toHaveBeenCalledOnce();
  });
  it("pins native public IPv6 addresses", async () => {
    mocks.dns.mockResolvedValue([{ address: publicV6, family: 6 }]);
    await safeOutboundRequest("https://receiver.example/hooks");
    const options = mocks.request.mock.calls[0][0];
    const connect = vi.fn();
    options.lookup("receiver.example", {}, connect);
    expect(options.family).toBe(6);
    expect(connect).toHaveBeenCalledWith(null, publicV6, 6);
  });
  it.each(["https://8.8.8.8/hooks", "https://[2606:4700:4700::1111]/hooks"])(
    "accepts a validated public IP literal %s without DNS",
    async (url) => {
      await safeOutboundRequest(url);
      expect(mocks.dns).not.toHaveBeenCalled();
      expect(mocks.request).toHaveBeenCalledOnce();
    },
  );
  it.each([301, 302, 303, 307, 308])(
    "blocks redirect %s without following even a public Location",
    async (code) => {
      status = code;
      headers = { location: "https://127.0.0.1/admin" };
      await expect(
        safeOutboundRequest("https://receiver.example/hooks", {
          method: "POST",
          body: "secret-form",
        }),
      ).rejects.toMatchObject({ responseStatus: code });
      expect(mocks.request).toHaveBeenCalledOnce();
      expect(mocks.dns).toHaveBeenCalledOnce();
      headers.location = "https://another-public.example/path";
      await expect(safeOutboundRequest("https://receiver.example/hooks")).rejects.toBeInstanceOf(
        UnsafeOutboundUrlError,
      );
      expect(mocks.request).toHaveBeenCalledTimes(2);
    },
  );
  it("does not consume receiver bodies for webhook responses", async () => {
    body = "x".repeat(2_000_000);
    const response = await safeOutboundRequest("https://receiver.example/hooks", {
      discardBody: true,
    });
    expect(response.status).toBe(200);
    expect(await response.text()).toBe("");
  });
  it("bounds JSON responses to 1 MiB", async () => {
    chunks = [Buffer.alloc(600_000), Buffer.alloc(600_000)];
    await expect(safeOutboundRequest("https://receiver.example/document")).rejects.toBeInstanceOf(
      OutboundRequestError,
    );
  });
  it.each(["socket", "aborted", "timeout", "dns-timeout"])(
    "fails closed on %s failure with fixed diagnostics",
    async (type) => {
      fail = type === "socket";
      aborted = type === "aborted";
      hang = type === "timeout";
      if (type === "dns-timeout") mocks.dns.mockReturnValue(new Promise(() => {}));
      await expect(
        safeOutboundRequest("https://receiver.example/hooks", { timeoutMs: 20 }),
      ).rejects.toThrow("The outbound HTTPS request could not be completed.");
      if (type === "dns-timeout") expect(mocks.request).not.toHaveBeenCalled();
    },
  );
});
describe("OIDC uses the same network policy", () => {
  it("blocks private discovery and token endpoints before releasing codes/client secrets", async () => {
    await expect(discoverOidcEndpoints("https://127.0.0.1/discovery")).rejects.toBeInstanceOf(
      UnsafeOutboundUrlError,
    );
    await expect(
      exchangeCodeForTokens({
        tokenEndpoint: "https://169.254.169.254/token",
        code: "authorization-code",
        clientId: "client",
        clientSecret: "client-secret",
        redirectUri: "https://app.example/callback",
      }),
    ).rejects.toBeInstanceOf(UnsafeOutboundUrlError);
    expect(mocks.request).not.toHaveBeenCalled();
  });
  it("rejects private endpoints advertised by an otherwise public discovery document", async () => {
    body = JSON.stringify({
      authorization_endpoint: "https://provider.example/authorize",
      token_endpoint: "https://10.0.0.1/token",
      issuer: "https://provider.example",
      jwks_uri: "https://provider.example/keys",
    });
    await expect(
      discoverOidcEndpoints("https://provider.example/unsafe-document"),
    ).rejects.toBeInstanceOf(UnsafeOutboundUrlError);
    expect(mocks.request).toHaveBeenCalledOnce();
  });
  it("rechecks endpoints in cached discovery documents after DNS changes", async () => {
    body = JSON.stringify({
      authorization_endpoint: "https://provider.example/authorize",
      token_endpoint: "https://provider.example/token",
      issuer: "https://provider.example",
      jwks_uri: "https://provider.example/keys",
    });
    await discoverOidcEndpoints("https://provider.example/cache-document");
    mocks.dns.mockResolvedValue([{ address: "192.168.0.1", family: 4 }]);
    await expect(
      discoverOidcEndpoints("https://provider.example/cache-document"),
    ).rejects.toBeInstanceOf(UnsafeOutboundUrlError);
    expect(mocks.request).toHaveBeenCalledOnce();
  });
  it("does not forward a token exchange across redirects or include provider bodies in errors", async () => {
    status = 302;
    headers = { location: "https://10.0.0.1/token" };
    const input = {
      tokenEndpoint: "https://provider.example/token",
      code: "code",
      clientId: "client",
      clientSecret: "secret",
      redirectUri: "https://app.example/callback",
    };
    await expect(exchangeCodeForTokens(input)).rejects.toBeInstanceOf(UnsafeOutboundUrlError);
    expect(mocks.request).toHaveBeenCalledOnce();
    status = 400;
    body = "provider echoed secret";
    await expect(exchangeCodeForTokens(input)).rejects.toThrow("Token exchange failed: HTTP 400");
  });
  it("pins JWKS retrieval through JOSE's custom fetch instead of global fetch", async () => {
    mocks.dns.mockResolvedValue([{ address: "127.0.0.1", family: 4 }]);
    const jwt = `${Buffer.from(JSON.stringify({ alg: "RS256", kid: "key" })).toString("base64url")}.e30.AA`;
    await expect(
      verifyIdToken(
        jwt,
        "https://provider.example/keys",
        "nonce",
        "client",
        "https://provider.example",
      ),
    ).rejects.toBeInstanceOf(UnsafeOutboundUrlError);
    expect(mocks.request).not.toHaveBeenCalled();
  });
});

describe("integration webhook destinations", () => {
  it("blocks private Teams and Slack webhook URLs before a socket is opened", async () => {
    await expect(
      postToPowerAutomate({ webhookUrl: "https://127.0.0.1/hooks", payload: { text: "private" } }),
    ).rejects.toBeInstanceOf(UnsafeOutboundUrlError);
    await expect(
      postToIncomingWebhook({
        webhookUrl: "https://169.254.169.254/hooks",
        payload: { text: "private" },
      }),
    ).rejects.toBeInstanceOf(UnsafeOutboundUrlError);
    expect(mocks.request).not.toHaveBeenCalled();
  });
  it("preserves successful provider response contracts over pinned HTTPS", async () => {
    status = 202;
    body = "";
    expect(
      await postToPowerAutomate({
        webhookUrl: "https://flow.logic.azure.com/trigger?sig=token",
        payload: { text: "hello" },
      }),
    ).toEqual({ ok: true, status: 202, body: "" });
    status = 200;
    body = "ok";
    expect(
      await postToIncomingWebhook({
        webhookUrl: "https://hooks.slack.com/services/id",
        payload: { text: "hello" },
      }),
    ).toEqual({ ok: true, status: 200, body: "ok" });
  });
});
