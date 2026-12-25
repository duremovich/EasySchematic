import { readFile } from "node:fs/promises";
import { test, expect, type Page } from "@playwright/test";
import { jsPDF } from "jspdf";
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

const chooseFile = async (page: Page, name: string, mimeType: string, buffer: Buffer) => {
  await page.getByRole("button", { name: "Insert", exact: true }).click();
  const chooser = page.waitForEvent("filechooser");
  await page.getByText("Add Image or PDF...", { exact: true }).click();
  await (await chooser).setFiles({ name, mimeType, buffer });
};
const addImage = async (page: Page, buffer: Buffer) => {
  await chooseFile(page, "plan.png", "image/png", buffer);
  await expect(page.locator(".react-flow__node-image img")).toBeVisible();
};
/** An 800 x 1200 page with a red box at the bottom right, in a pattern tile three times as wide. */
const pagePatternPdf = () => {
  const stream = (dict: string, text: string) => `<< ${dict} /Length ${text.length} >>\nstream\n${text}\nendstream`;
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 800 1200] /Contents 4 0 R /Resources << /Pattern << /P1 5 0 R >> >> >>",
    stream("", "/Pattern cs /P1 scn 0 0 800 1200 re f"),
    stream("/Type /Pattern /PatternType 1 /PaintType 1 /TilingType 1 /BBox [-400 0 2000 1200] /XStep 2400 /YStep 1200 /Resources << >>", "1 0 0 rg 600 60 160 120 re f"),
  ];
  return Buffer.from(`%PDF-1.4\n${objects.map((o, i) => `${i + 1} 0 obj\n${o}\nendobj\n`).join("")}trailer << /Root 1 0 R /Size 6 >>\n%%EOF`);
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

test("a page of a PDF can be picked and added; a damaged PDF says so", async ({ page }) => {
  const pdf = new jsPDF({ orientation: "landscape", unit: "in", format: [11, 17] });
  pdf.text("Sheet 1", 2, 2);
  pdf.addPage([8.5, 11], "portrait");
  pdf.text("Sheet 2", 2, 2);
  await openTestFixture(page);

  await chooseFile(page, "plans.pdf", "application/pdf", Buffer.from(pdf.output("arraybuffer")));
  const dialog = page.getByRole("dialog", { name: "Choose a page" });
  await expect(dialog.locator("canvas")).toBeVisible({ timeout: 30_000 });
  await dialog.getByRole("button", { name: "Next" }).click();
  await dialog.getByRole("button", { name: "Add page 2" }).click();
  await expect(dialog).toHaveCount(0);
  const image = page.locator(".react-flow__node-image img");
  await expect(image).toBeVisible({ timeout: 15_000 });
  await expect(image).toHaveAttribute("alt", "plans.pdf, page 2");
  // Page 2 is the upright one.
  expect(await image.evaluate((el: HTMLImageElement) => [el.naturalWidth, el.naturalHeight])).toEqual([3091, 4000]);

  // Some print drivers put a logo in a pattern tile wider than the page. The reader crops
  // such a tile unless it is given room for it.
  await chooseFile(page, "pattern.pdf", "application/pdf", pagePatternPdf());
  await expect(page.getByAltText("pattern.pdf", { exact: true })).toBeVisible({ timeout: 15_000 });
  expect(await page.getByAltText("pattern.pdf", { exact: true }).evaluate((el: HTMLImageElement) => {
    const canvas = Object.assign(document.createElement("canvas"), { width: 100, height: 100 });
    const ctx = canvas.getContext("2d")!;
    ctx.drawImage(el, 0, 0, 100, 100);
    const [r, g, b] = ctx.getImageData(85, 90, 1, 1).data;
    return r > 200 && g < 60 && b < 60;
  })).toBe(true);

  await chooseFile(page, "bad.pdf", "application/pdf", Buffer.from("%PDF-1.4 nonsense"));
  await expect(page.getByText("Couldn't read bad.pdf. It may be damaged.")).toBeVisible();
});
