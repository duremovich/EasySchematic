import { test, expect, type Page } from "@playwright/test";

/** Opening something while a save to it is still running must wait for the save, and must
 *  never load over work the user did meanwhile. */

async function boot(page: Page) {
  await page.addInitScript(() => localStorage.setItem("easyschematic-skip-landing", "1"));
  await page.goto("/");
  await expect(page.locator(".react-flow__node").first()).toBeVisible({ timeout: 30_000 });
  await page.waitForTimeout(1_000);
}

/** A real browser file whose next write hangs until `releaseSave()`. */
async function stubFile(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as Record<string, unknown>;
    const file = async () => (await navigator.storage.getDirectory()).getFileHandle("Show.json", { create: true });
    w.showSaveFilePicker = async () => {
      const handle = await file();
      const createWritable = handle.createWritable.bind(handle);
      handle.createWritable = async () => {
        const writable = await createWritable();
        const close = writable.close.bind(writable);
        writable.close = async () => {
          await new Promise<void>((resolve) => { w.releaseSave = resolve; });
          return close();
        };
        return writable;
      };
      return handle;
    };
    w.showOpenFilePicker = async () => [await file()];
  });
}
const releaseSave = (page: Page) => page.evaluate(() => (window as unknown as { releaseSave: () => void }).releaseSave());
const pasteSomething = (page: Page) => page.evaluate(() => {
  for (const key of ["a", "c", "v"]) window.dispatchEvent(new KeyboardEvent("keydown", { key, ctrlKey: true, bubbles: true }));
});

test("File→Open waits for a save still going to that file", async ({ page }) => {
  await stubFile(page);
  await boot(page);
  const nodes = page.locator(".react-flow__node");
  const before = await nodes.count();
  await page.keyboard.press("Control+s");
  await page.waitForTimeout(300);
  await page.keyboard.press("Control+o");
  await expect(page.getByText("Finishing the save to Show.json before opening…")).toBeVisible();
  await releaseSave(page);
  await expect(page.getByText("Finishing the save to Show.json before opening…")).toBeHidden();
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();
  await expect(nodes).toHaveCount(before);
});

test("File→Open keeps changes made while it waited", async ({ page }) => {
  await stubFile(page);
  await boot(page);
  const nodes = page.locator(".react-flow__node");
  const before = await nodes.count();
  await page.keyboard.press("Control+s");
  await page.waitForTimeout(300);
  await page.keyboard.press("Control+o");
  await expect(page.getByText(/^Finishing the save/)).toBeVisible();
  await pasteSomething(page);
  await expect.poll(() => nodes.count()).toBeGreaterThan(before);
  const edited = await nodes.count();
  await releaseSave(page);
  await expect(page.getByText(/^Show\.json wasn't opened, because/)).toBeVisible();
  await expect(nodes).toHaveCount(edited);
});

test("My Schematics waits for an update still going to that schematic", async ({ page }) => {
  // One schematic on a pretend server; updates hang until released.
  const cloud = { id: "c1", updated_at: "2026-01-01 00:00:00", size_bytes: 1, shared: 0, share_token: null, is_template: 0, created_at: "" };
  let stored = "";
  let release = () => {};
  const loads: string[] = [];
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
    if (req.method() === "GET" && path === "/schematics") return route.fulfill({ headers, json: stored ? [{ ...cloud, name: "Show" }] : [] });
    if (req.method() === "GET") {
      loads.push(JSON.parse(stored).nodes.length);
      return route.fulfill({ headers, contentType: "application/json", body: stored });
    }
    if (req.method() === "PUT") await new Promise<void>((resolve) => { release = resolve; });
    stored = req.postData()!;
    return route.fulfill({ headers, json: { ...cloud, name: "Show" } });
  });
  await boot(page);
  const nodes = page.locator(".react-flow__node");

  await page.getByRole("button", { name: "File", exact: true }).click();
  await page.getByRole("button", { name: /^Save to Cloud/ }).click();
  await expect.poll(() => stored).not.toBe("");
  const older = JSON.parse(stored).nodes.length as number;
  await page.waitForTimeout(300);

  await pasteSomething(page);
  await page.waitForTimeout(500);
  const edited = await nodes.count();
  await page.keyboard.press("Control+s");
  await page.waitForTimeout(300);

  await page.getByRole("button", { name: "File", exact: true }).click();
  await page.getByRole("button", { name: /^My Schematics/ }).click();
  await page.getByText("Show", { exact: true }).hover();
  await page.waitForTimeout(500); // let the list's own background fetch go first
  loads.length = 0;
  await page.getByRole("button", { name: "Open", exact: true }).click();
  await expect(page.getByText('Finishing the save to "Show" before opening…')).toBeVisible();
  await page.waitForTimeout(300);
  expect(loads).toEqual([]);
  release();
  await expect(page.getByRole("heading", { name: "My Schematics" })).toBeHidden();
  await expect(nodes).toHaveCount(edited);
  expect(JSON.parse(stored).nodes.length).toBeGreaterThan(older);
});
