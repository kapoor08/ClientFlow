import { chromium, expect } from "@playwright/test";
import { rmSync, writeFileSync } from "node:fs";
import { assertReadyWorkspace, e2eEnvironment } from "./environment";

export default async function globalSetup() {
  const fixture = e2eEnvironment();
  // A previous/failed attempt is never a fallback authentication mechanism.
  rmSync(fixture.statePath, { force: true });
  const browser = await chromium.launch({
    timeout: 90000,
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || undefined,
  });
  let saved = false;
  try {
    const context = await browser.newContext({ baseURL: fixture.baseURL });
    context.setDefaultTimeout(90000);
    context.setDefaultNavigationTimeout(180000);
    const owned = await context.request.get(fixture.marker, { maxRedirects: 0 });
    if (owned.status() !== 200 || (await owned.text()) !== fixture.identity)
      throw new Error("E2E server identity mismatch; refusing authentication or mutation.");
    const page = await context.newPage();
    await page.goto("/auth/sign-in?redirectTo=/clients");
    await page.getByLabel("Email", { exact: true }).fill("gate-owner@example.invalid");
    await page.getByLabel("Password", { exact: true }).fill("Gate-Fixture-Password1!");
    const [signIn] = await Promise.all([
      page.waitForResponse(
        (response) =>
          response.url() === `${fixture.baseURL}/api/auth/sign-in/email` &&
          response.request().method() === "POST",
        { timeout: 90000 },
      ),
      page.getByRole("button", { name: "Sign In", exact: true }).click(),
    ]);
    if (signIn.status() !== 200)
      throw new Error(
        "Provisioned E2E account sign-in failed; no registration fallback is allowed.",
      );
    await expect(page).toHaveURL(`${fixture.baseURL}/clients`, { timeout: 90000 });
    await expect(page.getByText("Gate client A", { exact: true }).first()).toBeVisible({
      timeout: 90000,
    });
    const team = await context.request.get("/api/team", {
      headers: { "X-ClientFlow-Workspace": "gate-org-a" },
    });
    const clients = await context.request.get("/api/clients", {
      headers: { "X-ClientFlow-Workspace": "gate-org-a" },
    });
    if (team.status() !== 200 || clients.status() !== 200)
      throw new Error("E2E workspace policy or subscription denied access.");
    const { access } = await team.json();
    const data = await clients.json();
    const createClient = page.getByRole("link", { name: "Add Client", exact: true });
    await expect(createClient).toBeVisible({ timeout: 90000 });
    assertReadyWorkspace({
      url: page.url(),
      organizationId: await page
        .locator('meta[name="clientflow-workspace"]')
        .getAttribute("content"),
      userId: access?.currentUserId,
      roleKey: access?.roleKey,
      canManage: access?.canManage,
      canCreateClient: (await createClient.getAttribute("href")) === "/clients/new",
      clientIds: Array.isArray(data.clients)
        ? data.clients.map((client: { id: string }) => client.id)
        : [],
    });
    // Unique, ignored, per-run state only; no trace/report receives credentials.
    writeFileSync(fixture.statePath, JSON.stringify(await context.storageState()), {
      mode: 0o600,
      flag: "wx",
    });
    saved = true;
  } finally {
    try {
      await browser.close();
    } catch (error) {
      saved = false;
      throw error;
    } finally {
      if (!saved) rmSync(fixture.statePath, { force: true });
    }
  }
  return () => {
    rmSync(fixture.statePath, { force: true });
  };
}
