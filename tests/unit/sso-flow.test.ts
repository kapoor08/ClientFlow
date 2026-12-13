// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SignJWT } from "jose";
import { signSsoFlow, verifySsoFlow, type SsoFlow } from "@/server/security/sso-flow";

const secret = "unit-test-only-secret-for-sso-flow-signing";
const flow: SsoFlow = {
  intent: "link",
  state: "state",
  nonce: "nonce",
  organizationId: "org-a",
  organizationSlug: "agency",
  issuer: "https://idp.example",
  discoveryUrl: "https://idp.example/discovery",
  clientId: "client",
  userId: "user-a",
  sessionId: "session-a",
};

describe("signed SSO flow", () => {
  beforeEach(() => vi.stubEnv("BETTER_AUTH_SECRET", secret));
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.useRealTimers();
  });

  it("round-trips the initiating user/session and provider scope", async () => {
    await expect(verifySsoFlow(await signSsoFlow(flow))).resolves.toEqual(flow);
  });
  it("rejects tampered linking intent", async () => {
    const token = await signSsoFlow(flow);
    const [header, , signature] = token.split(".");
    const payload = Buffer.from(JSON.stringify({ ...flow, userId: "victim" })).toString(
      "base64url",
    );
    await expect(verifySsoFlow(`${header}.${payload}.${signature}`)).rejects.toThrow();
  });
  it("expires after ten minutes", async () => {
    vi.useFakeTimers();
    const token = await signSsoFlow(flow);
    vi.advanceTimersByTime(601_000);
    await expect(verifySsoFlow(token)).rejects.toThrow();
  });
  it("rejects another JWT audience even when signed with the same secret", async () => {
    const token = await new SignJWT(flow)
      .setProtectedHeader({ alg: "HS256" })
      .setIssuedAt()
      .setExpirationTime("10m")
      .setAudience("other-use")
      .sign(new TextEncoder().encode(secret));
    await expect(verifySsoFlow(token)).rejects.toThrow();
  });
  it("fails closed without a signing secret", async () => {
    vi.stubEnv("BETTER_AUTH_SECRET", "");
    await expect(signSsoFlow(flow)).rejects.toThrow("not configured");
  });
});
