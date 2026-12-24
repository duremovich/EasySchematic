import { expect, type Page } from "@playwright/test";

/** Open the app on the test fixture and wait until the fixture is what is showing. The demo
 *  schematic draws first and is replaced when the fixture file arrives, so waiting for any
 *  device or connection can catch the demo. */
export async function openTestFixture(page: Page) {
  await page.goto("/?fixture=test");
  await expect(page.getByText("EasySchematic Test Fixture", { exact: true }).first()).toBeVisible({ timeout: 30_000 });
  await expect(page.locator(".react-flow__edge").first()).toBeVisible({ timeout: 30_000 });
}
