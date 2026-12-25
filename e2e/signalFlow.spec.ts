import { readFile } from "node:fs/promises";
import { test, expect } from "@playwright/test";
import { openTestFixture } from "./fixture";

test("Show Signal Flow runs dots along the connections and leaves them out of exports", async ({ page }) => {
  await openTestFixture(page);
  const dots = page.locator(".signal-flow");
  const toggle = async () => {
    await page.getByRole("button", { name: "View", exact: true }).first().click();
    await page.getByText("Show Signal Flow", { exact: true }).click();
  };
  await expect(dots).toHaveCount(0);
  await toggle();
  await expect(page.locator(".signal-flow-forward").first()).toBeAttached();
  await expect(page.locator(".signal-flow-both").first()).toBeAttached();

  await page.getByRole("button", { name: "Export", exact: true }).first().click();
  const download = page.waitForEvent("download");
  await page.getByText("Export as SVG", { exact: true }).click();
  const svg = await readFile(await (await download).path(), "utf8");
  expect(svg).toContain("<path");
  expect(svg).not.toContain("signal-flow");

  // Back on the canvas once the export is done.
  await expect(dots.first()).toBeAttached();
  await toggle();
  await expect(dots).toHaveCount(0);
});
