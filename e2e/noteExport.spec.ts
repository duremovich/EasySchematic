import { readFile } from "node:fs/promises";
import { test, expect } from "@playwright/test";

test("exports leave out the scrollbars of a note with more text than fits", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("easyschematic-skip-landing", "1"));
  await page.goto("/");
  const note = page.locator(".react-flow__node-note .note-text").first();
  await expect(note).toBeVisible({ timeout: 30_000 });
  expect(await note.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true);
  await expect(page.locator(".react-flow__edge").first()).toBeVisible({ timeout: 30_000 });

  await page.getByRole("button", { name: "File", exact: true }).click();
  const svgItem = page.getByRole("button", { name: /SVG/ }).first();
  if (!(await svgItem.isVisible())) await page.getByRole("button", { name: /^Export/ }).first().hover();
  const download = page.waitForEvent("download");
  await svgItem.click();
  const svg = await readFile(await (await download).path(), "utf8");
  const style = /<div[^>]*class="note-text[^"]*"[^>]*style="([^"]*)"/.exec(svg)?.[1];
  expect(style).toBeTruthy();
  const overflow = [...style!.matchAll(/(?:^|;)\s*overflow(?:-[xy])?:\s*([^;]+)/g)].map((m) => m[1].trim());
  expect(overflow.length).toBeGreaterThan(0);
  expect(new Set(overflow)).toEqual(new Set(["hidden"]));

  // On screen it still scrolls.
  await expect(note).toHaveCSS("overflow-y", "auto");
});
