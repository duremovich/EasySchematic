import { test, expect, type Page } from "@playwright/test";

/**
 * Re-routing a connection's end with a real mouse drag (#462): React Flow, the release
 * backstop and the disconnect-on-empty-space rule each see part of the gesture, so only the
 * real app shows that a refused re-route leaves the cable alone.
 *
 * Seeded fixture, with PP-02 jack 3's front already cabled twice, as older versions allowed.
 */
const PP02 = "device-26", COMBO = "device-16", DECK = "device-17", BMD = "device-21";

/** Run code in the page against the app's own store instance (dev server only). */
const inStore = <T>(page: Page, code: string) => page.evaluate(`(async () => {
  const url = performance.getEntriesByType("resource").map((r) => r.name)
    .filter((n) => new URL(n).pathname === "/src/store.ts").pop();
  const S = (await import(url)).useSchematicStore;
  const st = S.getState();
  ${code}
})()`) as Promise<T>;

const cable = (id: string, source: string, sourceHandle: string, target: string, targetHandle: string) =>
  JSON.stringify({ id, source, sourceHandle, target, targetHandle, data: { signalType: "analog-audio" } });

async function boot(page: Page) {
  await page.setViewportSize({ width: 2000, height: 1200 });
  await page.goto("/?fixture=test");
  await expect(page.locator(".react-flow__handle").first()).toBeAttached({ timeout: 30_000 });
  await inStore(page, `S.setState({ edges: [...st.edges,
    ${cable("old-a", PP02, "pp2-3-front", DECK, "deck-xlr-in-1")},
    ${cable("old-b", COMBO, "combo-xlr-out", PP02, "pp2-3-front")}] })`);
  await expect(page.locator('.react-flow__edge[data-id="old-b"]')).toBeAttached();
  await page.waitForTimeout(1_500); // routing settles
}

const centre = async (page: Page, selector: string) => {
  const r = (await page.locator(selector).first().boundingBox())!;
  return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
};
const port = (page: Page, node: string, handle: string) =>
  centre(page, `.react-flow__handle[data-nodeid="${node}"][data-handleid="${handle}"]`);

/** Drag one end of a connection to a point, away from the port first. */
async function dragEnd(page: Page, edgeId: string, end: "source" | "target", to: { x: number; y: number }, escape = false) {
  const grip = page.locator(`.react-flow__edge[data-id="${edgeId}"] .react-flow__edgeupdater-${end}`);
  const r = (await grip.boundingBox())!;
  const from = { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  // Start from the grip: on its way from the window's corner the pointer can pass near the
  // edge of the canvas, which pans it and moves the port being aimed at.
  await page.mouse.move(from.x, from.y);
  // Other cables can lie over the grip, so press on it directly.
  await grip.dispatchEvent("mousedown", { button: 0, clientX: from.x, clientY: from.y, bubbles: true });
  await page.mouse.move(from.x, from.y + 60, { steps: 5 });
  await page.mouse.move(to.x, to.y, { steps: 10 });
  if (escape) await page.keyboard.press("Escape");
  // The press above was dispatched, so the browser needs a real one before it will release.
  await page.mouse.down();
  await page.mouse.up();
  await page.waitForTimeout(400);
}

const cableNow = (page: Page, id: string) => inStore<string | null>(page,
  `const e = st.edges.find((e) => e.id === ${JSON.stringify(id)}); return e ? [e.source, e.sourceHandle, e.target, e.targetHandle].join(" ") : null;`);
const OLD_B = `${COMBO} combo-xlr-out ${PP02} pp2-3-front`;

test("a cable on a double-cabled jack can be put back and its other end re-routed", async ({ page }) => {
  await boot(page);
  await dragEnd(page, "old-b", "target", await port(page, PP02, "pp2-3-front"));
  expect(await cableNow(page, "old-b")).toBe(OLD_B);
  await dragEnd(page, "old-b", "source", await port(page, BMD, "device-21-2"));
  expect(await cableNow(page, "old-b")).toBe(`${BMD} device-21-2 ${PP02} pp2-3-front`);
});

test("a refused re-route leaves the cable where it was; empty space still disconnects", async ({ page }) => {
  await boot(page);
  // The laptop's LAN port carries another signal and already has a cable.
  const lan = await inStore<{ node: string; handle: string }>(page, `
    const n = st.nodes.find((n) => n.data?.label === "Designer Laptop");
    const e = st.edges.find((e) => e.source === n.id || e.target === n.id);
    return { node: n.id, handle: e.source === n.id ? e.sourceHandle : e.targetHandle };`);
  await dragEnd(page, "old-b", "target", await port(page, lan.node, lan.handle));
  expect(await cableNow(page, "old-b")).toBe(OLD_B);
  expect(await inStore(page, "return st.pendingIncompatibleConnection")).toBeNull();
  await expect(page.getByText(/Can't re-route to that port\..*already has a connection/)).toBeVisible();

  const pane = (await page.locator(".react-flow__pane").boundingBox())!;
  await dragEnd(page, "old-b", "target", { x: pane.x + pane.width / 2, y: pane.y + 40 });
  expect(await cableNow(page, "old-b")).toBeNull();
});

test("Escape during a re-route puts the cable back, whatever is under the pointer", async ({ page }) => {
  await boot(page);
  const pane = (await page.locator(".react-flow__pane").boundingBox())!;
  const undo = await inStore<number>(page, "return st.undoSize");
  for (const to of [
    await port(page, PP02, "pp2-3-front"), // its own port, which is also double-cabled
    await port(page, PP02, "pp2-3-rear"), // free, and would take it
    await port(page, DECK, "deck-xlr-in-1"), // occupied
    { x: pane.x + pane.width / 2, y: pane.y + 40 }, // empty space
  ]) {
    await dragEnd(page, "old-b", "target", to, true);
    expect(await cableNow(page, "old-b")).toBe(OLD_B);
    await expect(page.locator('.react-flow__edge[data-id="old-b"]')).toBeAttached();
  }
  expect(await inStore(page, "return [st.undoSize, st.toasts.length, st.pendingIncompatibleConnection]")).toEqual([undo, 0, null]);
  // The next drag is an ordinary one again.
  await dragEnd(page, "old-b", "target", await port(page, PP02, "pp2-3-rear"));
  expect(await cableNow(page, "old-b")).toBe(`${COMBO} combo-xlr-out ${PP02} pp2-3-rear`);
});
