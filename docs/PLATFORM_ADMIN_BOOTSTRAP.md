# Privileged platform administrator bootstrap

`npm run db:seed:platform-admin` is an operator tool, not an application startup task or a database migration. It no longer provides a default identity/password, silently promotes an existing email, resets credentials, prints passwords, or auto-loads `.env`. Review the intended database and account with an authorized operator before applying it. Do not use this tool to resolve a remembered role discrepancy without verifying the account/database and obtaining the appropriate approval.

## Preconditions and approval

Use a trusted operator workstation and an approved maintenance database connection supplied through `DATABASE_URL` or `NEON_DATABASE_URL`. If both are present, `NEON_DATABASE_URL` takes precedence. Never paste a connection string into tickets, chat or a command argument. Confirm the host **including any explicit port** and database name independently; they must match `--database-host` and `--database-name` exactly. The password in the connection string is never displayed.

The script refuses application production, Vercel and CI runtimes (`NODE_ENV=production`, a set `VERCEL`, or enabled `CI`). It is not part of build/deploy hooks. A reviewed remote target can be operated from a trusted workstation with `--allow-remote`; this explicit flag does not establish human approval by itself. Record the actual operator, reviewer, intended target, maintenance window and rollback/revocation plan in an external approval record, then supply its non-secret identifier with `--approval-ref` and a meaningful `--reason`.

There are two independent modes:

- **Create:** the email must not already exist, including case variants. Supply an existing eligible administrator with `--actor-id`, or explicitly choose `--first-admin` only when the database contains no platform-admin account at all. The latter does not work around a suspended/unavailable existing administrator. A fresh credential is created using Better Auth's password hash. The new account is not falsely marked email-verified, receives no tenant membership/subscription and must complete normal email verification (when required by the deployment) and the required MFA flow before operating the console.
- **Promote:** requires a unique, email-verified, non-suspended, non-deleted target with no pending deletion, plus a verified eligible existing administrator as `--actor-id`. It never accepts or changes a password or creates a replacement account. Existing target sessions are revoked as part of promotion. Existing MFA configuration is preserved; the account still needs session-bound MFA verification for privileged access. An already-admin target is rejected as a no-op without another completed audit event.

These are privileged database operations. The actor ID identifies an eligible recorded administrator, not proof that the CLI operator authenticated as that user; authorization must be established by the external operator process and database access controls. For the very first administrator, no earlier app actor exists: the audit row uses the newly created account as its bootstrap anchor and explicitly records `firstAdminBootstrap: true` and `source: privileged_operator_cli`. The external approval record must identify the actual human operator/reviewer. Do not interpret that initial anchor as an authenticated self-promotion event.

## Dry run first

The default is a configuration-only dry run: no password is read and **no database connection occurs**. It validates arguments and prints the non-secret target host/database, email and operation. It cannot verify whether the account, actor or schema exists. Example with placeholders:

```powershell
npm run db:seed:platform-admin -- --mode create --email new-admin@example.com --name "Platform Administrator" --database-host db.example.com:5432 --database-name clientflow --first-admin --allow-remote --reason "Approved initial platform bootstrap" --approval-ref CHANGE-123
```

For promotion, replace `--mode create --first-admin` with `--mode promote --actor-id EXISTING_ADMIN_USER_ID`. Verify the dry-run target before adding `--apply`. Omit `--allow-remote` for an actual loopback target. There are no `PLATFORM_ADMIN_*` identity defaults. The old `PLATFORM_ADMIN_PASSWORD` environment mechanism is explicitly rejected; remove that variable from the operator process rather than reusing it.

## Apply without exposing the password

Create requires `--apply --password-stdin` and a newly generated 16–128-character password containing uppercase, lowercase, a digit and a symbol. There is no fallback. Use a password manager/secret manager; do not put a password literal in shell history, an argument, an environment variable or an approval reference/reason. The script refuses plaintext terminal stdin, oversized input and multiple lines. It accepts a single piped line with an optional final newline. Use ASCII for generated bootstrap passwords when piping through Windows PowerShell's legacy native encoding.

On Windows, a masked prompt can supply stdin without placing the password in the command line (replace only the non-secret target/approval placeholders after reviewing the dry run):

```powershell
$bootstrapSecure = Read-Host "New bootstrap password from your password manager" -AsSecureString
$bootstrapPointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($bootstrapSecure)
try {
  [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bootstrapPointer) | npm.cmd run db:seed:platform-admin -- --mode create --email new-admin@example.com --database-host db.example.com:5432 --database-name clientflow --first-admin --allow-remote --reason "Approved initial platform bootstrap" --approval-ref CHANGE-123 --apply --password-stdin
} finally {
  [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bootstrapPointer)
  $bootstrapSecure.Dispose()
  Remove-Variable bootstrapSecure, bootstrapPointer
}
```

Promotion uses the reviewed command plus `--apply`, with **no password input flag**. Disable terminal recording/transcription or other logging that might capture secret input through the surrounding environment. Clearing buffers does not promise erasure of managed strings or protection from a compromised workstation.

## Atomicity, output and follow-up

A transaction-wide advisory lock serializes this tool's bootstrap/promotion operations. Database predicates recheck actor/target eligibility and the first-admin condition after lock acquisition. Create commits the user, credential and audit event together. Promotion commits its role change, session revocation and audit event together. An audit failure rolls back the operation. This is not a lock shared by every independent administrator writer, and the audit table is not presented as tamper-proof against the maintenance login itself.

Success prints only the mode, target user ID, completed outcome and MFA reminder. Failure prints a reviewed validation message or a generic unconfirmed-failure message, never a raw driver exception, SQL parameters, connection string, password or hash. Database/provider failures can leave the client's knowledge of the outcome uncertain: inspect the target and audit record before retrying. No-op/ineligible operations do not produce completed audit entries.

Audit actions are `bootstrap_platform_admin` and `promote_platform_admin`, with approval reference, reason and reviewed before/after role state. Keep the external approval with the maintenance evidence. Verify the account can complete email verification and MFA, save backup codes, and review the audit record. If access must be withdrawn, use the approved role-revocation process and revoke sessions; this tool intentionally has no automatic destructive rollback or password-reset mode.

## Verification

Unit/CLI tests validate unsafe runtimes, missing/duplicate flags, target mismatch, remote acknowledgement, strong bounded stdin input, weak-secret rejection and a no-contact dry run against an unreachable synthetic target. Real disposable PostgreSQL tests cover first-admin admission, hashed credentials, duplicate refusal without credential changes, explicit promotion and session revocation, actor/target eligibility, audit rollback, and real CLI stdin execution with secret-free output. No real account is created/promoted during these tests. No migration or runtime environment key is required.
