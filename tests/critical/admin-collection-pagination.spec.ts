import { test, expect } from "@playwright/test";
import { completePlatformMfa } from "./helpers/platform-mfa";
const base = "http://127.0.0.1:3187";
test.beforeEach(async ({ context }) => {
  expect(
    await (
      await context.request.get(`${base}/__cf087_${process.env.CLIENTFLOW_CRITICAL_IDENTITY!}.txt`)
    ).text(),
  ).toBe(process.env.CLIENTFLOW_CRITICAL_IDENTITY);
  const login = await context.request.post(`${base}/api/auth/sign-in/email`, {
    headers: { Origin: base },
    data: { email: "gate-platform@example.invalid", password: "Gate-Fixture-Password1!" },
  });
  expect(login.status()).toBe(200);
  await completePlatformMfa(context);
});
test("organization tabs fetch only the active collection and retain independent pagination/filter state", async ({
  page,
}) => {
  const response = await page.goto(`${base}/admin/organizations/gate-org-a`);
  const html = await response!.text();
  expect(html).not.toContain("PO024 project 045");
  expect(html).not.toContain("PO024 client 045");
  const reject = page.getByRole("button", { name: "Reject non-essential", exact: true });
  if (await reject.isVisible()) await reject.click();
  await page.getByRole("tab", { name: "Projects", exact: true }).click({ noWaitAfter: true });
  await expect(page).toHaveURL(/tab=projects/);
  const table = page.getByRole("table", { name: "Projects", exact: true });
  await expect(table.locator("tbody tr")).toHaveCount(20);
  const first = await table.locator("tbody tr").first().textContent();
  await page
    .getByRole("navigation", { name: "Projects pagination" })
    .getByRole("link", { name: "Next", exact: true })
    .click({ noWaitAfter: true });
  await expect(page).toHaveURL(/projectsPage=2/);
  await expect(table.locator("tbody tr").first()).not.toHaveText(first!);
  await page.getByRole("tab", { name: "Clients", exact: true }).click({ noWaitAfter: true });
  await expect(page).toHaveURL(/tab=clients/);
  await expect(
    page.getByRole("table", { name: "Clients", exact: true }).locator("tbody tr"),
  ).toHaveCount(20);
  await page
    .getByRole("navigation", { name: "Clients pagination" })
    .getByRole("link", { name: "Next", exact: true })
    .click({ noWaitAfter: true });
  await expect(page).toHaveURL(/clientsPage=2/);
  await page.getByRole("tab", { name: "Projects", exact: true }).click({ noWaitAfter: true });
  await expect(page.getByRole("navigation", { name: "Projects pagination" })).toContainText(
    "Page 2",
  );
  await page.getByRole("textbox", { name: "Search projects" }).fill("PO024 project 045");
  await page.getByRole("button", { name: "Apply filters" }).click({ noWaitAfter: true });
  await expect(table.locator("tbody tr")).toHaveCount(1);
  await expect(table).toContainText("PO024 project 045");
  await expect(page).toHaveURL(
    (url) =>
      url.searchParams.get("projectsPage") === null && url.searchParams.get("clientsPage") === "2",
  );
  await page.reload();
  await expect(page.getByRole("tab", { name: "Projects", exact: true })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await expect(table).toContainText("PO024 project 045");
  await page.goBack();
  await expect(page.getByRole("navigation", { name: "Projects pagination" })).toContainText(
    "Page 2",
  );
});
test("incident sections page independently without loading all history", async ({ page }) => {
  const response = await page.goto(`${base}/admin/status/incidents`);
  expect(await response!.text()).not.toContain("PO024 incident 001");
  const active = page.getByRole("navigation", { name: "Active incidents pagination" });
  const resolved = page.getByRole("navigation", { name: "Resolved incidents pagination" });
  await expect(active).toContainText("45 results");
  await expect(resolved).toContainText("45 results");
  const reject = page.getByRole("button", { name: "Reject non-essential", exact: true });
  if (await reject.isVisible()) await reject.click();
  await active.getByRole("link", { name: "Next", exact: true }).click({ noWaitAfter: true });
  await expect(active).toContainText("Page 2");
  await expect(resolved).toContainText("Page 1");
  await resolved.getByRole("link", { name: "Next", exact: true }).click({ noWaitAfter: true });
  await expect(page).toHaveURL(
    (url) =>
      url.searchParams.get("activePage") === "2" && url.searchParams.get("resolvedPage") === "2",
  );
  await expect(active).toContainText("Page 2");
  await expect(resolved).toContainText("Page 2");
});
