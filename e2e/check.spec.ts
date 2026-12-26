import { test, expect } from "@playwright/test";

type Dir = "input" | "output" | "passthrough";
const port = (id: string, label: string, signalType: string, direction: Dir) =>
  ({ id, label, signalType, connectorType: signalType === "sdi" ? "bnc" : "hdmi", direction });
const device = (id: string, label: string, deviceType: string, x: number, y: number, ...ports: ReturnType<typeof port>[]) =>
  ({ id, type: "device", position: { x, y }, data: { label, deviceType, ports } });
const cable = (id: string, from: string, to: string, signalType: string, cableLength?: string) => {
  const [source, sourceHandle] = from.split("/"), [target, targetHandle] = to.split("/");
  return { id, source, sourceHandle, target, targetHandle, style: { stroke: `var(--color-${signalType})` }, data: { signalType, cableLength } };
};

const schematic = {
  version: 41,
  name: "Check test",
  distanceSettings: { unit: "m", slackPercent: 0, slackFixed: 0 },
  nodes: [
    device("laptop", "Laptop", "computer", 0, 0, port("out", "HDMI Out", "hdmi", "output")),
    device("projector", "Projector", "projector", 720, 0, port("in", "HDMI In", "hdmi", "input")),
    device("cam1", "Camera 1", "camera", 0, 160, port("out", "SDI Out", "sdi", "output")),
    device("cam2", "Camera 2", "camera", 0, 320, port("out", "SDI Out", "sdi", "output")),
    device("panel", "Stage Panel", "patch-panel", 360, 200, port("1", "Jack 1", "sdi", "passthrough"), port("2", "Jack 2", "sdi", "passthrough")),
    device("monitor", "Monitor", "monitor", 720, 160, port("in", "SDI In", "sdi", "input")),
    device("player", "Media Player", "media-player", 0, 480, port("out", "HDMI Out", "hdmi", "output")),
    device("converter", "HDMI to SDI", "converter", 360, 480, port("in", "HDMI In", "hdmi", "input"), port("out", "SDI Out", "sdi", "output")),
  ],
  edges: [
    cable("a", "laptop/out", "projector/in", "hdmi", "25 m"),
    cable("b", "cam1/out", "panel/1-rear", "sdi", "60 m"),
    cable("c", "panel/1-front", "monitor/in", "sdi", "60 m"),
    cable("d", "cam2/out", "panel/2-rear", "sdi", "40 m"),
    cable("e", "player/out", "converter/in", "hdmi", "2 m"),
  ],
};

test("Check lists the problems of the schematic and shows them on the canvas", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("easyschematic-skip-landing", "1"));
  await page.goto("/");
  await expect(page.locator(".react-flow__edge").first()).toBeVisible({ timeout: 30_000 });
  await page.locator('input[type=file][accept=".json"]').first()
    .setInputFiles({ name: "check.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(schematic)) });
  await expect(page.locator(".react-flow__node-device")).toHaveCount(8);

  await page.getByRole("button", { name: "View", exact: true }).first().click();
  await page.getByText("Check Schematic", { exact: true }).click();
  const items = page.getByTitle("Show on the canvas");
  await expect(items).toHaveCount(4);
  await expect(items.nth(0)).toContainText("HDMI run too long: 25 m");
  await expect(items.nth(1)).toContainText("SDI run too long: 120 m");
  await expect(items.nth(2)).toContainText("Run ends at Stage Panel");
  await expect(items.nth(3)).toContainText("HDMI to SDI is only half connected");

  await items.nth(1).click();
  await expect(page.locator(".react-flow__edge.selected")).toHaveCount(2);
  await items.nth(3).click();
  await expect(page.locator(".react-flow__edge.selected")).toHaveCount(0);
  await expect(page.locator(".react-flow__node.selected")).toHaveCount(1);
});
