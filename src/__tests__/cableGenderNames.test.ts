import { describe, expect, it } from "vitest";
import { getCableType, renameCableCosts } from "../cableTypes";
import { CONNECTOR_TO_CABLE } from "../builtinTypeTables";
import { isAlwaysMaleToMale } from "../connectorTypes";
import { CURRENT_SCHEMA_VERSION, migrateSchematic } from "../migrations";
import type { ConnectorType, Gender, Port, PortDirection } from "../types";

const port = (connectorType: ConnectorType, direction: PortDirection, gender?: Gender): Port =>
  ({ id: "p", label: "P", signalType: "custom", connectorType, direction, gender });
const cable = (c: ConnectorType, a?: Gender, b?: Gender) =>
  getCableType(port(c, "output", a), port(c, "input", b), "custom");

describe("cable gender in cable names (#238)", () => {
  it("says nothing on cables that are always male to male", () => {
    expect(["rj45", "hdmi", "bnc", "usb-a", "speakon", "displayport"].map((c) => cable(c)))
      .toEqual(["Cat6", "HDMI", "BNC", "USB", "speakON", "DisplayPort"]);
  });

  it("still names the ends where cables come in more than one gender, or need the odd one", () => {
    expect(cable("xlr-3")).toBe("XLR");
    expect(cable("xlr-3", "female", "female")).toBe("XLR M-M");
    expect(cable("db9")).toBe("DB9 M-M");
    expect(cable("socapex")).toBe("Socapex M-M");
    expect(cable("iec", "male", "male")).toBe("IEC F-F");
    expect(cable("bnc", "male", "male")).toBe("BNC F-F");
  });

  it("never treats one cable name both ways, so a saved price has one place to go", () => {
    const byName = new Map<string, Set<boolean>>();
    for (const [id, name] of Object.entries(CONNECTOR_TO_CABLE)) {
      if (name) byName.set(name, (byName.get(name) ?? new Set()).add(isAlwaysMaleToMale(id)));
    }
    expect([...byName].filter(([, v]) => v.size > 1)).toEqual([]);
  });

  it("carries saved prices to the new names when a file is opened, once", () => {
    const cableCosts = {
      "Cat6 M-M|ethernet|50ft": 12, "HDMI M-M|hdmi|": 9, "HDMI|hdmi|": 7,
      "XLR M-M|analog-audio|": 4, "Widget M-M|custom|": 3, "BNC F-F|sdi|": 5,
    };
    const file = {
      version: CURRENT_SCHEMA_VERSION, name: "t", nodes: [], edges: [], cableCosts,
      customTypes: { connectors: [{ id: "widget", cable: "Widget", gender: "female" }] },
    };
    const { cableCosts: once } = migrateSchematic(file) as { cableCosts: Record<string, number> };
    expect(once).toEqual({
      "Cat6|ethernet|50ft": 12, "HDMI|hdmi|": 7,
      "XLR M-M|analog-audio|": 4, "Widget|custom|": 3, "BNC F-F|sdi|": 5,
    });
    expect(renameCableCosts(once)).toBe(once);
  });
});
