import { test, expect, type BrowserContext, type Page } from "@playwright/test";

/** Two tabs share one autosave, but each must keep its own schematic and file. */

const FILE = "Mine.json";
const nodes = (page: Page) => page.locator(".react-flow__node-device");

async function openTab(context: BrowserContext, url: string) {
  const page = await context.newPage();
  await page.goto(url);
  await expect(page.locator(".react-flow")).toBeVisible({ timeout: 30_000 });
  await page.waitForTimeout(1_500);
  return page;
}
const onDisk = (page: Page) => page.evaluate(async (name) => {
  const handle = await (await navigator.storage.getDirectory()).getFileHandle(name);
  const { name: title, nodes } = JSON.parse(await (await handle.getFile()).text()) as { name: string; nodes: unknown[] };
  return { title, count: nodes.length };
}, FILE);

/** The test schematic, which has a rack page, saved to a real browser file. */
async function tabWithFile(context: BrowserContext) {
  await context.addInitScript(() => localStorage.setItem("easyschematic-skip-landing", "1"));
  const page = await openTab(context, "/?fixture=test");
  await expect(nodes(page).first()).toBeVisible();
  await page.evaluate(async (name) => {
    const handle = await (await navigator.storage.getDirectory()).getFileHandle(name, { create: true });
    Object.assign(window, { showSaveFilePicker: async () => handle });
  }, FILE);
  await save(page);
  return page;
}
async function save(page: Page) {
  await page.keyboard.press("Control+s");
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();
  await expect(page.getByText("Saved", { exact: true })).toBeHidden();
}
async function toRacksAndBack(page: Page) {
  await page.getByText("Racks", { exact: true }).first().click();
  await expect(page.locator(".react-flow")).toBeHidden();
  await page.getByText("Schematic", { exact: true }).first().click();
  await expect(page.locator(".react-flow")).toBeVisible();
  await page.waitForTimeout(500);
}
async function startNewInAnotherTab(context: BrowserContext) {
  const other = await openTab(context, "/");
  await other.getByRole("button", { name: "File", exact: true }).click();
  await other.getByRole("button", { name: /^New/ }).first().click();
  await expect(nodes(other)).toHaveCount(0);
  return other;
}

test("a trip to Racks can't bring another tab's schematic into this tab's file", async ({ context }) => {
  const mine = await tabWithFile(context);
  const saved = await onDisk(mine);
  const devices = await nodes(mine).count();
  const other = await startNewInAnotherTab(context);

  await mine.bringToFront();
  await toRacksAndBack(mine);
  await expect(nodes(mine)).toHaveCount(devices);
  await save(mine);
  expect(await onDisk(mine)).toEqual(saved);
  await expect(nodes(other)).toHaveCount(0);

  // Reloading the page may load what the other tab saves, but must not keep this tab's file.
  await other.bringToFront();
  await other.getByRole("button", { name: "File", exact: true }).click();
  await other.getByRole("button", { name: /^New/ }).first().click();
  await mine.bringToFront();
  await mine.goto("/");
  await expect(mine.locator(".react-flow")).toBeVisible({ timeout: 30_000 });
  await expect(mine.getByText("Untitled Schematic", { exact: true }).first()).toBeVisible();
  await mine.waitForTimeout(1_000);
  await expect(nodes(mine)).toHaveCount(0);
  await mine.evaluate(() => Object.assign(window, {
    asked: 0,
    showSaveFilePicker: async () => {
      (window as unknown as { asked: number }).asked++;
      throw new DOMException("dismissed", "AbortError");
    },
  }));
  await mine.keyboard.press("Control+s");
  await expect.poll(() => mine.evaluate(() => (window as unknown as { asked: number }).asked)).toBe(1);
  expect(await onDisk(mine)).toEqual(saved);
});

test("switching pages doesn't overwrite another tab's unsaved work", async ({ context }) => {
  const mine = await tabWithFile(context);
  const other = await startNewInAnotherTab(context);
  await other.close();
  await mine.bringToFront();
  await toRacksAndBack(mine);
  await expect(nodes(mine).first()).toBeVisible();
  const reopened = await openTab(context, "/");
  await expect(nodes(reopened)).toHaveCount(0);
  await expect(reopened.getByText("Untitled Schematic", { exact: true }).first()).toBeVisible();
});

test("with one tab, a trip to Racks keeps the schematic, its last change and undo", async ({ context }) => {
  const page = await tabWithFile(context);
  const before = await nodes(page).count();
  await page.evaluate(() => {
    for (const key of ["a", "c", "v"]) window.dispatchEvent(new KeyboardEvent("keydown", { key, ctrlKey: true, bubbles: true }));
  });
  await toRacksAndBack(page);
  const after = await nodes(page).count();
  expect(after).toBeGreaterThan(before);
  await page.keyboard.press("Control+z");
  await expect(nodes(page)).toHaveCount(before);
  await save(page);
  expect((await onDisk(page)).title).toBe("Mine");
});
