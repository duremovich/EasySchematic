import { test, expect } from "@playwright/test";
import { openTestFixture } from "./fixture";

// #460 — cable IDs were only worked out while the schematic page was open, so stubbing
// one from the Patch Bay (redo, the AI assistant) left its jacks showing "—".
test("#460 Patch Bay keeps its cable IDs when a connection is stubbed while it is open", async ({ page }) => {
  // Loading the app alone can use up the usual 30 s on a busy machine. The checks keep their 5 s.
  test.slow();
  await openTestFixture(page);

  /** Run against the app's own store. After a hot reload the module has a ?t= query, and
   *  importing the bare path would give a second, empty store. */
  const withStore = (body: string) => page.evaluate(`(async () => {
    const url = performance.getEntriesByType("resource").map((e) => new URL(e.name))
      .filter((u) => u.pathname === "/src/store.ts").pop().href;
    const s = (await import(url)).useSchematicStore.getState();
    ${body}
  })()`);

  // PP-01 jack 6: deck → panel (edge-9) and panel → console (edge-10). Jack 1 stays in full.
  await withStore(`s.addPatchPanelPage();`);
  const chips = page.locator("#ppblk-device-8 [title*='edit there']");
  await expect(chips).toHaveCount(4);
  const inFull = await chips.allInnerTexts();
  expect(inFull.join()).not.toContain("—");

  await withStore(`s.convertEdgesToStubs(["edge-9", "edge-10"]);`);
  expect(await withStore(`return s.edges.some((e) => e.id === "edge-9-tgt");`)).toBe(true);
  await expect.poll(() => chips.allInnerTexts()).toEqual(inFull);

  await page.keyboard.press("Control+z");
  await page.keyboard.press("Control+y");
  expect(await withStore(`return s.edges.some((e) => e.id === "edge-9-tgt");`)).toBe(true);
  await expect.poll(() => chips.allInnerTexts()).toEqual(inFull);
});
