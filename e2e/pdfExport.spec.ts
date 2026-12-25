import { readFile } from "node:fs/promises";
import { test, expect, type Page } from "@playwright/test";
import { openTestFixture } from "./fixture";

async function exportPdf(page: Page): Promise<string> {
  await page.getByRole("button", { name: "Export", exact: true }).first().click();
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export as PDF" }).click();
  return (await readFile(await (await download).path())).toString("latin1");
}

/** The drawing as the PDF export reads it off the canvas. */
const scene = (page: Page, undrawable = "") => page.evaluate(async (undrawable) => {
  const path = "/src/pdfVectorScene.ts";
  const { buildVectorScene } = await import(path);
  const container = document.querySelector<HTMLElement>(".react-flow")!;
  const svg: SVGSVGElement = buildVectorScene(container.querySelector(".react-flow__viewport"), container, {
    width: container.clientWidth, height: container.clientHeight, canDraw: (text: string) => !undrawable || !text.includes(undrawable),
  });
  const parts = [...svg.querySelectorAll("text, image, path, rect")].filter((el) => !el.closest("defs"));
  return parts.map((el) => ({ tag: el.tagName, text: el.textContent ?? "", fill: el.getAttribute("fill"), d: el.getAttribute("d") }));
}, undrawable);

/** Put one note and one device on an otherwise empty canvas, at 100%. */
async function drawOnly(page: Page, label: string, html: string, layer?: "back" | "front") {
  await page.evaluate(async ({ label, html, layer }) => {
    const path = "/src/store.ts";
    const { useSchematicStore } = await import(path);
    const store = useSchematicStore.getState();
    store.newSchematic();
    store.addDevice({ label, deviceType: "converter", ports: [{ id: "a", label: "HDMI In", signalType: "hdmi", direction: "input" }] }, { x: 200, y: 100 });
    const { nodes } = useSchematicStore.getState();
    useSchematicStore.setState({
      nodes: [...nodes, { id: "note-1", type: "note", position: { x: 180, y: 80 }, data: { html, layer }, style: { width: 220, height: 160 }, width: 220, height: 160 }],
    });
  }, { label, html, layer });
  await expect(page.locator(".react-flow__node-device")).toHaveCount(1);
  await expect(page.locator(".react-flow__node-note")).toBeVisible();
}

test("a PDF holds text and lines rather than a picture, and links its pages", async ({ page }) => {
  await openTestFixture(page);
  const pdf = await exportPdf(page);
  expect(pdf.startsWith("%PDF")).toBe(true);
  expect(pdf).not.toContain("/Subtype /Image");
  expect(pdf).toContain("/Subtype /Link");
  expect(pdf.length).toBeLessThan(1_000_000);
  // The canvas is as it was.
  await expect(page.locator("#pdf-export-overlay")).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.hasAttribute("data-export-capturing"))).toBe(false);
});

test("names are drawn as text, with only what the font lacks as a picture", async ({ page }) => {
  await openTestFixture(page);
  await drawOnly(page, "Mic 🎤 Left", "<b>Bold</b><ul><li>Point</li></ul>");
  const parts = await scene(page, "🎤");
  const texts = parts.filter((p) => p.tag === "text").map((p) => p.text.trim());
  expect(texts).toEqual(expect.arrayContaining(["Mic", "Left", "HDMI In", "Bold", "Point"]));
  expect(parts.filter((p) => p.tag === "image")).toHaveLength(1);
});

test("a name that doesn't fit ends in …, one that nearly fits is kept whole", async ({ page }) => {
  await openTestFixture(page);
  await drawOnly(page, "Placeholder", "note");
  const drawn = (width: number) => page.evaluate(async (width) => {
    const el = document.querySelector<HTMLElement>(".react-flow__node-device .truncate")!;
    const zoom = new DOMMatrix(getComputedStyle(document.querySelector(".react-flow__viewport")!).transform).a;
    el.textContent = "Broadcast Camera 5";
    const range = document.createRange();
    range.selectNodeContents(el);
    el.style.flex = "none";
    el.style.width = `${(range.getBoundingClientRect().width / zoom) * width}px`;
    return el.scrollWidth > el.clientWidth;
  }, width);
  const name = async () => (await scene(page)).map((p) => p.text).find((t) => t.startsWith("Broad"));
  await drawn(0.98);
  expect(await name()).toBe("Broadcast Camera 5");
  await drawn(0.7);
  expect(await name()).toMatch(/^Broadcast.*…$/);
});

for (const [layer, order] of [["back", "note first"], ["front", "device first"]] as const) {
  test(`a note sent to the ${layer} is drawn there (${order})`, async ({ page }) => {
    await openTestFixture(page);
    await drawOnly(page, "Deck", "Behind or before", layer);
    const texts = (await scene(page)).map((p) => p.text);
    const note = texts.findIndex((t) => t.startsWith("Behind")), device = texts.indexOf("Deck");
    expect(note).toBeGreaterThanOrEqual(0);
    expect(device).toBeGreaterThanOrEqual(0);
    expect(note < device).toBe(layer === "back");
  });
}

test("a cable through a hidden adapter keeps its line, from one signal color to the other", async ({ page }) => {
  await openTestFixture(page);
  await page.evaluate(async () => {
    const path = "/src/store.ts";
    const { useSchematicStore } = await import(path);
    const store = useSchematicStore.getState();
    store.newSchematic();
    const port = (id: string, signalType: string, direction: string) => ({ id, label: id, signalType, direction });
    store.addDevice({ label: "Laptop", deviceType: "converter", ports: [port("out", "hdmi", "output")] }, { x: 100, y: 100 });
    store.addDevice({ label: "Adapter", deviceType: "adapter", ports: [port("in", "hdmi", "input"), port("out", "sdi", "output")] }, { x: 380, y: 100 });
    store.addDevice({ label: "Monitor", deviceType: "converter", ports: [port("in", "sdi", "input")] }, { x: 700, y: 100 });
    const [a, b, c] = useSchematicStore.getState().nodes;
    const handle = (n: { data: { ports: { id: string; label: string }[] } }, label: string) => n.data.ports.find((p) => p.label === label)!.id;
    const edge = (id: string, from: typeof a, to: typeof a, signalType: string) => ({
      id, source: from.id, sourceHandle: handle(from, "out"), target: to.id, targetHandle: handle(to, "in"),
      data: { signalType }, style: { stroke: `var(--color-${signalType})`, strokeWidth: 2 },
    });
    useSchematicStore.setState({ hideAdapters: true, edges: [edge("e1", a, b, "hdmi"), edge("e2", b, c, "sdi")] });
  });
  await expect(page.locator('.react-flow__edge-path[style*="url("]')).toHaveCount(1);
  const strokes = await page.evaluate(async () => {
    const path = "/src/pdfVectorScene.ts";
    const { buildVectorScene } = await import(path);
    const container = document.querySelector<HTMLElement>(".react-flow")!;
    const svg: SVGSVGElement = buildVectorScene(container.querySelector(".react-flow__viewport"), container, {
      width: container.clientWidth, height: container.clientHeight, canDraw: () => true,
    });
    return [...svg.querySelectorAll('path[stroke-linecap="butt"][stroke-linejoin="round"]')].map((el) => el.getAttribute("stroke")!);
  });
  expect(strokes.length).toBeGreaterThan(10);
  expect(strokes.some((s) => s.includes("url("))).toBe(false);
  expect(new Set(strokes).size).toBeGreaterThan(10);
});
