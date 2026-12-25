import { test, expect } from "@playwright/test";
import { openTestFixture } from "./fixture";

test("Shift-clicking a header sorts the Cable Schedule by a second column", async ({ page }) => {
  await openTestFixture(page);
  await page.getByRole("button", { name: "Reports", exact: true }).first().click();
  await page.getByText(/^Cable Schedule/).first().click();
  const headers = page.locator("thead th");
  const column = async (name: RegExp) => {
    const i = (await headers.allTextContents()).findIndex((t) => name.test(t));
    return page.locator("tbody tr").evaluateAll((trs, i) => trs.map((tr) => (tr as HTMLTableRowElement).cells[i]?.textContent ?? ""), i);
  };
  await headers.filter({ hasText: /^Signal/ }).click();
  await headers.filter({ hasText: /^Cable ID/ }).click({ modifiers: ["Shift"] });
  await headers.filter({ hasText: /^Cable ID/ }).click({ modifiers: ["Shift"] });
  await expect(headers.filter({ hasText: /^Signal/ })).toHaveText("Signal ↑1");
  await expect(headers.filter({ hasText: /^Cable ID/ })).toHaveText("Cable ID ↓2");

  const signals = await column(/^Signal/), ids = await column(/^Cable ID/);
  const { compare } = new Intl.Collator(undefined, { numeric: true });
  const got = signals.map((s, i) => [s, ids[i]]);
  expect(new Set(signals).size).toBeGreaterThan(1);
  expect(new Set(signals).size).toBeLessThan(signals.length);
  expect(got).toEqual([...got].sort((a, b) => compare(a[0], b[0]) || compare(b[1], a[1])));
});

test("a blank schematic started before the demo has loaded stays blank", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("easyschematic-skip-landing", "1"));
  let release = () => {};
  const held = new Promise<void>((resolve) => { release = resolve; });
  await page.route(/defaultSchematic/, async (route) => { await held; await route.continue(); });
  const demo = page.waitForResponse(/defaultSchematic/);
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: "File", exact: true }).click();
  await page.getByRole("button", { name: /^New/ }).first().click();
  release();
  await (await demo).finished();
  await page.waitForTimeout(500);
  await expect(page.locator(".react-flow__node-device")).toHaveCount(0);
});
