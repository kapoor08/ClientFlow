import { beforeAll, afterAll, describe, expect, it } from "vitest";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { setup, cleanup, raw, table } from "./transaction-harness";
import { isSupportedExpansion } from "../../scripts/check-release-migrations.mjs";
let server: Server | undefined, url: string;
beforeAll(async () => {
  await setup();
  await raw(`create table ${table("cf082_old_client")} (id text primary key, name text not null)`);
  await raw(`insert into ${table("cf082_old_client")} (id,name) values ('before','Old client')`);
  server = createServer(async (request, response) => {
    try {
      if (request.method === "POST")
        await raw(
          `insert into ${table("cf082_old_client")} (id,name) values ('after','Old writer after failed build')`,
        );
      const rows = await raw(`select id,name from ${table("cf082_old_client")} order by id`);
      response.writeHead(200, { "Content-Type": "application/json" });
      response.end(JSON.stringify(rows));
    } catch {
      response.writeHead(500);
      response.end("Fixture query failed");
    }
  });
  await new Promise<void>((resolve) => server!.listen(0, "127.0.0.1", resolve));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => {
  if (server) {
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) =>
      server!.close((error) => (error ? reject(error) : resolve())),
    );
  }
  await cleanup();
});
describe("CF-082 post-expansion build failure with a running old client", () => {
  it("keeps the old HTTP reader/writer alive after the candidate build fails", async () => {
    expect((await fetch(url)).status).toBe(200);
    const ddl = `ALTER TABLE ${table("cf082_old_client")} ADD COLUMN optional_label text;`;
    expect(isSupportedExpansion(ddl)).toBe(true);
    await raw(ddl);
    // Failure after committed DDL models the old deployment hazard. The old
    // service remains the same running HTTP process and still selects/writes
    // only its original column contract; no automatic down migration runs.
    const buildCandidate = async () => {
      throw new Error("Synthetic post-migration build failure");
    };
    await expect(buildCandidate()).rejects.toThrow("post-migration build failure");
    const response = await fetch(url, { method: "POST" });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual([
      { id: "after", name: "Old writer after failed build" },
      { id: "before", name: "Old client" },
    ]);
    const rows = await raw(`select optional_label from ${table("cf082_old_client")} order by id`);
    expect(rows).toEqual([{ optional_label: null }, { optional_label: null }]);
  });
});
