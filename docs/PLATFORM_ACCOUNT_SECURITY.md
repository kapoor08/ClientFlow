# Platform administrator account security

Platform administration requires a current, eligible administrator account **and a verified second factor for the current session**. There is no deployment switch that skips this policy. Existing sessions without proof are restricted to their own security controls until they verify; an enrolled account flag alone is insufficient.

## User workflow

1. Open **Account security** in the admin navigation (`/account/security`). This route requires an eligible platform-admin account but does not require a workspace, onboarding completion, subscription or an existing MFA proof. It shows the current account identity, password controls, MFA enrollment/recovery and the account's own sessions. It exposes no organization settings or destructive tenant controls.
2. If MFA is not enrolled, confirm the current password and enter the generated setup key in an authenticator as a time-based code. The setup key is displayed locally; it is not sent to an external QR service. Verify a code, then save the one-time backup codes offline before choosing Done.
3. An already enrolled user with an unverified session can use an authenticator code or a saved backup code on this page. Password sign-in also supports a backup code in its MFA challenge. Successful verification unlocks administration for the resulting session.
4. Inspect and revoke unfamiliar sessions. Password changes from this page revoke other sessions. Sign-out remains available during enrollment, expiry or recovery. Administrators cannot disable required MFA through the UI or native authentication API.

Store backup codes in a password manager or another protected offline location. Each code can be used once; regeneration invalidates the previous set and requires both the password and a session already verified with MFA. An unverified session cannot reset an existing factor, retrieve its setup URI or regenerate backup codes merely by knowing the password.

Security controls wait for client hydration before becoming interactive. This page explicitly permits a same-user session rotation while setup is open, so Better Auth's enrollment rotation does not discard the unsaved backup codes. Other authenticated pages retain their default session-ID transition checks. User changes, revoked sessions and workspace changes still trigger the existing identity protection. This UI allowance does not create MFA proof or relax any server authorization check.

## Enforcement

- The shared `platform-admin` session policy independently reads the current account state and requires proof. Existing API and Server Action guards inherit this requirement. Enrollment/self-security uses the narrower `platform-security` purpose; it is fixed in server code and cannot be chosen by a request body.
- Every admin page checks access before reading page data. The layout checks too. This covers direct loads, client navigation, prefetch/Flight requests and Server Actions without relying on layout rendering order.
- A Better Auth plugin records proof only after successful native TOTP or backup-code verification. It uses the resulting live server session, including session rotation during enrollment. Failed verification, a token in a request body, email OTP, password-only sign-in and trusted-device cookies do not create proof. Those sign-in methods may reach account security, where a factor can be verified.
- Proofs live in the existing server-side `verification` table. The identifier hashes the session token; the value binds the user to a hash of the current encrypted, verified factor secret. Neither raw tokens nor factor secrets are stored in proof values or client props. The lifetime is at most 12 hours and never exceeds the session expiry. Proofs expire independently and changing/disabling a factor invalidates previous bindings. Session revocation still prevents authentication even if an unexpired proof row remains.
- Native signed-in factor checks have a per-account limiter in addition to Better Auth's native endpoint limits. Limiter outages fail closed. Challenge-based sign-in retains Better Auth's attempt limits and account lockout. Production continues to require the application's existing rate-limit infrastructure.
- TOTP verification, backup-code consumption/encryption, password checks, cookies, origin protection and MFA challenge behavior remain owned by Better Auth. No custom TOTP validator or replacement authentication protocol is introduced.

## Recovery and rollout

Deploying this policy redirects unenrolled or unverified administrators to account security. They can enroll without accessing tenant administration first. Existing enrolled administrators can use their authenticator or a saved backup code. Password reset and email sign-in do not remove MFA or grant administrative proof. An older session remains unverified after another session enrolls.

If both the authenticator and all backup codes are lost, stop self-service recovery attempts and use an operator-controlled identity-verification procedure. A second authorized operator must verify the administrator's identity through a pre-established independent channel, record approval outside the inaccessible account, revoke all of that account's sessions and trusted devices, and reset the account's MFA enrollment using the authentication provider's supported operator process. Re-enrollment and verification are required before any administrative access resumes. Do not temporarily bypass the platform session policy, disclose factor secrets or use a platform role grant as recovery. This repository does not expose an unauthenticated MFA-reset endpoint or implement an automated identity-verification service.

No new schema migration or environment key is required. The existing nightly-housekeeping job removes up to 1,000 expired platform proof records per run while preserving live proofs and records belonging to other authentication workflows. No new cron job is needed. No real account was enrolled, reset, promoted or otherwise changed during development.

## Verification

- `tests/database/platform-mfa.test.ts`: real disposable PostgreSQL checks session isolation, expiry, missing/unverified factors, factor changes and ineligible/ordinary accounts without any organization or subscription.
- `tests/unit/platform-mfa-plugin.test.ts`, `session-policy.test.ts`, and `platform-page-guards.test.ts`: native-hook outcomes, reset restrictions, per-account throttling/outages, session policy and independent guards on every admin page.
- `tests/critical/platform-account-security.spec.ts`: real browser/native-auth enrollment, local setup, saved backup recovery and replay rejection, denial of older sessions/reset attempts, own-session listing/revocation and privileged API access before/after proof.
- `tests/unit/account-security-session.test.tsx` and `query-scope.test.tsx`: explicit same-user enrollment rotation, retained backup-code UI and existing user/revocation/query-isolation boundaries.
- Existing admin browser tests complete native MFA using a synthetic factor seeded only into the guarded disposable fixture. This is not a runtime bypass or a production administrator credential.
