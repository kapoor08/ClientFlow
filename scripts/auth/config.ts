import { betterAuth } from "better-auth";
import { twoFactor, emailOTP } from "better-auth/plugins";
import {
  authUserOptions,
  authTwoFactorOptions,
  ssoSessionSchema,
} from "../../server/auth/schema-options";

// Schema-only configuration: never import the app, its DB, mail, Redis or .env.
// Runtime equivalence is checked in auth-generation.test.ts.
export const auth = betterAuth({
  baseURL: "http://localhost:3000",
  secret: "offline-schema-only-placeholder-not-for-authentication",
  telemetry: { enabled: false },
  user: authUserOptions,
  plugins: [
    twoFactor(authTwoFactorOptions),
    emailOTP({ sendVerificationOTP: async () => {} }),
    { id: "sso-session", schema: ssoSessionSchema },
  ],
});
