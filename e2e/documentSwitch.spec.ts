import { test, expect, type Page } from "@playwright/test";

/** One schematic's content must never end up in another one's file or cloud copy. */

const NAME = "Other show.json";

async function boot(page: Page, url = "/") {
  await page.addInitScript(() => localStorage.setItem("easyschematic-skip-landing", "1"));
  await page.goto(url);
  await expect(page.locator(".react-flow__node").first()).toBeVisible({ timeout: 30_000 });
  await page.waitForTimeout(1_000);
}

/** Put a real browser file in place and have File > Open pick it. */
async function fileToOpen(page: Page, content: unknown) {
  await page.evaluate(async ([name, text]) => {
    const handle = await (await navigator.storage.getDirectory()).getFileHandle(name, { create: true });
    const writable = await handle.createWritable();
    await writable.write(text);
    await writable.close();
    Object.assign(window, { showOpenFilePicker: async () => [handle] });
  }, [NAME, JSON.stringify(content)]);
}
const onDisk = (page: Page) => page.evaluate(async (name) => {
  const handle = await (await navigator.storage.getDirectory()).getFileHandle(name);
  return JSON.parse(await (await handle.getFile()).text()) as { name: string; nodes: ({ id: string } | null)[] };
}, NAME);
const autosaved = (page: Page) => page.evaluate(() => JSON.parse(localStorage.getItem("easyschematic-autosave")!));

async function addSomething(page: Page) {
  const nodes = page.locator(".react-flow__node-device");
  const before = await nodes.count();
  await page.evaluate(() => {
    for (const key of ["a", "c", "v"]) window.dispatchEvent(new KeyboardEvent("keydown", { key, ctrlKey: true, bubbles: true }));
  });
  await expect.poll(() => nodes.count()).toBeGreaterThan(before);
}

test("undo after File→Open can't put the previous schematic into the opened file", async ({ page }) => {
  await boot(page);
  await addSomething(page); // gives the first schematic an undo step
  const doc = await autosaved(page);
  const one = doc.nodes.find((n: { type: string; parentId?: string }) => n.type === "device");
  await fileToOpen(page, { ...doc, name: "Other show", nodes: [{ ...one, parentId: undefined }], edges: [], bundles: {}, pages: [] });

  await page.keyboard.press("Control+o");
  const devices = page.locator(".react-flow__node-device");
  await expect(devices).toHaveCount(1);
  await page.keyboard.press("Control+z");
  await page.waitForTimeout(500);
  await expect(devices).toHaveCount(1);
  await page.keyboard.press("Control+s");
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();

  const saved = await onDisk(page);
  expect(saved.name).toBe("Other show");
  expect(saved.nodes.map((n) => n?.id)).toEqual([one.id]);
});

test("a damaged file isn't tied to the schematic that stays open", async ({ page }) => {
  await boot(page);
  const doc = await autosaved(page);
  await page.evaluate(() => Object.assign(window, {
    showSaveFilePicker: async () => { throw new DOMException("dismissed", "AbortError"); },
  }));
  await fileToOpen(page, { ...doc, name: "Damaged", nodes: [null] });
  await page.keyboard.press("Control+o");
  await expect(page.getByText(/^Other show\.json is damaged/)).toBeVisible();
  await page.keyboard.press("Control+s");
  await page.waitForTimeout(500);
  expect((await onDisk(page)).nodes).toEqual([null]);
});

test("Save to Cloud from the Racks tab keeps its link when the user goes back to Schematic", async ({ page }) => {
  const calls: string[] = [];
  let release = () => {};
  await page.route(/\/(auth\/me|schematics)(\/[^/]*)?$/, async (route) => {
    const req = route.request();
    const headers = {
      "access-control-allow-origin": new URL(page.url()).origin,
      "access-control-allow-credentials": "true",
      "access-control-allow-headers": "content-type",
      "access-control-allow-methods": "GET,POST,PUT",
    };
    const path = new URL(req.url()).pathname;
    if (req.method() === "OPTIONS") return route.fulfill({ status: 204, headers });
    if (path === "/auth/me") return route.fulfill({ headers, json: { id: "u", email: "u@example.com", name: "U" } });
    if (req.method() === "GET") return route.fulfill({ headers, json: [] });
    calls.push(`${req.method()} ${path}`);
    if (req.method() === "POST") await new Promise<void>((resolve) => { release = resolve; });
    return route.fulfill({ headers, json: { id: "c1", name: "Show", updated_at: "2026-01-01 00:00:00" } });
  });
  await boot(page, "/?fixture=test"); // has a rack page
  const saveToCloud = async () => {
    await page.getByRole("button", { name: "File", exact: true }).click();
    await page.getByRole("button", { name: /^Save to Cloud/ }).click();
  };
  await page.getByText("Racks", { exact: true }).first().click();
  await saveToCloud();
  await expect.poll(() => calls).toEqual(["POST /schematics"]);
  await page.getByText("Schematic", { exact: true }).first().click();
  await expect(page.locator(".react-flow__node").first()).toBeVisible();
  release();
  await expect(page.locator('[title^="Cloud saved"]')).toBeVisible();
  await saveToCloud();
  await expect.poll(() => calls).toEqual(["POST /schematics", "PUT /schematics/c1"]);
});
