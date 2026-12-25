import { readFile } from "node:fs/promises";
import { test, expect, type Page } from "@playwright/test";
import { openTestFixture } from "./fixture";

/** A noisy picture of the given size, which compresses badly, like a scanned floorplan. */
const picture = async (page: Page, width: number, height: number) => Buffer.from(await page.evaluate(async ([w, h]) => {
  const canvas = Object.assign(document.createElement("canvas"), { width: w, height: h });
  const ctx = canvas.getContext("2d")!;
  const px = ctx.createImageData(w, h);
  for (let i = 0; i < px.data.length; i++) px.data[i] = i % 4 === 3 ? 255 : (Math.imul(i, 2654435761) >>> 24);
  ctx.putImageData(px, 0, 0);
  return canvas.toDataURL("image/png").split(",")[1];
}, [width, height] as const), "base64");

const addImage = async (page: Page, buffer: Buffer) => {
  await page.getByRole("button", { name: "Insert", exact: true }).click();
  const chooser = page.waitForEvent("filechooser");
  await page.getByText("Add Image...", { exact: true }).click();
  await (await chooser).setFiles({ name: "plan.png", mimeType: "image/png", buffer });
  await expect(page.locator(".react-flow__node-image img")).toBeVisible();
};
const routes = (page: Page) => page.locator(".react-flow__edge-path").evaluateAll((els) => els.map((e) => e.getAttribute("d")).sort());
/** The routes once they have stopped changing: the first pass can run before devices are measured. */
const settledRoutes = async (page: Page) => {
  let last = "", since = 0;
  await expect.poll(async () => {
    const now = await routes(page);
    // Until they are routed, connections are drawn as a point.
    const routed = now.filter((d) => d && d.split("L").length > 2).length > 5;
    if (!routed || JSON.stringify(now) !== last) { last = JSON.stringify(now); since = Date.now(); }
    return routed && Date.now() - since > 2000;
  }, { timeout: 30_000, intervals: [250] }).toBe(true);
  return routes(page);
};

test("a big picture stays out of the autosave, survives a reload and travels in the file", async ({ page, browser }) => {
  test.setTimeout(90_000);
  await page.addInitScript(() => localStorage.setItem("easyschematic-skip-landing", "1"));
  await openTestFixture(page);
  const before = await settledRoutes(page);
  await addImage(page, await picture(page, 3600, 2400));
  await page.waitForTimeout(1000);
  expect(await settledRoutes(page)).toEqual(before);

  const file = await page.evaluate(async () => {
    const path = "/src/store.ts";
    const { useSchematicStore } = await import(path);
    return JSON.stringify(useSchematicStore.getState().exportToJSON());
  });
  expect(file).toContain("base64");
  expect(file.length).toBeLessThan(3_500_000);
  expect(await page.evaluate(() => localStorage.getItem("easyschematic-autosave")?.includes("base64"))).toBe(false);

  await page.goto("/");
  await expect(page.locator(".react-flow__node-image img")).toBeVisible({ timeout: 30_000 });

  // Another browser has never seen the picture.
  const other = await (await browser.newContext()).newPage();
  await openTestFixture(other);
  await other.evaluate(async (file) => {
    const path = "/src/store.ts";
    const { useSchematicStore } = await import(path);
    useSchematicStore.getState().importFromJSON(JSON.parse(file));
  }, file);
  await expect(other.locator(".react-flow__node-image img")).toBeVisible();
});

test("a picture can be locked, unlocked, printed to PDF and undone", async ({ page }) => {
  await openTestFixture(page);
  await addImage(page, await picture(page, 400, 300));
  const image = page.locator(".react-flow__node-image");

  await page.getByRole("button", { name: "Export", exact: true }).first().click();
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export as PDF" }).click();
  expect((await readFile(await (await download).path())).toString("latin1")).toContain("/Subtype /Image");

  const box = (await image.boundingBox())!;
  const corner = { x: box.x + 3, y: box.y + 3 };
  await page.mouse.click(corner.x, corner.y, { button: "right" });
  await page.getByText("Lock Image").click();
  await expect(image).toHaveClass(/locked/);
  await page.mouse.click(corner.x, corner.y, { button: "right" });
  await page.getByText("Unlock Image").click();
  await expect(image).not.toHaveClass(/locked/);
  for (let i = 0; i < 3; i++) await page.keyboard.press("Control+z");
  await expect(image).toHaveCount(0);
});
