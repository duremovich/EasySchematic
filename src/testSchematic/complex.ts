/**
 * Generated complex fixture (`?fixture=complex`), asked for on the 2026-12-24 test pass.
 *
 * The curated fixture is small and the stress one is only size. This has what a real show
 * file has and those lack, all at once: six rooms on one network with an address on every
 * port, camera feeds bundled by room, cables shaped by hand, and text stubs on each side.
 * Every handle's place is stated here, so a test can check none of them moves.
 */
import { CURRENT_SCHEMA_VERSION } from "../migrations";
import type { BundleMeta, ConnectionEdge, Port, SchematicFile, SchematicNode, SignalType } from "../types";
import { signalCssColor } from "../typeRegistry";

export const COMPLEX_FIXTURE_NAME = "EasySchematic Complex Fixture";

const ROOMS = ["Rack Room", "FOH", "Stage Left", "Stage Right", "Broadcast", "Lobby"];
const ROOM_W = 1200;
const ROOM_H = 1200;
const ROOM_STEP_X = 1920;
const ROOM_STEP_Y = 1760;
const PER_ROOM = 5;

const lan = (id: string, label: string, ip: string): Port => ({
  id, label, signalType: "ethernet", direction: "bidirectional", connectorType: "rj45",
  networkConfig: ip === "DHCP" ? { dhcp: true } : { ip },
});
const sdi = (id: string, label: string, direction: "input" | "output"): Port =>
  ({ id, label, signalType: "sdi", direction, connectorType: "bnc" });

export function buildComplexSchematic(): SchematicFile {
  const nodes: SchematicNode[] = [];
  const devices: SchematicNode[] = [];
  const edges: ConnectionEdge[] = [];
  const bundles: Record<string, BundleMeta> = {};

  const device = (id: string, label: string, deviceType: string, room: number, x: number, y: number, ports: Port[]) =>
    devices.push({ id, type: "device", parentId: `room-${room}`, position: { x, y }, data: { label, deviceType, ports } } as SchematicNode);
  const cable = (id: string, signalType: SignalType, from: [string, string], to: [string, string], extra = {}) =>
    edges.push({
      id, source: from[0], sourceHandle: from[1], target: to[0], targetHandle: to[1],
      style: { stroke: signalCssColor(signalType), strokeWidth: 2 },
      data: { signalType, ...extra },
    } as ConnectionEdge);
  const note = (room: number, on: string, portId: string, signalType: SignalType, side: "l" | "r", text: string, x: number, y: number) =>
    devices.push({
      id: `text-${on}`, type: "text-stub", parentId: `room-${room}`, position: { x, y },
      data: { text, signalType, anchorNodeId: on, anchorPortId: portId, side, placed: true },
    } as SchematicNode);

  const feeds = PER_ROOM * (ROOMS.length - 1);
  ROOMS.forEach((label, r) => {
    const origin = { x: (r % 3) * ROOM_STEP_X, y: Math.floor(r / 3) * ROOM_STEP_Y };
    nodes.push({ id: `room-${r}`, type: "room", position: origin, data: { label }, style: { width: ROOM_W, height: ROOM_H } } as SchematicNode);

    if (r === 0) {
      device("core", "Core Switch", "network-switch", 0, 128, 96,
        ROOMS.slice(1).map((name, i) => lan(`core-${i + 1}`, name, `10.0.${i + 1}.1`)));
      device("router", "SDI Router 32x32", "router", 0, 736, 96, [
        ...Array.from({ length: feeds }, (_, i) => sdi(`router-in-${i}`, `In ${i + 1}`, "input")),
        ...Array.from({ length: feeds }, (_, i) => sdi(`router-out-${i}`, `Out ${i + 1}`, "output")),
      ]);
      note(0, "core", "core-3", "ethernet", "l", "Spare fibre to truck", 400, 480);
      return;
    }

    device(`sw-${r}`, `${label} Switch`, "network-switch", r, 528, 96, [
      lan(`sw-${r}-up`, "Uplink", `10.0.${r}.2`),
      ...Array.from({ length: PER_ROOM * 2 }, (_, i) => lan(`sw-${r}-${i}`, `Port ${i + 1}`, "")),
    ]);
    cable(`up-${r}`, "ethernet", ["core", `core-${r}-out`], [`sw-${r}`, `sw-${r}-up-in`]);

    for (let i = 0; i < PER_ROOM; i++) {
      const y = 96 + i * 208;
      const feed = (r - 1) * PER_ROOM + i;
      device(`cam-${r}-${i}`, `${label} Camera ${i + 1}`, "camera", r, 128, y,
        [sdi(`cam-${r}-${i}-sdi`, "SDI Out", "output"), lan(`cam-${r}-${i}-lan`, "LAN", `10.0.${r}.${11 + i}`)]);
      device(`mon-${r}-${i}`, `${label} Monitor ${i + 1}`, "monitor", r, 928, y,
        [sdi(`mon-${r}-${i}-sdi`, "SDI In", "input"), lan(`mon-${r}-${i}-lan`, "LAN", i === 4 ? "DHCP" : i === 3 ? `fd00:db8:${r}::${31 + i}` : `10.0.${r}.${31 + i}`)]);
      cable(`cam-lan-${r}-${i}`, "ethernet", [`cam-${r}-${i}`, `cam-${r}-${i}-lan-out`], [`sw-${r}`, `sw-${r}-${i}-in`]);
      cable(`mon-lan-${r}-${i}`, "ethernet", [`sw-${r}`, `sw-${r}-${PER_ROOM + i}-out`], [`mon-${r}-${i}`, `mon-${r}-${i}-lan-in`]);

      cable(`cam-sdi-${r}-${i}`, "sdi", [`cam-${r}-${i}`, `cam-${r}-${i}-sdi`], ["router", `router-in-${feed}`], { bundleId: `cams-${r}` });
      // Each monitor feed has its own lane beside the rack room and another between the rows.
      cable(`mon-sdi-${r}-${i}`, "sdi", ["router", `router-out-${feed}`], [`mon-${r}-${i}`, `mon-${r}-${i}-sdi`], {
        manualWaypoints: [
          { x: ROOM_W + 48 + feed * 16, y: ROOM_H + 64 + feed * 16 },
          { x: origin.x + 816 + i * 16, y: ROOM_H + 64 + feed * 16 },
        ],
      });
    }
    bundles[`cams-${r}`] = { id: `cams-${r}`, label: `${label} cameras` };
    note(r, `cam-${r}-0`, `cam-${r}-0-sdi`, "sdi", "l", "Tally from router", 48, 16);
    note(r, `mon-${r}-4`, `mon-${r}-4-sdi`, "sdi", "r", "Client preview", 1088, 1136);
  });

  return { version: CURRENT_SCHEMA_VERSION, name: COMPLEX_FIXTURE_NAME, nodes: [...nodes, ...devices], edges, bundles };
}
