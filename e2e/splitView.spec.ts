import { expect, test, type Page } from "@playwright/test";

/** Two rooms, one device per room plus a second one in Stage, no cables. */
const port = (id: string, direction: string) => ({ id, label: id.toUpperCase(), signalType: "sdi", connectorType: "bnc", direction });
const room = (id: string, label: string, x: number) => ({
  id, type: "room", position: { x, y: 0 }, style: { width: 480, height: 480 }, data: { label },
});
const device = (id: string, parentId: string, y: number, ports: object[]) => ({
  id, type: "device", parentId, position: { x: 144, y }, data: { label: id, deviceType: "custom", ports },
});
const file = {
  version: 44, name: "Split view", edges: [],
  nodes: [
    room("control", "Control", 0), room("stage", "Stage", 1600),
    device("Switcher", "control", 96, [port("out1", "output"), port("out2", "output")]),
    device("Screen", "stage", 96, [port("in1", "input")]),
    device("Recorder", "stage", 288, [port("in1", "input")]),
  ],
};

async function open(page: Page, doc: object = file) {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.addInitScript(() => localStorage.setItem("easyschematic-skip-landing", "1"));
  await page.goto("/");
  await expect(page.locator(".react-flow").first()).toBeVisible({ timeout: 30_000 });
  await page.evaluate(async (json) => {
    const path = "/src/store.ts";
    (await import(path)).useSchematicStore.getState().importFromJSON(json);
  }, doc);
  await expect(page.locator('.react-flow__node[data-id="Switcher"]').first()).toBeVisible();
  await page.getByTitle("Show pages").click();
  return errors;
}

const state = (page: Page) => page.evaluate(async () => {
  const path = "/src/store.ts";
  const s = (await import(path)).useSchematicStore.getState();
  return {
    page: s.activePage as string,
    devices: s.nodes.filter((n: { type: string }) => n.type === "device").map((n: { id: string }) => n.id) as string[],
    selected: s.nodes.filter((n: { selected?: boolean }) => n.selected).map((n: { id: string }) => n.id) as string[],
    cables: s.edges.map((e: { source: string; sourceHandle: string; target: string; targetHandle: string }) =>
      `${e.source}.${e.sourceHandle}>${e.target}.${e.targetHandle}`) as string[],
    routed: Object.keys(s.routedEdges).length,
  };
});

const pane = (page: Page, at: number) => page.locator("[data-pane-id]").nth(at);
const node = (page: Page, at: number, id: string) => pane(page, at).locator(`.react-flow__node[data-id="${id}"]`);
/** A row of the pages column. A click opens it in the pane in use. */
const row = (page: Page, name: string) => page.getByRole("tree").getByRole("button", { name, exact: true });
const tabs = (page: Page, at: number) => pane(page, at).locator("[draggable=true]");

/** Control on the left, Stage on the right. */
async function openBoth(page: Page) {
  await row(page, "Control").click();
  await row(page, "Stage").hover();
  await page.getByRole("button", { name: "Open Stage to the side" }).click();
  await expect(node(page, 0, "Switcher")).toBeVisible();
  await expect(node(page, 1, "Screen")).toBeVisible();
  await page.waitForTimeout(500);
}
async function centre(page: Page, at: number, id: string, handle: string) {
  const box = (await node(page, at, id).locator(`.react-flow__handle[data-handleid="${handle}"]`).boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}
async function drag(page: Page, from: { x: number; y: number }, to: { x: number; y: number }, beforeRelease?: () => Promise<void>) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 20, from.y, { steps: 3 });
  await page.mouse.move(to.x, to.y, { steps: 12 });
  await page.waitForTimeout(100);
  await beforeRelease?.();
  await page.mouse.up();
}

test("a room's tab shows that room, and Ctrl+A then Delete stays inside it", async ({ page }) => {
  const errors = await open(page);
  await row(page, "Stage").click();
  await expect(node(page, 0, "Screen")).toBeVisible();
  await expect(node(page, 0, "Switcher")).toBeHidden();
  await pane(page, 0).locator(".react-flow__pane").click({ position: { x: 5, y: 5 } });
  await page.keyboard.press("Control+a");
  expect((await state(page)).selected.sort()).toEqual(["Recorder", "Screen"]);
  await page.keyboard.press("Delete");
  await expect.poll(async () => (await state(page)).devices).toEqual(["Switcher"]);
  expect(errors).toEqual([]);
});

test("a cable dragged from one pane to another is one connection, tagged at both ends", async ({ page }) => {
  const errors = await open(page);
  await openBoth(page);
  const to = await centre(page, 1, "Screen", "in1");
  await drag(page, await centre(page, 0, "Switcher", "out1"), to, async () => {
    // The line follows the pointer over the other pane, to the port and in the "will connect" green.
    const line = page.locator("[data-connect-preview] path").first();
    await expect(line).toHaveAttribute("stroke", "#22c55e");
    const box = (await line.boundingBox())!;
    expect(Math.abs(box.x + box.width - to.x)).toBeLessThan(6);
  });
  await expect.poll(async () => (await state(page)).cables).toEqual(["Switcher.out1>Screen.in1"]);
  await expect(pane(page, 0).locator("[data-leaving-cable]")).toContainText("Screen");
  await expect(pane(page, 0).locator("[data-leaving-cable]")).toContainText("Stage");
  await expect(pane(page, 1).locator("[data-leaving-cable]")).toContainText("Switcher");

  // The tag leads to the other end, in the pane that shows it.
  await pane(page, 0).locator("[data-leaving-cable]").click();
  await expect(pane(page, 1)).toHaveAttribute("data-pane-focused", "true");

  // On the schematic page it is an ordinary cable.
  await pane(page, 0).locator(".react-flow__pane").click({ position: { x: 5, y: 5 } });
  await row(page, "Schematic").click();
  await expect(pane(page, 0).locator(".react-flow__edge")).toHaveCount(1);
  await expect(pane(page, 0).locator("[data-leaving-cable]")).toHaveCount(0);
  await expect.poll(async () => (await state(page)).routed).toBe(1);
  await page.keyboard.press("Control+z");
  await expect.poll(async () => (await state(page)).cables).toEqual([]);
  expect(errors).toEqual([]);
});

test("a cable released near a port in the other pane still lands on it", async ({ page }) => {
  await open(page);
  await openBoth(page);
  const to = await centre(page, 1, "Recorder", "in1");
  await drag(page, await centre(page, 0, "Switcher", "out2"), { x: to.x - 12, y: to.y + 4 });
  await expect.poll(async () => (await state(page)).cables).toEqual(["Switcher.out2>Recorder.in1"]);
});

test("a cable can be made by clicking a port in each pane", async ({ page }) => {
  await open(page);
  await openBoth(page);
  const from = await centre(page, 0, "Switcher", "out1");
  const to = await centre(page, 1, "Recorder", "in1");
  await page.mouse.click(from.x, from.y);
  await page.mouse.move(to.x, to.y, { steps: 8 });
  await page.mouse.click(to.x, to.y);
  await expect.poll(async () => (await state(page)).cables).toEqual(["Switcher.out1>Recorder.in1"]);
});

test("a cable end can be moved to a device in the other pane", async ({ page }) => {
  await open(page, { ...file, nodes: [...file.nodes, device("Monitor", "control", 320, [port("in1", "input")])],
    edges: [{ id: "e1", source: "Switcher", sourceHandle: "out1", target: "Monitor", targetHandle: "in1", data: { signalType: "sdi" } }] });
  await openBoth(page);
  await pane(page, 0).locator('.react-flow__edge[data-id="e1"] .react-flow__edge-path').first().click({ force: true });
  await drag(page, await centre(page, 0, "Monitor", "in1").then((p) => ({ x: p.x - 8, y: p.y })), await centre(page, 1, "Screen", "in1"));
  await expect.poll(async () => (await state(page)).cables).toEqual(["Switcher.out1>Screen.in1"]);
});

test("keys act on the pane in use, and closing it goes back to one canvas", async ({ page }) => {
  await open(page);
  await openBoth(page);
  await node(page, 0, "Switcher").click();
  await page.keyboard.press("Delete");
  await expect.poll(async () => (await state(page)).devices.sort()).toEqual(["Recorder", "Screen"]);
  await pane(page, 0).getByRole("button", { name: "Close this pane" }).click();
  await expect(page.locator("[data-pane-id]")).toHaveCount(1);
  expect((await state(page)).page).toBe("room:stage");
  await expect(node(page, 0, "Screen")).toBeVisible();
});

test("a device dragged out of the room in its tab stays in the room", async ({ page }) => {
  await open(page);
  await row(page, "Control").click();
  await page.waitForTimeout(500);
  const box = (await node(page, 0, "Switcher").boundingBox())!;
  await drag(page, { x: box.x + box.width / 2, y: box.y + 10 }, { x: box.x + box.width / 2 + 500, y: box.y + 10 });
  await expect(node(page, 0, "Switcher")).toBeVisible();
  const parent = await page.evaluate(async () => {
    const path = "/src/store.ts";
    return (await import(path)).useSchematicStore.getState().nodes.find((n: { id: string }) => n.id === "Switcher").parentId;
  });
  expect(parent).toBe("control");
});

test("four panes of different pages work side by side, and losing a room shows the schematic", async ({ page }) => {
  const errors = await open(page);
  await openBoth(page);
  await pane(page, 1).getByRole("button", { name: "Split view" }).click();
  await row(page, "Schematic").click();
  await pane(page, 2).getByRole("button", { name: "Split view" }).click();
  await expect(page.locator("[data-pane-id]")).toHaveCount(4);
  await expect(page.getByRole("button", { name: "Split view" })).toHaveCount(0);
  // However narrow the pane, its tab and its close button are in reach.
  for (const at of [0, 1, 2, 3]) {
    await expect(pane(page, at).getByRole("button", { name: "Close this pane" })).toBeInViewport({ ratio: 1 });
    await expect(pane(page, at).locator("[data-active-tab]")).toBeInViewport({ ratio: 0.9 });
  }
  await pane(page, 3).getByTitle(/rack/i).first().click();
  await expect(pane(page, 3).locator(".react-flow")).toHaveCount(0);
  await expect(page.locator(".react-flow")).toHaveCount(3);

  await page.evaluate(async () => {
    const path = "/src/store.ts";
    const store = (await import(path)).useSchematicStore;
    store.setState({ nodes: store.getState().nodes.filter((n: { id: string; parentId?: string }) => n.id !== "stage" && n.parentId !== "stage") });
  });
  await expect(row(page, "Stage")).toHaveCount(0);
  await expect(node(page, 1, "Switcher")).toBeVisible();
  expect(errors).toEqual([]);
});

test("a PDF exported from a room's tab has the whole schematic, a PNG just the room", async ({ page }) => {
  await open(page);
  await row(page, "Control").click();
  await page.waitForTimeout(500);
  const menu = page.getByRole("button", { name: "Export", exact: true });
  await menu.click();
  const pdf = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export as PDF" }).click();
  await pdf;
  await expect.poll(async () => (await state(page)).page).toBe("room:control");

  await menu.click();
  const png = page.waitForEvent("download");
  await page.getByRole("button", { name: /PNG/ }).first().click();
  const path = await (await png).path();
  const bytes = await (await import("node:fs/promises")).readFile(path);
  // The rooms are 1600 apart: with Stage in the picture it would be over three times as wide as high.
  expect(bytes.readUInt32BE(16) / bytes.readUInt32BE(20)).toBeLessThan(1.5);
});

test("rooms are opened from the column, by drag, from the canvas menu, and up the path", async ({ page }) => {
  const errors = await open(page, { ...file, nodes: [...file.nodes.slice(0, 2),
    { id: "booth", type: "room", parentId: "stage", position: { x: 96, y: 240 }, style: { width: 368, height: 208 }, data: { label: "Booth" } },
    ...file.nodes.slice(2, 4), device("Recorder", "booth", 48, [port("in1", "input")])] });
  const strip = page.locator("[data-active-tab]");

  // Looking around reuses one tab; a double-click keeps it.
  await row(page, "Stage").click();
  await expect(strip).toContainText("Stage");
  await row(page, "Booth").click();
  await expect(strip).toContainText("Booth");
  await expect(page.getByRole("button", { name: /^Close tab/ })).toHaveCount(2);
  await expect(node(page, 0, "Recorder")).toBeVisible();
  await expect(node(page, 0, "Screen")).toBeHidden();
  await page.getByRole("navigation", { name: "Room path" }).getByRole("button", { name: "Stage" }).click();
  await expect(node(page, 0, "Screen")).toBeVisible();
  await row(page, "Stage").dblclick();
  await row(page, "Control").click();
  await expect(page.getByRole("button", { name: /^Close tab/ })).toHaveCount(3);

  // Side by side with the device library, so the two headers line up.
  const heights = await Promise.all(["Pages", "Devices"].map(async (name) =>
    (await page.getByRole("heading", { name, exact: true }).locator("..").boundingBox())!.height));
  expect(heights[0]).toBe(heights[1]);
  // The tabs belong to the pane, one or several: they never run over the columns.
  await expect(pane(page, 0).locator("[data-active-tab]")).toBeVisible();

  // Finding, folding and dragging.
  await page.getByPlaceholder("Search pages...").fill("boo");
  await expect(row(page, "Booth")).toBeVisible();
  await expect(row(page, "Control")).toHaveCount(0);
  await page.getByPlaceholder("Search pages...").fill("");
  await page.getByRole("button", { name: "Split view" }).click();
  await expect(tabs(page, 1)).toHaveCount(1);
  await row(page, "Booth").dragTo(pane(page, 0).locator(".react-flow__pane"));
  await expect(pane(page, 0).locator("[data-active-tab]")).toContainText("Booth");
  await expect(node(page, 0, "Recorder")).toBeVisible();
  await pane(page, 0).locator("[data-active-tab]").dragTo(pane(page, 1).locator(".react-flow__pane"));
  await expect(pane(page, 1).locator("[data-active-tab]")).toContainText("Booth");
  await page.getByRole("button", { name: "Collapse Stage" }).click();
  await expect(row(page, "Booth")).toHaveCount(0);
  await expect(page.getByRole("treeitem", { name: "Stage" })).toHaveAttribute("aria-level", "2"); // under Schematic

  // Closing the last tab of a pane closes the pane.
  for (let left = await tabs(page, 1).count(); left > 0; left--) {
    await pane(page, 1).locator("[data-active-tab]").getByRole("button", { name: /^Close tab/ }).click();
  }
  await expect(page.locator("[data-pane-id]")).toHaveCount(1);

  // The room's own menu, as a user would reach it.
  await row(page, "Schematic").click();
  await page.waitForTimeout(500);
  const box = (await node(page, 0, "control").boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height - 10, { button: "right" });
  await page.getByText("Open in a Tab").click();
  await expect(strip).toContainText("Control");
  await expect(node(page, 0, "Switcher")).toBeVisible();
  expect(errors).toEqual([]);
});

test("a file with a malformed page opens with the column showing", async ({ page }) => {
  const errors = await open(page, { ...file, pages: [{ id: "bad", type: "rack-elevation" }] });
  await expect(row(page, "Control")).toBeVisible();
  await page.getByPlaceholder("Search pages...").fill("sta");
  await expect(row(page, "Control")).toHaveCount(0);
  await expect(row(page, "Stage")).toBeVisible();
  expect(errors).toEqual([]);
});
