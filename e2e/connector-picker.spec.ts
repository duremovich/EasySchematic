import { test, expect, type Page } from "@playwright/test";

/** #302 — the device editor's searchable connector list, driven with real keys and clicks. */

async function openEditorWithPort(page: Page) {
  await page.addInitScript(() => localStorage.setItem("easyschematic-skip-landing", "1"));
  await page.goto("/");
  await expect(page.locator(".react-flow__node").first()).toBeVisible({ timeout: 30_000 });
  await page.waitForTimeout(1_000);
  await page.locator(".react-flow__node").first().dblclick({ force: true });
  await expect(page.getByPlaceholder("e.g. Camera 1")).toBeVisible({ timeout: 10_000 });
  // A new input port is SDI on BNC.
  await page.getByRole("button", { name: "+ Add", exact: true }).first().click();
  const row = page.locator("div.group").filter({ has: page.locator('input[placeholder="Port label"][value=""]') });
  return row.getByTestId("port-connector-select");
}

test("#302 connector list puts the signal's connectors first and searches the rest", async ({ page }) => {
  const connector = await openEditorWithPort(page);
  await expect(connector).toHaveText("BNC");

  await connector.click();
  const list = page.getByRole("listbox", { name: "Connector type" });
  await expect(list.getByRole("group").first()).toHaveAccessibleName("Common for SDI");
  await expect(list.getByRole("option", { selected: true })).toContainText("BNC");
  await expect(list.locator('[data-connector="powercon"]')).toHaveCount(1); // unlikely, but listed

  await page.keyboard.type("euroblock");
  await page.keyboard.press("Enter");
  await expect(list).toHaveCount(0);
  await expect(connector).toHaveText("Phoenix");
  await expect(connector).toBeFocused();
});

test("#302 Escape, Tab and a click outside close the list and leave the editor open", async ({ page }) => {
  const connector = await openEditorWithPort(page);
  const search = page.getByRole("combobox", { name: "Search: Connector type" });

  await connector.focus();
  await page.keyboard.press("h"); // typing on the closed button opens a search
  await expect(search).toHaveValue("h");
  await page.keyboard.press("Escape");
  await expect(search).toHaveCount(0);
  await expect(connector).toBeFocused();

  await page.keyboard.press("ArrowDown");
  await expect(search).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(search).toHaveCount(0);
  await expect(connector).not.toBeFocused();

  // Selecting the search text by dragging out of the list isn't a click outside.
  await connector.click();
  await search.fill("bnc");
  const box = (await search.boundingBox())!;
  await page.mouse.move(box.x + 40, box.y + 10);
  await page.mouse.down();
  await page.mouse.move(3, box.y + 10, { steps: 4 });
  await page.mouse.up();
  await expect(search).toBeVisible();
  await page.mouse.click(3, 300);
  await expect(search).toHaveCount(0);
  await expect(connector).toHaveText("BNC");
  await expect(page.getByPlaceholder("e.g. Camera 1")).toBeVisible();
  await expect(page.getByText("haven't been applied")).toHaveCount(0);
});
