import { describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { connectFixtureDatabase } from "../../scripts/database-tests/connection.mjs";

describe("migrated UTC history defaults (CF-106)", () => {
  it.each(["UTC", "Asia/Kolkata", "America/Los_Angeles"])(
    "stores UTC defaults with real triggers under %s",
    async (zone) => {
      const connection = await connectFixtureDatabase();
      const id = randomUUID();
      try {
        await connection.query("BEGIN");
        await connection.query("select set_config('TimeZone',$1,true)", [zone]);
        expect(
          (await connection.query("select current_setting('TimeZone') as zone")).rows[0].zone,
        ).toBe(zone);
        await connection.query("insert into organizations(id,name,slug) values($1,'UTC',$1)", [id]);
        await connection.query("insert into \"user\"(id,name,email) values($1,'UTC',$2)", [
          id,
          `${id}@example.invalid`,
        ]);
        await connection.query(
          "insert into clients(id,organization_id,name,status) values($1,$1,'UTC','active')",
          [id],
        );
        await connection.query(
          "insert into projects(id,organization_id,client_id,name,status) values($1,$1,$1,'UTC','planning')",
          [id],
        );
        await connection.query(
          "insert into tasks(id,organization_id,project_id,title,status) values($1,$1,$1,'UTC','todo')",
          [id],
        );
        await connection.query(
          "insert into task_comments(id,organization_id,task_id,author_user_id,body) values($1,$1,$1,$1,'UTC')",
          [id],
        );
        await connection.query(
          "insert into task_audit_logs(id,organization_id,task_id,action) values($1,$1,$1,'fixture')",
          [id],
        );
        await connection.query(
          "insert into time_entries(id,organization_id,project_id,task_id,user_id,minutes) values($1,$1,$1,$1,$1,5)",
          [id],
        );
        await connection.query(
          "insert into support_tickets(id,organization_id,created_by_user_id,subject,description,category) values($1,$1,$1,'UTC','UTC','general')",
          [id],
        );
        await connection.query(
          "insert into support_ticket_messages(id,ticket_id,author_user_id,author_role,body) values($1,$1,$1,'user','UTC')",
          [id],
        );
        await connection.query(
          "insert into support_ticket_events(id,ticket_id,event_type) values($1,$1,'fixture')",
          [id],
        );
        const columns = [
          ["organizations", "created_at"],
          ["organizations", "updated_at"],
          ["task_comments", "created_at"],
          ["task_comments", "updated_at"],
          ["task_audit_logs", "created_at"],
          ["time_entries", "created_at"],
          ["time_entries", "logged_at"],
          ["support_tickets", "created_at"],
          ["support_tickets", "last_activity_at"],
          ["support_ticket_messages", "created_at"],
          ["support_ticket_events", "created_at"],
        ];
        for (const [table, column] of columns) {
          // Identifiers come exclusively from the static list above.
          const row = (
            await connection.query(
              `select pg_typeof(${column})::text as type,
          extract(epoch from (${column}-(now() at time zone 'UTC')))::float8 as delta
          from ${table} where id=$1`,
              [id],
            )
          ).rows[0];
          expect(row, `${table}.${column}`).toEqual({
            type: "timestamp without time zone",
            delta: 0,
          });
        }
      } finally {
        await connection.query("ROLLBACK");
        await connection.end();
      }
    },
  );
});
