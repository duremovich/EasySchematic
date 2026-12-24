import { afterEach, describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ConnectorPicker from "../components/ConnectorPicker";
import { ALSO_COMMON_CONNECTORS, connectorSections, isConnectorQuery, likelyConnectors, searchConnectors } from "../connectorPicker";
import * as deviceLibrary from "../deviceLibrary";
import { allConnectors, defaultConnector, registerTypes } from "../typeRegistry";
import { SIGNAL_LABELS, type DeviceTemplate } from "../types";

const flat = (...args: Parameters<typeof connectorSections>) => connectorSections(...args).flatMap((s) => s.ids);

afterEach(() => {
  registerTypes("community", {});
  registerTypes("user", {});
});

describe("connector picker order (#302)", () => {
  it("lists the signal's likely connectors first, its default at the top", () => {
    const [first] = connectorSections("sdi", "bnc");
    expect(first.heading).toBe("Common for SDI");
    expect(first.ids[0]).toBe("bnc");
    expect(first.ids).not.toContain("powercon");
  });

  it("lists every connector exactly once, whatever the signal", () => {
    const every = [...allConnectors()].sort();
    for (const signal of [undefined, "no-such-signal", ...Object.keys(SIGNAL_LABELS)]) {
      expect(flat(signal, undefined).sort(), String(signal)).toEqual(every);
      expect(flat(signal, "krone-idc").sort(), String(signal)).toEqual(every);
    }
  });

  it("starts with the current connector when it isn't a likely one", () => {
    expect(connectorSections("sdi", "powercon")[0]).toEqual({ heading: "Current", ids: ["powercon"] });
    expect(connectorSections(undefined, "bnc")[0]).toEqual({ heading: "Current", ids: ["bnc"] });
  });

  it("shows a current connector nobody defined, and finds it by search", () => {
    expect(connectorSections("sdi", "from-the-future")[0].ids).toEqual(["from-the-future"]);
    expect(searchConnectors("future", "sdi", "from-the-future")).toEqual(["from-the-future"]);
  });

  it("has no common section without a signal, or for a signal that defaults to Other", () => {
    for (const signal of [undefined, "custom", "no-such-signal"]) {
      expect(connectorSections(signal, undefined)[0].heading).toBe("Video");
    }
  });

  it("covers community and user types, and a retired one only while it is in use", () => {
    const weco = { id: "x-weco", label: "WECO 3-pin", group: "Terminal", gender: "none" as const, cable: "WECO", matesWith: [], adaptsTo: [] };
    const old = { ...weco, id: "x-old", label: "Old Plug", retired: true };
    registerTypes("user", {
      connectors: [weco, old],
      signals: [{ id: "x-comms", label: "Comms", color: "#2563eb", group: "Audio", defaultConnector: "x-weco", cable: "Comms", cablePrefix: "CM" }],
    });
    expect(connectorSections("x-comms", undefined)[0]).toEqual({ heading: "Common for Comms", ids: ["x-weco"] });
    expect(connectorSections("sdi", undefined).find((s) => s.heading === "Terminal")!.ids).toContain("x-weco");
    expect(searchConnectors("weco", "sdi", undefined)).toEqual(["x-weco"]);
    expect(flat("sdi", undefined)).not.toContain("x-old");
    expect(connectorSections("sdi", "x-old")[0].ids).toEqual(["x-old"]);
  });

  it("keeps the default out of the hand-kept extras and repeats nothing", () => {
    for (const [signal, extras] of Object.entries(ALSO_COMMON_CONNECTORS)) {
      expect(extras, signal).not.toContain(defaultConnector(signal));
      expect(new Set(extras).size, signal).toBe(extras.length);
    }
  });

  it.each([
    ["sdi", ["bnc", "hd-bnc", "sfp"]],
    ["hdmi", ["hdmi", "mini-hdmi", "micro-hdmi"]],
    ["ethernet", ["rj45", "ethercon", "sfp"]],
    ["dante", ["rj45", "ethercon", "sfp"]],
    ["analog-audio", ["xlr-3", "trs-quarter", "ts-quarter", "trs-eighth", "rca", "phoenix", "combo-xlr-trs"]],
    ["aes", ["xlr-3", "bnc", "db25"]],
    ["dmx", ["xlr-5", "xlr-3"]],
    ["power", ["iec", "powercon", "powercon-true1", "edison", "schuko", "uk-power", "barrel"]],
    ["fiber", ["lc", "sc", "st", "opticalcon", "mpo", "sfp"]],
    ["rf", ["bnc", "sma", "reverse-tnc", "f-connector"]],
    ["speaker-level", ["speakon", "phoenix", "binding-post", "banana"]],
  ])("always calls these common for %s", (signal, must) => {
    expect(likelyConnectors(signal)).toEqual(expect.arrayContaining(must));
  });

  // The table is hand-kept; this is what tells you to extend it.
  it("covers what bundled library devices use", () => {
    const templates = (Object.values(deviceLibrary).filter(Array.isArray).flat() as DeviceTemplate[]).filter((t) => t?.ports);
    expect(templates.length).toBeGreaterThan(100);
    const used = new Map<string, Map<string, number>>();
    for (const t of templates) {
      for (const p of t.ports) {
        if (p.direction === "passthrough" || !p.connectorType || ["none", "other"].includes(p.connectorType)) continue;
        const bySignal = used.get(p.signalType) ?? new Map<string, number>();
        used.set(p.signalType, bySignal.set(p.connectorType, (bySignal.get(p.connectorType) ?? 0) + 1));
      }
    }
    const missing: string[] = [];
    for (const [signal, counts] of used) {
      if (signal === "custom") continue;
      const total = [...counts.values()].reduce((a, b) => a + b, 0);
      const likely = likelyConnectors(signal);
      for (const [connector, n] of counts) {
        if (n >= 3 && n / total >= 0.03 && !likely.includes(connector)) missing.push(`${signal}: ${connector} (${n} of ${total})`);
      }
    }
    expect(missing).toEqual([]);
  });
});

describe("connector picker search (#302)", () => {
  const first = (q: string, signal?: string) => searchConnectors(q, signal, undefined)[0];

  it.each([
    ["etherCON", "ethercon"],
    ["ether-con", "ethercon"],
    ["BNC", "bnc"],
    ["hdbnc", "hd-bnc"],
    ["phoenix", "phoenix"],
    ["euroblock", "phoenix"],
    ["Euro Block", "phoenix"],
    ["xlr3", "xlr-3"],
    ["XLR 5", "xlr-5"],
    ["1/4 trs", "trs-quarter"],
    ["3.5mm", "trs-eighth"],
    ["true1", "powercon-true1"],
    ["C13", "iec"],
    ["st", "st"],
    ["sc", "sc"],
    ["commando 63", "cee17-63a-1p-230v"],
    ["mtp", "mpo"],
    ["3 pin xlr", "xlr-3"],
    ["xlr 3 pin", "xlr-3"],
    ["3-pin", "xlr-3"],
    ["5-pin xlr", "xlr-5"],
    ["XLR 5pin", "xlr-5"],
    ["4 pin", "xlr-4"],
    ["pin 4 xlr", "xlr-4"],
    ["din 5 pin", "din-5"],
  ])("%s finds %s first", (query, id) => {
    expect(first(query)).toBe(id);
  });

  it("keeps pin searches and short searches to the point", () => {
    expect(searchConnectors("3 pin xlr", undefined, undefined)).toEqual(["xlr-3"]);
    expect(searchConnectors("5 pin", undefined, undefined).sort()).toEqual(["din-5", "lemo-5pin", "xlr-5"]);
    expect(first("3p")).toMatch(/^cee17-.*-3p-/);
    expect(first("st")).toBe("st");
  });

  it("finds every TRS size for TRS", () => {
    expect(searchConnectors("TRS", undefined, undefined)).toEqual(
      expect.arrayContaining(["trs-quarter", "trs-eighth", "trs-2.5mm", "combo-xlr-trs"]),
    );
  });

  it("puts the signal's likely connectors ahead of equally good matches", () => {
    expect(first("xlr", "dmx")).toBe("xlr-5");
    expect(first("xlr", "aes")).toBe("xlr-3");
  });

  it("still finds connectors that are unlikely for the signal", () => {
    expect(searchConnectors("powercon", "sdi", undefined)).toEqual(["powercon", "powercon-true1"]);
  });

  it("treats blank or punctuation-only text as no search", () => {
    for (const q of ["", "  ", "-", "\""]) expect(isConnectorQuery(q)).toBe(false);
    expect(searchConnectors("zzzz", "sdi", undefined)).toEqual([]);
  });
});

describe("ConnectorPicker", () => {
  it("is a single labelled button until it is opened", () => {
    const html = renderToStaticMarkup(createElement(ConnectorPicker, {
      value: "made-up", signal: "sdi", title: "Connector type", className: "c", onChange: () => {},
    }));
    expect(html).toMatch(/^<button [^>]*aria-label="Connector type: made-up" aria-haspopup="listbox" aria-expanded="false">/);
    expect(html).toContain(">made-up</span>");
    expect(html).not.toContain("option");
  });
});
