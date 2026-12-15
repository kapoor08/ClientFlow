/** Privileged operator tool. Never auto-load .env or accept password arguments. */
import { neon } from "@neondatabase/serverless";
import {
  parseBootstrapOptions,
  readBootstrapPassword,
  executeAdminBootstrap,
  BootstrapError,
} from "./platform-admin/bootstrap.mjs";
if (process.argv.slice(2).length === 1 && process.argv[2] === "--help") {
  console.log(
    "Usage: npm run db:seed:platform-admin -- --mode create|promote --email EMAIL --reason REASON --approval-ref REF --database-host HOST --database-name NAME [--name NAME] [--actor-id ID | --first-admin] [--allow-remote] [--apply] [--password-stdin]",
  );
  console.log(
    "Dry run by default: no database connection. Create requires --password-stdin with --apply. See docs/PLATFORM_ADMIN_BOOTSTRAP.md.",
  );
} else {
  try {
    const config = parseBootstrapOptions(process.argv.slice(2), process.env);
    if (!config.apply)
      console.log(
        JSON.stringify({
          mode: config.mode,
          databaseHost: config.host,
          databaseName: config.database,
          targetEmail: config.email,
          apply: false,
          databaseContacted: false,
        }),
      );
    else {
      let password =
        config.mode === "create" ? await readBootstrapPassword(process.stdin) : undefined;
      try {
        const result = await executeAdminBootstrap(neon(config.connection), config, password);
        console.log(
          JSON.stringify({
            mode: config.mode,
            targetUserId: result.id,
            outcome: "completed",
            passwordDisclosed: false,
            mfaRequired: true,
          }),
        );
      } finally {
        password = undefined;
      }
    }
  } catch (error) {
    // Driver errors can contain connection strings, bound values or hashes.
    console.error(
      error instanceof BootstrapError
        ? error.message
        : "Bootstrap failed. No success was confirmed. Review database state and the approval record before retrying.",
    );
    process.exitCode = 1;
  }
}
