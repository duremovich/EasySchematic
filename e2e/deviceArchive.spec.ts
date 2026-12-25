import { test, expect, type Page } from "@playwright/test";

/** Importing an edited device archive offers to replace the devices already in the library. */

const KEY = "easyschematic-custom-templates";
const device = (id: string, label: string) =>
  ({ id, label, deviceType: "converter", ports: [{ id: "p1", label: "IN", signalType: "hdmi", direction: "input" }] });
const library = (page: Page) => page.evaluate((k) =>
  (JSON.parse(localStorage.getItem(k) ?? "[]") as { label: string }[]).map((t) => t.label), KEY);
const importFile = async (page: Page, templates: object[]) => {
  await page.getByRole("button", { name: "File", exact: true }).click();
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: /Import Device Archive/ }).click();
  await (await chooser).setFiles({
    name: "archive.json", mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify({ version: 1, templates })),
  });
};

test.beforeEach(async ({ page }) => {
  await page.addInitScript(([k, v]) => {
    localStorage.setItem("easyschematic-skip-landing", "1");
    if (!localStorage.getItem(k)) localStorage.setItem(k, v);
  }, [KEY, JSON.stringify([device("custom-1", "Mine"), device("custom-2", "Same")])] as const);
  await page.goto("/");
  await expect(page.locator(".react-flow")).toBeVisible({ timeout: 30_000 });
});

const edited = [device("custom-1", "Edited"), device("custom-2", "Same"), device("custom-3", "New")];

test("replaces the user's devices when they say so", async ({ page }) => {
  await importFile(page, edited);
  await expect(page.getByText("Replace a device you already have?")).toBeVisible();
  expect(await library(page)).toEqual(["Mine", "Same"]);
  await page.getByRole("button", { name: "Replace", exact: true }).click();
  await expect(page.getByText("Added 1 device, replaced 1, 1 already up to date")).toBeVisible();
  expect(await library(page)).toEqual(["Edited", "Same", "New"]);
});

test("keeps the user's devices with Enter, and still adds the new one", async ({ page }) => {
  await importFile(page, edited);
  await expect(page.getByText("Replace a device you already have?")).toBeVisible();
  await expect(page.getByRole("button", { name: "Keep mine" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByText("Added 1 device, kept your version of 1, 1 already up to date")).toBeVisible();
  expect(await library(page)).toEqual(["Mine", "Same", "New"]);
});

test("imports nothing when the question is dismissed", async ({ page }) => {
  await importFile(page, edited);
  await expect(page.getByRole("button", { name: "Keep mine" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.getByText("Replace a device you already have?")).toBeHidden();
  expect(await library(page)).toEqual(["Mine", "Same"]);
});

test("Import Devices: dismissing the question adds and submits nothing", async ({ page }) => {
  let submissions = 0;
  await page.route("**/submissions**", (route) => { submissions++; return route.abort(); });
  await page.getByText("Create New Device").click();
  await page.getByRole("button", { name: /import/i }).last().click();
  await page.getByPlaceholder("Paste device JSON here…").fill(JSON.stringify(
    [edited[0], edited[2]].map((d) => ({ ...d, manufacturer: "Acme", modelNumber: d.id, referenceUrl: "https://example.com/device" }))));
  await page.getByRole("button", { name: /Add & Submit/ }).click();
  await expect(page.getByRole("button", { name: "Keep mine" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.getByText("Replace a device you already have?")).toBeHidden();
  expect(await library(page)).toEqual(["Mine", "Same"]);
  expect(submissions).toBe(0);
});

test("doesn't ask when nothing differs", async ({ page }) => {
  await importFile(page, [device("custom-2", "Same"), device("custom-3", "New")]);
  await expect(page.getByText("Added 1 device, 1 already up to date")).toBeVisible();
  expect(await library(page)).toEqual(["Mine", "Same", "New"]);
});

/** The user's device from the library, on a new schematic, with a name of the app's giving. */
async function placeMine(page: Page) {
  await page.getByRole("button", { name: "File", exact: true }).click();
  await page.getByRole("button", { name: /^New/ }).first().click();
  await expect(page.locator(".react-flow__node-device")).toHaveCount(0);
  await page.getByText("USER TEMPLATES").click();
  await page.getByText("Mine", { exact: true }).dragTo(page.locator(".react-flow__pane"), { targetPosition: { x: 400, y: 200 } });
  await expect(page.locator(".react-flow__node-device")).toContainText("Mine");
}

for (const [answer, name] of [["Update", "Edited"], ["Leave as they are", "Mine"]] as const) {
  test(`asks about the device on the schematic after replacing: ${answer}`, async ({ page }) => {
    await placeMine(page);
    await importFile(page, edited);
    await page.getByRole("button", { name: "Replace", exact: true }).click();
    await expect(page.getByText("Update the one on this schematic too?")).toBeVisible();
    await expect(page.locator(".react-flow__node-device")).toContainText("Mine");
    await page.getByRole("button", { name: answer, exact: true }).click();
    await expect(page.getByText("Update the one on this schematic too?")).toBeHidden();
    await expect(page.locator(".react-flow__node-device")).toContainText(name);
    expect(await library(page)).toEqual(["Edited", "Same", "New"]);
    if (answer === "Update") {
      await page.keyboard.press("Control+z");
      await expect(page.locator(".react-flow__node-device")).toContainText("Mine");
    }
  });
}
