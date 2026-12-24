/** #471 — the connector name inside a Patch Bay jack always fits the circle. */
import { afterEach, describe, it, expect } from "vitest";
import { JACK_TEXT_WIDTH_PX, jackConnectorText, jackTextWidthPx } from "../connectorShortLabel";
import { patchBayPortText } from "../patchCircuits";
import { connectorLabel, registerTypes } from "../typeRegistry";
import { CONNECTOR_LABELS, type ConnectorType, type Port } from "../types";
import communityTypes from "../communityTypes.fallback.json";

const width = (id: ConnectorType) => {
  const { text, fontPx } = jackConnectorText(id);
  return jackTextWidthPx(text, fontPx);
};
const custom = (label: string) => {
  registerTypes("user", { connectors: [{ id: "x-custom", label, group: "Other", cable: label, gender: "none", matesWith: [], adaptsTo: [] }] });
  return jackConnectorText("x-custom" as ConnectorType);
};

afterEach(() => registerTypes("user", {}));

describe("jackConnectorText", () => {
  it("fits every built-in connector without cutting it, and keeps them distinct", () => {
    const ids = Object.keys(CONNECTOR_LABELS) as ConnectorType[];
    for (const id of ids) {
      expect.soft(width(id), id).toBeLessThanOrEqual(JACK_TEXT_WIDTH_PX);
      expect.soft(jackConnectorText(id).text, id).not.toContain("…");
    }
    const texts = ids.map((id) => jackConnectorText(id).text);
    expect(texts.filter((t, i) => texts.indexOf(t) !== i)).toEqual([]);
  });

  it("fits every community connector", () => {
    const connectors = communityTypes.filter((t) => t.kind === "connector");
    expect(connectors.length).toBeGreaterThan(0);
    for (const c of connectors) {
      const { text, fontPx } = custom(c.label);
      expect.soft(jackTextWidthPx(text, fontPx), c.label).toBeLessThanOrEqual(JACK_TEXT_WIDTH_PX);
    }
  });

  it("cuts a long user-defined name, wide letters and Japanese included", () => {
    for (const label of ["Neutrik opticalCON DUO Advanced", "WWWWWWWWWWWW", "多芯コネクタ十六芯"]) {
      const { text, fontPx } = custom(label);
      expect(text.endsWith("…")).toBe(true);
      expect(label.startsWith(text.slice(0, -1))).toBe(true);
      expect(jackTextWidthPx(text, fontPx)).toBeLessThanOrEqual(JACK_TEXT_WIDTH_PX);
    }
    expect(custom("DCN").text).toBe("DCN");
  });

  it("keeps the full name in the jack's tooltip", () => {
    const port = { id: "p", label: "1", signalType: "analog-audio", direction: "passthrough", connectorType: "trs-quarter" } as Port;
    const text = patchBayPortText(port, 0);
    expect(text.connector).toBe('1/4" TRS');
    expect(text.tooltip).toContain(connectorLabel("trs-quarter"));
  });
});
