import { Client } from "@neondatabase/serverless";
export async function seedPublicPlans(databaseUrl) {
  const target = new URL(databaseUrl);
  if (
    target.hostname !== "127.0.0.1" ||
    !/^\/cf083_[a-f0-9]{32}$/.test(target.pathname) ||
    target.username !== "cf083" ||
    target.password !== "cf083-test-only"
  )
    throw new Error("Quality seed requires an owned disposable database.");
  const client = new Client(databaseUrl);
  await client.connect();
  try {
    await client.query(
      "UPDATE plans SET monthly_price_cents=2900,yearly_price_cents=29000,features=$1::jsonb,display_order=1 WHERE id='gate-plan'",
      [JSON.stringify(["Projects and clients", "Team collaboration"])],
    );
    await client.query(
      "INSERT INTO plans(id,code,name,monthly_price_cents,yearly_price_cents,features,display_order) VALUES ('quality-starter','starter','Starter',900,9000,$1::jsonb,0),('quality-enterprise','enterprise','Enterprise',NULL,NULL,$2::jsonb,2)",
      [
        JSON.stringify(["Client management"]),
        JSON.stringify(["Custom limits", "Dedicated support"]),
      ],
    );
  } finally {
    await client.end();
  }
}
