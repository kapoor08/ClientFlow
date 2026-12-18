import { test, expect, type BrowserContext } from "@playwright/test";
import { completePlatformMfa } from "./helpers/platform-mfa";
const password = "Gate-Fixture-Password1!";
const base = "http://127.0.0.1:3187";
let caller = 10;
test.beforeEach(async ({ context }) => {
  const identity = process.env.CLIENTFLOW_CRITICAL_IDENTITY!;
  const owned = await context.request.get(`${base}/__cf087_${identity}.txt`);
  expect(owned.status()).toBe(200);
  expect(await owned.text()).toBe(identity);
  // Independent synthetic callers keep this authorization matrix below the
  // actual per-IP abuse ceiling; dedicated limiter tests check exhaustion.
  await context.setExtraHTTPHeaders({ "X-Forwarded-For": `203.0.113.${caller++}` });
});
async function login(context: BrowserContext, role: string) {
  const response = await context.request.post(`${base}/api/auth/sign-in/email`, {
    data: { email: `gate-${role}@example.invalid`, password },
    headers: { Origin: base },
  });
  expect(response.status(), `sign-in ${role}`).toBe(200);
  if (role === "platform") await completePlatformMfa(context);
  await context.addCookies([
    {
      name: "active_org_id",
      value: `gate-org-${role === "foreign" ? "b" : ["sso", "ip", "expired"].includes(role) ? role : "a"}`,
      url: base,
    },
  ]);
}
function headers(org = "a") {
  return { "X-ClientFlow-Workspace": `gate-org-${org}` };
}
const input = {
  name: "Gate created client",
  company: "Gate",
  contactName: "Fixture",
  contactEmail: "",
  contactPhone: "",
  status: "active",
};

test("real browser sign-in reaches the intended workspace and signs out", async ({
  page,
  context,
}) => {
  await page.goto("/auth/sign-in?redirectTo=/clients");
  await page.getByLabel("Email", { exact: true }).fill("gate-owner@example.invalid");
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Sign In", exact: true }).click();
  await expect(page).toHaveURL(/\/clients(?:\?.*)?$/);
  await expect(page.getByText("Gate client A", { exact: true }).first()).toBeVisible();
  await expect(page.getByText("Gate client B", { exact: true })).toHaveCount(0);
  const old = (await context.cookies())
    .filter((cookie) => cookie.name.includes("session_token"))
    .map((cookie) => `${cookie.name}=${cookie.value}`)
    .join("; ");
  expect(old).not.toBe("");
  expect(
    (
      await context.request.post(`${base}/api/auth/sign-out`, {
        data: {},
        headers: { Origin: base },
      })
    ).ok(),
  ).toBe(true);
  const response = await page.request.get("/api/clients", {
    headers: { Cookie: old, ...headers() },
  });
  expect(response.status()).toBe(401);
});

for (const [role, canCreate, canRead] of [
  ["owner", true, true],
  ["admin", true, true],
  ["manager", true, true],
  ["member", false, true],
  ["client", false, false],
] as const)
  test(`role matrix ${role}: direct reads and writes follow effective capabilities`, async ({
    context,
  }) => {
    await login(context, role);
    const read = await context.request.get(`${base}/api/clients`, { headers: headers() });
    expect(read.status()).toBe(canRead ? 200 : 403);
    if (canRead) {
      const body = await read.json();
      expect(JSON.stringify(body)).toContain("Gate client A");
      expect(JSON.stringify(body)).not.toContain("Gate client B");
    }
    const write = await context.request.post(`${base}/api/clients`, {
      headers: headers(),
      data: { ...input, name: `Gate created by ${role}` },
    });
    expect(write.status()).toBe(canCreate ? 201 : 403);
    if (role === "member")
      expect(
        (await context.request.get(`${base}/api/webhooks`, { headers: headers() })).status(),
      ).toBe(403);
  });

test("foreign related IDs and workspace bindings cannot cross tenants", async ({ context }) => {
  await login(context, "owner");
  expect(
    (await context.request.get(`${base}/api/clients`, { headers: headers("b") })).status(),
  ).toBe(409);
  expect(
    (
      await context.request.post(`${base}/api/org/switch`, {
        data: { organizationId: "gate-org-b" },
      })
    ).status(),
  ).toBe(403);
  for (const path of ["/api/projects/gate-project-b", "/api/tasks/gate-task-b"]) {
    const owned = await context.request.get(base + path.replaceAll("-b", "-a"), {
      headers: headers(),
    });
    expect(owned.status(), `owned control ${path}`).toBe(200);
    const response = await context.request.get(base + path, { headers: headers() });
    expect([403, 404]).toContain(response.status());
    expect(await response.text()).not.toContain("Gate project B");
  }
  const ownedFiles = await context.request.get(`${base}/api/files?projectId=gate-project-a`, {
    headers: headers(),
  });
  expect(ownedFiles.status()).toBe(200);
  expect(JSON.stringify(await ownedFiles.json())).toContain("Gate file A");
  const foreignFiles = await context.request.get(`${base}/api/files?projectId=gate-project-b`, {
    headers: headers(),
  });
  expect(foreignFiles.status()).toBe(200);
  expect(await foreignFiles.json()).toEqual({ files: [] });
});
test("API-key routes bind tenant identity and reject foreign project clients", async ({
  request,
}) => {
  const key = { "X-API-Key": "cf_gate_fixture_key_only" };
  const read = await request.get("/api/v1/clients", { headers: key });
  expect(read.status()).toBe(200);
  const body = await read.text();
  expect(body).toContain("Gate client A");
  expect(body).not.toContain("Gate client B");
  const write = await request.post("/api/v1/projects", {
    headers: key,
    data: { name: "Cross tenant attempt", clientId: "gate-client-b" },
  });
  expect([403, 404]).toContain(write.status());
  expect(
    (await request.get("/api/v1/clients", { headers: { "X-API-Key": "invalid" } })).status(),
  ).toBe(401);
});
test("password sessions cannot access an SSO-required workspace", async ({ context }) => {
  await login(context, "sso");
  const response = await context.request.get(`${base}/api/clients`, { headers: headers("sso") });
  expect(response.status()).toBe(403);
  expect(await response.text()).toContain("SSO");
});
test("blocked IP and suspended accounts cannot establish ordinary sessions", async ({
  request,
}) => {
  for (const role of ["ip", "suspended"]) {
    const response = await request.post("/api/auth/sign-in/email", {
      headers: { Origin: base },
      data: { email: `gate-${role}@example.invalid`, password },
    });
    expect(response.status()).toBe(403);
    expect(response.headers()["set-cookie"] || "").not.toContain("session_token=");
  }
});
test("inactive subscriptions deny workspace data while platform admins stay out of tenant routes", async ({
  context,
}) => {
  await login(context, "expired");
  expect(
    (await context.request.get(`${base}/api/clients`, { headers: headers("expired") })).status(),
  ).toBe(402);
  await context.clearCookies();
  await login(context, "platform");
  expect((await context.request.get(`${base}/api/clients`, { headers: headers() })).status()).toBe(
    403,
  );
});

test("upload content route rejects anonymous uploads", async ({ request }) => {
  const response = await request.post("/api/files/uploads/gate-missing-intent/content", {
    data: "fixture",
  });
  expect(response.status()).toBe(401);
});

test("stored comment markup is sanitized and remains safe in the task UI", async ({
  context,
  page,
}) => {
  await login(context, "owner");
  const path = "/api/tasks/gate-task-a/comments";
  const write = await context.request.post(base + path, {
    headers: headers(),
    data: {
      body: '<p>Gate safe comment</p><img src="x" onerror="window.__gateXss=true"><script>window.__gateXss=true</script>',
    },
  });
  expect(write.status()).toBe(201);
  const read = await context.request.get(base + path, { headers: headers() });
  expect(read.status()).toBe(200);
  const stored = JSON.stringify(await read.json());
  expect(stored).toContain("Gate safe comment");
  expect(stored).not.toMatch(/onerror|<script|<img/);
  await page.goto("/tasks?task=gate-task-a");
  await expect(page.getByText("Gate safe comment", { exact: true })).toBeVisible();
  expect(await page.evaluate(() => Reflect.get(window, "__gateXss"))).toBeUndefined();
});
