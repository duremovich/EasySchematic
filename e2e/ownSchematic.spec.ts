import { test, expect, type Page } from "@playwright/test";

/** Reloading a tab brings back that tab's schematic, not the one another tab saved last. */

const name = (page: Page) => page.evaluate(() =>
  (JSON.parse(sessionStorage.getItem("easyschematic-autosave-tab") ?? "{}") as { name?: string }).name);
const devices = (page: Page) => page.locator(".react-flow__node-device");

test("each tab reloads into its own schematic", async ({ context }) => {
  await context.addInitScript(() => localStorage.setItem("easyschematic-skip-landing", "1"));
  const a = await context.newPage();
  await a.goto("/?fixture=test");
  await expect(a.getByText("EasySchematic Test Fixture", { exact: true }).first()).toBeVisible({ timeout: 30_000 });
  const b = await context.newPage();
  await b.goto("/");
  await expect(devices(b).first()).toBeVisible({ timeout: 30_000 });
  await b.getByRole("button", { name: "File", exact: true }).click();
  await b.getByRole("button", { name: /^New/ }).first().click();
  await expect(devices(b)).toHaveCount(0);

  await a.reload();
  await expect(a.getByText("EasySchematic Test Fixture", { exact: true }).first()).toBeVisible({ timeout: 30_000 });
  await expect(devices(a).first()).toBeVisible();
  await b.reload();
  await expect(b.locator(".react-flow")).toBeVisible({ timeout: 30_000 });
  await expect.poll(() => name(b)).toBe("Untitled Schematic");
  await expect(devices(b)).toHaveCount(0);
});
