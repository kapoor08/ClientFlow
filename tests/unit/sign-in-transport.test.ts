import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ email: vi.fn() }));
vi.mock("@/utils/auth-client", () => ({ authClient: { signIn: { email: mocks.email } } }));
import { signInWithEmail } from "@/core/auth/repository";
beforeEach(() => vi.clearAllMocks());
describe("sign-in challenge transport", () => {
  it("preserves the challenge error code for the sign-in UI", async () => {
    mocks.email.mockResolvedValue({
      error: { code: "SIGN_IN_CHALLENGE_REQUIRED", message: "Complete the challenge." },
      data: null,
    });
    await expect(
      signInWithEmail({ email: "member@example.com", password: "password" }),
    ).rejects.toMatchObject({
      code: "SIGN_IN_CHALLENGE_REQUIRED",
      message: "Complete the challenge.",
    });
  });
  it("sends the token in fetch headers and preserves the MFA result", async () => {
    mocks.email.mockResolvedValue({ data: { twoFactorRedirect: true }, error: null });
    expect(
      await signInWithEmail({
        email: " member@example.com ",
        password: "password",
        cfTurnstileResponse: "token",
      }),
    ).toEqual({ twoFactorRequired: true });
    expect(mocks.email).toHaveBeenCalledWith(
      expect.objectContaining({
        email: "member@example.com",
        fetchOptions: { headers: { "x-turnstile-token": "token" } },
      }),
    );
  });
});
