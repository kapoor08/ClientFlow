import { test, expect } from "@playwright/test";
import { e2eEnvironment } from "./environment";

test("CF-088 provisioned owner state reaches the intended workspace", async ({ page, context }) => {
  const fixture = e2eEnvironment();
  const owned = await context.request.get(fixture.marker, { maxRedirects: 0 });
  expect(owned.status()).toBe(200);
  expect(await owned.text()).toBe(fixture.identity);
  await page.goto("/clients");
  await expect(page).toHaveURL(`${fixture.baseURL}/clients`);
  await expect(page.locator('meta[name="clientflow-workspace"]')).toHaveAttribute(
    "content",
    "gate-org-a",
  );
  await expect(page.getByText("Gate client A", { exact: true }).first()).toBeVisible();
  await expect(page.getByText("Gate client B", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Add Client", exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "Add Client", exact: true })).toHaveAttribute(
    "href",
    "/clients/new",
  );
  const team = await context.request.get("/api/team", {
    headers: { "X-ClientFlow-Workspace": "gate-org-a" },
  });
  expect(team.status()).toBe(200);
  expect((await team.json()).access).toEqual({
    canManage: true,
    roleKey: "owner",
    currentUserId: "gate-user-owner",
  });
});
