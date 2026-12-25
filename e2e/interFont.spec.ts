import { test, expect, type Page } from "@playwright/test";
import { openTestFixture } from "./fixture";

/** Widths of the device names on the canvas, which the browser sizes in the font it has. */
const nameWidths = (page: Page) => page.evaluate(() =>
  [...document.querySelectorAll<HTMLElement>(".react-flow__node-device .font-semibold")]
    .map((el) => `${el.textContent} ${parseFloat(getComputedStyle(el).width).toFixed(1)}`).sort());

// Exports draw labels in their own copy of Inter, in boxes measured on the canvas. With web
// fonts blocked, the canvas used to measure in the system font and names came out cut off.
test("labels are measured in Inter even when the browser blocks web fonts", async ({ page, browser, baseURL }) => {
  const skipLanding = () => localStorage.setItem("easyschematic-skip-landing", "1");
  await page.addInitScript(skipLanding);
  await openTestFixture(page);
  await page.evaluate(() => document.fonts.ready);

  const blockedPage = await (await browser.newContext({ baseURL })).newPage();
  let blocked = 0;
  await blockedPage.route("**/fonts/*.ttf", (route) => {
    if (route.request().resourceType() !== "font") return route.continue();
    blocked++;
    return route.abort();
  });
  await blockedPage.addInitScript(skipLanding);
  await openTestFixture(blockedPage);

  const expected = await nameWidths(page);
  expect(expected.length).toBeGreaterThan(3);
  await expect.poll(() => nameWidths(blockedPage), { timeout: 15_000 }).toEqual(expected);
  expect(blocked).toBeGreaterThan(0);
  await blockedPage.context().close();
});
