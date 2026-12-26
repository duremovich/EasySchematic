import { test, expect, type Page } from "@playwright/test";

const port = (id: string, label: string, direction: string) => ({ id, label, signalType: "sdi", connectorType: "bnc", direction });
const device = (id: string, label: string, x: number, y: number, ports: object[]) =>
  ({ id, type: "device", position: { x, y }, data: { label, deviceType: "generic", ports } });

/** SRC feeds ROUTER with two SDI cables; the first starts from a port facing `direction`. */
const open = async (page: Page, direction: string, extra: object = {}) => {
  await page.addInitScript((file) => {
    localStorage.setItem("easyschematic-skip-landing", "1");
    if (!localStorage.getItem("easyschematic-autosave")) localStorage.setItem("easyschematic-autosave", file);
  }, JSON.stringify({
    version: 44, name: "Wires", autoRoute: true,
    nodes: [
      device("src", "SRC", 100, 400, [port("o1", "Src 1", direction), port("o2", "Src 2", "output")]),
      device("rtr", "ROUTER", 700, 100, [port("i1", "SDI In 1", "input"), port("i2", "SDI In 2", "input")]),
    ],
    edges: [1, 2].map((i) => ({ id: `e${i}`, source: "src", sourceHandle: `o${i}`, target: "rtr", targetHandle: `i${i}`, data: { signalType: i === 1 ? "sdi" : "hdmi" } })),
    ...extra,
  }));
  await page.goto("/");
  await expect(page.locator('.react-flow__node[data-id="rtr"]')).toBeVisible({ timeout: 30_000 });
};
const wires = (page: Page) => page.locator(".react-flow__edge");

const moveSrc1 = async (page: Page, section: string) => {
  await page.locator('.react-flow__node[data-id="src"]').dblclick({ position: { x: 40, y: 10 } });
  const data = await page.evaluateHandle(() => new DataTransfer());
  await page.locator('span[title="Drag to reorder"]').first().dispatchEvent("dragstart", { dataTransfer: data });
  const heading = page.locator("span").filter({ hasText: new RegExp(`^${section}$`, "i") }).last();
  await heading.dispatchEvent("dragover", { dataTransfer: data });
  await expect(page.getByText(`No ${section}`)).toHaveCount(0);
  await heading.dispatchEvent("drop", { dataTransfer: data });
  await page.getByRole("button", { name: "Apply", exact: true }).click();
};

for (const direction of ["bidirectional", "input"]) {
  test(`a file whose cable starts at a port that is now ${direction} shows the cable, and it can be deleted`, async ({ page }) => {
    await open(page, direction);
    await expect(wires(page)).toHaveCount(2);
    // Once it is routed, click on the cable itself: the middle of its box is empty canvas.
    const path = page.locator('.react-flow__edge[data-id="e1"] .react-flow__edge-path');
    await expect.poll(async () => (await path.getAttribute("d"))?.length ?? 0).toBeGreaterThan(40);
    await page.waitForTimeout(500);
    const at = await path.evaluate((el: SVGPathElement) => {
      const p = el.getPointAtLength(el.getTotalLength() * 0.3).matrixTransform(el.getScreenCTM()!);
      return { x: p.x, y: p.y };
    });
    await page.mouse.click(at.x, at.y);
    await page.keyboard.press("Delete");
    await expect(wires(page)).toHaveCount(1);
  });
}

test("making a connected output bidirectional keeps its cable on screen, through undo and a reload", async ({ page }) => {
  await open(page, "output");
  await expect(wires(page)).toHaveCount(2);
  await moveSrc1(page, "bidirectional");
  await expect(page.locator('.react-flow__handle[data-handleid="o1-out"]')).toHaveCount(1);
  await expect(wires(page)).toHaveCount(2);
  await page.keyboard.press("Control+z");
  await expect(page.locator('.react-flow__handle[data-handleid="o1"]')).toHaveCount(1);
  await expect(wires(page)).toHaveCount(2);
  await page.keyboard.press("Control+y");
  await expect(page.locator('.react-flow__handle[data-handleid="o1-out"]')).toHaveCount(1);
  await expect(wires(page)).toHaveCount(2);
  await page.waitForTimeout(1500);
  await page.reload();
  await expect(wires(page)).toHaveCount(2, { timeout: 30_000 });
});

test("a cable kept after its output becomes an input stays on screen", async ({ page }) => {
  await open(page, "output");
  await expect(wires(page)).toHaveCount(2);
  await moveSrc1(page, "inputs");
  await page.getByRole("button", { name: "Keep (flag mismatch)" }).click();
  await expect(wires(page)).toHaveCount(2);
});

test("with auto-route off, a hidden signal type gets no routes", async ({ page }) => {
  await open(page, "output", { autoRoute: false, hiddenSignalTypes: ["sdi"] });
  await expect(wires(page)).toHaveCount(1);
  await page.waitForTimeout(1000);
  const routed = await page.evaluate(async () => {
    const path = "/src/store.ts";
    const { useSchematicStore } = await import(path);
    return Object.keys(useSchematicStore.getState().routedEdges);
  });
  expect(routed).toEqual(["e2"]);
});
