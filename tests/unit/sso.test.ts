// @vitest-environment node
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { CompactSign, exportJWK, generateKeyPair, type JWK } from "jose";
import { verifyIdToken, buildOidcAuthorizationUrl } from "@/server/security/sso";
vi.mock("@/server/security/outbound-http", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/security/outbound-http")>()),
  safeOutboundRequest: (url: string, options: RequestInit) =>
    globalThis.fetch(url, { ...options, redirect: "manual" }),
}));

const issuer = "https://idp.example.com";
const jwksUri = `${issuer}/keys`;
const clientId = "test-client";
const nonce = "request-nonce";
let privateKey: CryptoKey;
let publicJwk: JWK;
let now: number;
const fetchKeys = vi.fn();

function validClaims(): Record<string, unknown> {
  return {
    iss: issuer,
    sub: "subject-1",
    aud: clientId,
    iat: now,
    exp: now + 3600,
    nonce,
    email: "user@example.com",
    email_verified: true,
    name: "Test User",
  };
}
async function sign(payload: Record<string, unknown>, key = privateKey) {
  return new CompactSign(new TextEncoder().encode(JSON.stringify(payload)))
    .setProtectedHeader({ alg: "RS256", kid: "trusted-key" })
    .sign(key);
}
function verify(token: string) {
  return verifyIdToken(token, jwksUri, nonce, clientId, issuer);
}

describe("verifyIdToken (real signatures and remote JWKS verification)", () => {
  beforeAll(async () => {
    const keys = await generateKeyPair("RS256");
    privateKey = keys.privateKey;
    publicJwk = {
      ...(await exportJWK(keys.publicKey)),
      kid: "trusted-key",
      alg: "RS256",
      use: "sig",
    };
  });
  beforeEach(() => {
    now = Math.floor(Date.now() / 1000);
    fetchKeys.mockReset().mockImplementation(async () => Response.json({ keys: [publicJwk] }));
    vi.stubGlobal("fetch", fetchKeys);
  });
  afterEach(() => vi.unstubAllGlobals());

  it("returns only validated identity fields from an authentic token", async () => {
    const result = await verify(await sign(validClaims()));
    expect(result).toEqual({
      sub: "subject-1",
      email: "user@example.com",
      email_verified: true,
      name: "Test User",
    });
    expect(fetchKeys).toHaveBeenCalledWith(
      jwksUri,
      expect.objectContaining({ method: "GET", redirect: "manual" }),
    );
  });
  it("permits a single-element audience array", async () => {
    await expect(verify(await sign({ ...validClaims(), aud: [clientId] }))).resolves.toMatchObject({
      sub: "subject-1",
    });
  });
  it("permits multiple audiences only with the correct authorized party", async () => {
    await expect(
      verify(await sign({ ...validClaims(), aud: [clientId, "other"], azp: clientId })),
    ).resolves.toBeDefined();
  });
  it("requires an authorized party for multiple audiences", async () => {
    await expect(
      verify(await sign({ ...validClaims(), aud: [clientId, "other"] })),
    ).rejects.toThrow("authorized party");
  });
  it.each(["other-client", 123, ""])(
    "rejects invalid azp %s even for a single audience",
    async (azp) => {
      await expect(verify(await sign({ ...validClaims(), azp }))).rejects.toThrow();
    },
  );
  it.each(["iss", "sub", "aud", "exp", "iat", "nonce", "email", "email_verified"])(
    "rejects a signed token missing %s",
    async (claim) => {
      const payload = validClaims();
      delete payload[claim];
      await expect(verify(await sign(payload))).rejects.toThrow();
    },
  );
  it.each([
    { iss: "https://attacker.example.com" },
    { aud: "other-client" },
    { aud: ["other-client"] },
    { nonce: "another-request" },
    { nonce: 123 },
    { nonce: "" },
    { sub: "" },
    { sub: "   " },
    { sub: 123 },
    { sub: "x".repeat(256) },
    { exp: "tomorrow" },
    { exp: null },
    { iat: "yesterday" },
    { email: ["user@example.com"] },
    { email: "not-an-email" },
    { email_verified: false },
    { email_verified: "true" },
    { email_verified: 1 },
    { name: { text: "name" } },
    { given_name: 123 },
    { family_name: false },
  ])("rejects invalid signed claims %j", async (change) => {
    await expect(verify(await sign({ ...validClaims(), ...change }))).rejects.toThrow();
  });
  it("rejects an expired token beyond the 30-second clock tolerance", async () => {
    await expect(
      verify(await sign({ ...validClaims(), iat: now - 300, exp: now - 60 })),
    ).rejects.toThrow();
  });
  it("rejects issuance time in the future beyond clock tolerance", async () => {
    await expect(verify(await sign({ ...validClaims(), iat: now + 120 }))).rejects.toThrow();
  });
  it("rejects old tokens even if their expiration is far in the future", async () => {
    await expect(verify(await sign({ ...validClaims(), iat: now - 700 }))).rejects.toThrow();
  });
  it("allows a small provider clock skew", async () => {
    await expect(verify(await sign({ ...validClaims(), iat: now + 20 }))).resolves.toBeDefined();
  });
  it("rejects an invalid issuance/expiry ordering", async () => {
    await expect(
      verify(await sign({ ...validClaims(), iat: now + 20, exp: now + 10 })),
    ).rejects.toThrow("lifetime");
  });
  it("validates nbf when supplied", async () => {
    await expect(verify(await sign({ ...validClaims(), nbf: now + 120 }))).rejects.toThrow();
  });
  it("rejects a token signed by another key even with the expected kid", async () => {
    const attacker = await generateKeyPair("RS256");
    await expect(verify(await sign(validClaims(), attacker.privateKey))).rejects.toThrow();
  });
  it("rejects payload tampering without changing the signature", async () => {
    const [header, , signature] = (await sign(validClaims())).split(".");
    const payload = Buffer.from(JSON.stringify({ ...validClaims(), sub: "victim" })).toString(
      "base64url",
    );
    await expect(verify(`${header}.${payload}.${signature}`)).rejects.toThrow();
  });
  it("rejects an unknown signing-key identifier", async () => {
    const token = await new CompactSign(new TextEncoder().encode(JSON.stringify(validClaims())))
      .setProtectedHeader({ alg: "RS256", kid: "unknown-key" })
      .sign(privateKey);
    await expect(verify(token)).rejects.toThrow();
  });
  it("rejects unsigned tokens", async () => {
    const header = Buffer.from(JSON.stringify({ alg: "none" })).toString("base64url");
    const payload = Buffer.from(JSON.stringify(validClaims())).toString("base64url");
    await expect(verify(`${header}.${payload}.`)).rejects.toThrow();
    expect(fetchKeys).not.toHaveBeenCalled();
  });
  it("rejects symmetric algorithms instead of using public keys as HMAC secrets", async () => {
    const token = await new CompactSign(new TextEncoder().encode(JSON.stringify(validClaims())))
      .setProtectedHeader({ alg: "HS256" })
      .sign(new TextEncoder().encode("attacker-secret"));
    await expect(verify(token)).rejects.toThrow();
    expect(fetchKeys).not.toHaveBeenCalled();
  });
  it.each([undefined, "", "http://idp.example.com/keys", "https://user:pass@idp.example.com/keys"])(
    "fails closed for missing/insecure JWKS %s",
    async (uri) => {
      await expect(
        verifyIdToken(await sign(validClaims()), uri, nonce, clientId, issuer),
      ).rejects.toThrow();
      expect(fetchKeys).not.toHaveBeenCalled();
    },
  );
  it.each([
    ["", clientId, issuer],
    [nonce, "", issuer],
    [nonce, clientId, ""],
    [nonce, clientId, "http://idp.example.com"],
  ])(
    "rejects invalid expected verification context %j",
    async (expectedNonce, expectedClientId, expectedIssuer) => {
      await expect(
        verifyIdToken(
          await sign(validClaims()),
          jwksUri,
          expectedNonce,
          expectedClientId,
          expectedIssuer,
        ),
      ).rejects.toThrow();
      expect(fetchKeys).not.toHaveBeenCalled();
    },
  );
  it.each(["unavailable", "malformed", "no-key", "redirect"])(
    "fails closed on JWKS failure: %s",
    async (failure) => {
      fetchKeys.mockImplementation(async () => {
        if (failure === "unavailable") throw new Error("offline");
        if (failure === "malformed") return new Response("not-json");
        if (failure === "redirect")
          return new Response(null, {
            status: 302,
            headers: { location: "https://attacker.example" },
          });
        return Response.json({ keys: [] });
      });
      await expect(verify(await sign(validClaims()))).rejects.toThrow();
    },
  );
  it("rejects malformed token data", async () => {
    await expect(verify("not.a.valid.jwt")).rejects.toThrow();
    const invalidJson = await new CompactSign(new TextEncoder().encode("not-json"))
      .setProtectedHeader({ alg: "RS256", kid: "trusted-key" })
      .sign(privateKey);
    await expect(verify(invalidJson)).rejects.toThrow();
  });
});

describe("buildOidcAuthorizationUrl", () => {
  const params = {
    authorizationEndpoint: `${issuer}/authorize`,
    clientId,
    redirectUri: "https://app.example.com/api/auth/sso/callback",
    state: "state-xyz",
    nonce,
  };
  it("builds the authorization-code request with state and nonce", () => {
    const url = new URL(buildOidcAuthorizationUrl(params));
    expect(url.origin).toBe(issuer);
    for (const [key, value] of Object.entries({
      client_id: clientId,
      redirect_uri: params.redirectUri,
      response_type: "code",
      scope: "openid email profile",
      state: params.state,
      nonce,
    })) {
      expect(url.searchParams.get(key)).toBe(value);
    }
  });
  it("includes an optional login hint", () => {
    expect(
      new URL(
        buildOidcAuthorizationUrl({ ...params, loginHint: "user@company.com" }),
      ).searchParams.get("login_hint"),
    ).toBe("user@company.com");
  });
  it("omits an unspecified login hint", () => {
    expect(new URL(buildOidcAuthorizationUrl(params)).searchParams.has("login_hint")).toBe(false);
  });
});
