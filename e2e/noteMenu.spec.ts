import { test, expect } from "@playwright/test";
import { openTestFixture } from "./fixture";

test("#495 a note's right-click menu deletes it, or every selected note", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("easyschematic-skip-landing", "1"));
  await openTestFixture(page);
  const notes = page.locator(".react-flow__node-note");
  const before = await notes.count();
  const devices = await page.locator(".react-flow__node-device").count();
  await page.evaluate(async () => {
    const url = performance.getEntriesByType("resource").map((e) => e.name)
      .filter((n) => new URL(n).pathname === "/src/store.ts").pop()!;
    const store = (await import(/* @vite-ignore */ url)).useSchematicStore;
    for (const x of [0, 320, 640]) store.getState().addNote({ x, y: -600 });
    const added = store.getState().nodes.filter((n: { type: string }) => n.type === "note").slice(-3);
    const chosen = new Set(added.slice(0, 2).map((n: { id: string }) => n.id));
    store.setState((s: { nodes: { id: string }[] }) => ({ nodes: s.nodes.map((n) => ({ ...n, selected: chosen.has(n.id) })) }));
  });
  await expect(notes).toHaveCount(before + 3);
  await page.locator(".react-flow__controls-fitview").click();
  await page.waitForTimeout(600);

  await notes.nth(before).click({ button: "right" });
  await page.getByRole("button", { name: "Delete 2 Notes" }).click();
  await expect(notes).toHaveCount(before + 1);
  await page.keyboard.press("Control+z");
  await expect(notes).toHaveCount(before + 3);

  await page.keyboard.press("Escape");
  await notes.nth(before + 2).click({ button: "right" });
  await page.getByRole("button", { name: "Delete Note", exact: true }).click();
  await expect(notes).toHaveCount(before + 2);
  await expect(page.locator(".react-flow__node-device")).toHaveCount(devices);
});
