import { test, expect, type Page } from "@playwright/test";

// #177 repro: right-click a connection → hover "Line Style" → the flyout submenu
// must stay open while the mouse travels into it. Uses stepped mouse movement
// (not Playwright's teleport hover) so a hover-gap close would actually fire.
test("#177 line-style submenu stays open when moused into", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("easyschematic-skip-landing", "1"));
  await page.goto("/");
  await expect(page.locator(".react-flow")).toBeVisible({ timeout: 30_000 });
  await expect(page.locator(".react-flow__edge").first()).toBeVisible({ timeout: 30_000 });
  await page.waitForTimeout(1_000);

  // Fit the (large default) schematic into view so an edge is actually on-screen.
  await page.locator(".react-flow__controls-fitview").click();
  await page.waitForTimeout(600);

  // Compute an exact on-path, on-screen point (midpoint of an edge) and right-click it.
  const pt = await page.evaluate(() => {
    const paths = [...document.querySelectorAll(".react-flow__edge-interaction")] as unknown as SVGPathElement[];
    const vw = window.innerWidth, vh = window.innerHeight;
    for (const p of paths) {
      const len = p.getTotalLength();
      if (!len) continue;
      const ctm = p.getScreenCTM();
      if (!ctm) continue;
      for (const frac of [0.5, 0.25, 0.75]) {
        const local = p.getPointAtLength(len * frac);
        const sp = new DOMPoint(local.x, local.y).matrixTransform(ctm);
        if (sp.x > 30 && sp.x < vw - 30 && sp.y > 80 && sp.y < vh - 30) return { x: sp.x, y: sp.y };
      }
    }
    return null;
  });
  if (!pt) throw new Error("no on-screen edge found");
  await page.mouse.click(pt.x, pt.y, { button: "right" });

  const trigger = page.getByRole("button", { name: /Line Style:/ });
  await expect(trigger).toBeVisible({ timeout: 5_000 });

  // Hover the trigger via real cursor position.
  const tb = await trigger.boundingBox();
  if (!tb) throw new Error("no trigger bbox");
  await page.mouse.move(tb.x + tb.width / 2, tb.y + tb.height / 2);

  const dashed = page.getByRole("button", { name: "Dashed", exact: true });
  await expect(dashed).toBeVisible({ timeout: 3_000 });

  // Travel into the submenu item in small steps (the real-mouse motion that closes it).
  const db = await dashed.boundingBox();
  if (!db) throw new Error("no submenu bbox");
  await page.mouse.move(db.x + db.width / 2, db.y + db.height / 2, { steps: 15 });
  await page.waitForTimeout(200);

  // The submenu must still be open and the item clickable.
  await expect(dashed, "submenu should stay open while moused into (#177)").toBeVisible();
  await dashed.click();
  await expect(trigger).toBeHidden({ timeout: 2_000 });
});

/** Load the test fixture (every room locked), fit it, and right-click the fixture
 *  connection `edgeId` at a point along it that is on screen and really hits it. Picked
 *  by id, so neither fit-view geometry nor the fixture's layout decides what is hit. */
async function openConnectionMenu(page: Page, opts: { dark?: boolean; edgeId?: string } = {}) {
  await page.addInitScript((dark) => {
    localStorage.setItem("easyschematic-skip-landing", "1");
    localStorage.setItem("easyschematic-theme", dark ? "dark" : "light");
  }, !!opts.dark);
  const edgeId = opts.edgeId ?? "edge-2";
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/?fixture=test");
  await expect(page.locator(".react-flow__edge").first()).toBeVisible({ timeout: 30_000 });
  await page.waitForTimeout(1_000);
  await page.locator(".react-flow__controls-fitview").click();
  await page.waitForTimeout(600);
  const pt = await page.evaluate((edgeId) => {
    const p = document.querySelector(`.react-flow__edge[data-id="${edgeId}"] .react-flow__edge-interaction`) as SVGPathElement | null;
    const len = p?.getTotalLength();
    const ctm = p?.getScreenCTM();
    if (!p || !len || !ctm) return null;
    for (let i = 1; i < 20; i++) {
      const frac = (i % 2 ? 0.5 + i / 40 : 0.5 - i / 40); // outward from the middle
      const local = p.getPointAtLength(len * frac);
      const sp = new DOMPoint(local.x, local.y).matrixTransform(ctm);
      // The point must really hit this connection (not the sidebar or another layer).
      if (document.elementFromPoint(sp.x, sp.y) === p) return { x: sp.x, y: sp.y };
    }
    return null;
  }, edgeId);
  if (!pt) throw new Error(`connection ${edgeId} not found on screen`);
  await page.mouse.click(pt.x, pt.y, { button: "right" });
  await expect(page.getByRole("button", { name: /Line Style:/ })).toBeVisible({ timeout: 5_000 });
  return page.locator("[data-context-menu]").last();
}

// #446: the menu sized itself to its rows laid side by side (~1065px in a 1280 viewport).
test("#446 connection menu sizes to its longest row", async ({ page }) => {
  const menu = await openConnectionMenu(page);
  const box = await menu.boundingBox();
  if (!box) throw new Error("no menu bbox");
  expect(box.width).toBeGreaterThanOrEqual(160);
  expect(box.width).toBeLessThanOrEqual(320);
  expect(box.x + box.width).toBeLessThanOrEqual(1280 - 8);
});

// #445: the hovered flyout trigger row must be readable in dark mode.
test("#445 hovered Line Style row is light-on-dark in dark mode", async ({ page }) => {
  await openConnectionMenu(page, { dark: true });
  const trigger = page.getByRole("button", { name: /Line Style:/ });
  const tb = await trigger.boundingBox();
  if (!tb) throw new Error("no trigger bbox");
  await page.mouse.move(tb.x + tb.width / 2, tb.y + tb.height / 2);
  await expect(page.getByRole("button", { name: "Dashed", exact: true })).toBeVisible();
  const { color, bg } = await trigger.evaluate((el) => {
    const cs = getComputedStyle(el);
    return { color: cs.color, bg: cs.backgroundColor };
  });
  const lum = (c: string) => {
    const [r, g, b] = (c.match(/[\d.]+/g) ?? []).map(Number);
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  expect(lum(color), `text ${color} should be light`).toBeGreaterThan(150);
  // The hover wash is translucent over the dark menu: its own RGB is dark.
  expect(lum(bg), `hover background ${bg} should be dark`).toBeLessThan(100);
});

/** The stub tag a stubbed connection's leg from this device port ends on, read from the
 *  autosaved schematic, or null until the stub has been saved. */
function stubTagFrom(page: Page, deviceId: string, handle: string): Promise<string | null> {
  return page.evaluate(([deviceId, handle]) => {
    type Saved = {
      nodes?: { id: string; type?: string; data?: { linkedConnectionId?: string } }[];
      edges?: { source: string; sourceHandle?: string; target: string; data?: { linkedConnectionId?: string } }[];
    };
    const saved = JSON.parse(localStorage.getItem("easyschematic-autosave") ?? "{}") as Saved;
    const leg = saved.edges?.find((e) => e.source === deviceId && e.sourceHandle === handle && e.data?.linkedConnectionId);
    const tag = leg && saved.nodes?.find((n) => n.id === leg.target && n.type === "stub-label"
      && n.data?.linkedConnectionId === leg.data?.linkedConnectionId);
    return tag?.id ?? null;
  }, [deviceId, handle]);
}

// #441: a stub tag's menu carries the connection menu as a "Connection" flyout, nested
// flyouts included, for tags inside a locked room (all fixture rooms are locked).
test("#441 stub tag menu offers the connection menu as a flyout", async ({ page }) => {
  // PP-01 front 1 → Laptop. Stubbing it gives a leg PP-01 → tag; that tag is the one used.
  await openConnectionMenu(page, { edgeId: "edge-6" });
  await page.getByRole("button", { name: "Stub Connection", exact: true }).click();
  // Find the tag through the saved schematic: the leg leaving PP-01's jack ends on it, and
  // the tag carries the same linkedConnectionId as the leg.
  await expect.poll(() => stubTagFrom(page, "device-8", "pp-1-front"), { timeout: 5_000 }).not.toBeNull();
  const tagId = await stubTagFrom(page, "device-8", "pp-1-front");
  const tag = page.locator(`.react-flow__node-stub-label[data-id="${tagId}"]`);
  await expect(tag).toBeVisible({ timeout: 5_000 });
  // After fit-view the tags are a few px tall: wheel-zoom in on one so it is a real
  // click target (the canvas zooms on a plain wheel, around the pointer).
  const small = await tag.boundingBox();
  if (!small) throw new Error("no tag bbox before zoom");
  await page.mouse.move(small.x + small.width / 2, small.y + small.height / 2);
  for (let i = 0; i < 8; i++) await page.mouse.wheel(0, -300);
  await page.waitForTimeout(500);
  const tagBox = await tag.boundingBox();
  if (!tagBox) throw new Error("no tag bbox");
  await page.mouse.click(tagBox.x + tagBox.width / 2, tagBox.y + tagBox.height / 2, { button: "right" });

  await expect(page.getByRole("button", { name: /^Tag text:/ })).toBeVisible({ timeout: 5_000 });
  const connection = page.getByRole("button", { name: /^Connection/ });
  const cb = await connection.boundingBox();
  if (!cb) throw new Error("no Connection trigger bbox");
  await page.mouse.move(cb.x + cb.width / 2, cb.y + cb.height / 2);

  const lineStyle = page.getByRole("button", { name: /Line Style:/ });
  await expect(lineStyle).toBeVisible({ timeout: 3_000 });
  // The tag's own item plus the flyout's; no handle items away from the cable.
  await expect(page.getByRole("button", { name: "Show Full Connection" })).toHaveCount(2);
  await expect(page.getByRole("button", { name: "Add Handle" })).toHaveCount(0);

  // Onto the flyout's Line Style row: the nested flyout opens and the Connection
  // flyout stays open underneath it.
  const lb = await lineStyle.boundingBox();
  if (!lb) throw new Error("no Line Style bbox");
  await page.mouse.move(lb.x + lb.width / 2, lb.y + lb.height / 2, { steps: 15 });
  const dashed = page.getByRole("button", { name: "Dashed", exact: true });
  await expect(dashed).toBeVisible({ timeout: 3_000 });
  const db = await dashed.boundingBox();
  if (!db) throw new Error("no Dashed bbox");
  await page.mouse.move(db.x + db.width / 2, db.y + db.height / 2, { steps: 15 });
  await page.waitForTimeout(300);
  await expect(lineStyle, "Connection flyout should stay open under the nested one").toBeVisible();
  await dashed.click();
  await expect(connection).toBeHidden({ timeout: 2_000 });
});
