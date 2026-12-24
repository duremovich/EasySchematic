/**
 * #464 — pins every port id of the bundled library.
 *
 * Placed devices link to their template's ports by id. `port()` and the other helpers in
 * src/devices/_helpers.ts number ports from one running counter, so a port added in the
 * middle, or a reordered list, renumbers every later port in the library and breaks those
 * links in existing schematics. The pins live in fixtures/libraryPortIds.json, one line per
 * template: `<port ids> #<hash of which name each id has>`.
 */
import { describe, it, expect } from "vitest";
import { readFileSync, writeFileSync } from "node:fs";
import { DEVICE_TEMPLATES, CARD_TEMPLATES } from "../deviceLibrary";
import type { DeviceTemplate, Port } from "../types";

const PIN_FILE = new URL("./fixtures/libraryPortIds.json", import.meta.url);
type Pins = Record<string, string>;

const numbered = (id: string) => /^(.*?)(0|[1-9]\d*)$/.exec(id);

/** "a-1,a-2,a-3,b" → "a-1..3,b". */
function packIds(ids: string[]): string {
  const runs: { prefix: string; from?: number; to?: number }[] = [];
  for (const id of ids) {
    const m = numbered(id);
    const last = runs[runs.length - 1];
    if (m && last?.to !== undefined && last.prefix === m[1] && last.to + 1 === Number(m[2])) last.to++;
    else runs.push(m ? { prefix: m[1], from: Number(m[2]), to: Number(m[2]) } : { prefix: id });
  }
  return runs.map((r) => `${r.prefix}${r.from ?? ""}${r.to !== r.from ? `..${r.to}` : ""}`).join(",");
}

function unpackIds(packed: string): string[] {
  if (!packed) return [];
  return packed.split(",").flatMap((run) => {
    const m = /^(.*?)(0|[1-9]\d*)\.\.(\d+)$/.exec(run);
    if (!m) return [run];
    return Array.from({ length: Number(m[3]) - Number(m[2]) + 1 }, (_, i) => `${m[1]}${Number(m[2]) + i}`);
  });
}

/** FNV-1a, 32 bit. */
function hash(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(16).padStart(8, "0");
}

function byId(a: { id: string }, b: { id: string }): number {
  const x = numbered(a.id) ?? [a.id, a.id, "0"], y = numbered(b.id) ?? [b.id, b.id, "0"];
  return x[1] === y[1] ? Number(x[2]) - Number(y[2]) : x[1] < y[1] ? -1 : 1;
}

/** The order ports are listed in doesn't matter, only which port has which id. */
function pinOf(ports: Pick<Port, "id" | "label">[]): string {
  const sorted = [...ports].sort(byId);
  return `${packIds(sorted.map((p) => p.id))} #${hash(sorted.map((p) => `${p.id}=${p.label}`).join("\n"))}`;
}

const HOW_TO_ADD = `How to add devices or ports safely:
  - Write the new ports as plain objects with fixed ids that say what they are, e.g.
      { id: "acme-x1-sdi-in-1", label: "SDI In 1", signalType: "sdi", direction: "input", connectorType: "bnc" }
    Do NOT use port(), ports(), trunkPort(), camLokSet() or the patch panel / wall plate helpers for
    them, not even to overwrite the id afterwards: every call moves the counter for all later ports.
    (The SFP cards in src/devices/expansion-cards.ts are an example.)
  - Then record the additions by running this test once with UPDATE_LIBRARY_PORT_IDS=1 set.
    It only adds to the pin file; it never accepts a changed or lost id.
How to remove a port or template on purpose:
  - Its counter ids must stay used up, or everything after it shifts. Leave the call where it was and drop
    the result, e.g. \`...ports("Retired", "custom", "input", 1).slice(1)\` in place of one port() line.
    Ports with fixed ids can just be deleted.
  - When only the removed port or template is listed, edit fixtures/libraryPortIds.json by hand: put the
    "now" line in place of the pinned one, or delete the template's line.
How to fix a port's label:
  - Change the label in place, then put the line shown for the template in fixtures/libraryPortIds.json.`;

/** What differs from the pins, as readable text: `broken` must be undone, `added` is recorded. */
function compare(templates: Pick<DeviceTemplate, "id" | "label" | "ports">[], pins: Pins) {
  const lost: string[] = [], renamed: string[] = [], counted: string[] = [], added: string[] = [];
  const next: Pins = { ...pins };
  const seen = new Set<string>();
  for (const t of templates) {
    const id = t.id!;
    seen.add(id);
    const pin = pinOf(t.ports);
    if (pins[id] === pin) continue;
    const pinnedIds = pins[id] === undefined ? [] : unpackIds(pins[id].split(" #")[0]);
    const now = new Set(t.ports.map((p) => p.id));
    const fresh = t.ports.filter((p) => !pinnedIds.includes(p.id));
    const line = `  ${t.label} (${id})`;
    if (pinnedIds.some((p) => !now.has(p))) {
      lost.push(`${line}\n    pinned: ${pins[id]}\n    now:    ${pin}`);
    } else if (pinnedIds.length > 0 && pinOf(t.ports.filter((p) => pinnedIds.includes(p.id))) !== pins[id]) {
      renamed.push(`${line}\n    ${JSON.stringify(id)}: ${JSON.stringify(pin)}`);
    } else if (fresh.some((p) => /^port-\d+$/.test(p.id))) {
      counted.push(`${line}: ${packIds(fresh.map((p) => p.id))}`);
    } else {
      added.push(`${line}: ${pins[id] === undefined ? "new template" : "new ports"} ${packIds(fresh.map((p) => p.id))}`);
      next[id] = pin;
    }
  }
  for (const id of Object.keys(pins)) if (!seen.has(id)) lost.push(`  ${id}: template no longer in the library`);

  const list = (lines: string[]) => lines.join("\n");
  const broken: string[] = [];
  if (lost.length > 0) broken.push(
    `SHIFTED OR LOST PORT IDS in ${lost.length} existing template(s). Devices already placed from them would lose their\n` +
    `link to the template. Unless you removed exactly what is listed on purpose, don't touch the pins: undo what moved\n` +
    `the ids. If many templates are listed, a port was added, removed or moved with the counter helpers before the\n` +
    `first one.\n${list(lost)}`);
  if (renamed.length > 0) broken.push(
    `EXISTING PORT IDS NOW BELONG TO OTHER PORT NAMES in ${renamed.length} template(s). If ports were reordered this is a\n` +
    `shift: undo it. If a port was only renamed, put the line shown here in fixtures/libraryPortIds.json.\n${list(renamed)}`);
  if (counted.length > 0) broken.push(
    `NEW PORTS WITH COUNTER IDS in ${counted.length} template(s). Give them fixed ids.\n${list(counted)}`);
  return { broken, added: added.length > 0 ? `ADDITIONS NOT PINNED YET (${added.length}). No existing id changed.\n${list(added)}` : "", next };
}

describe("bundled library port ids (#464)", () => {
  it("no existing port id changed, and additions are pinned", () => {
    const pins = JSON.parse(readFileSync(PIN_FILE, "utf8")) as Pins;
    const { broken, added, next } = compare([...DEVICE_TEMPLATES, ...CARD_TEMPLATES], pins);
    if (broken.length === 0 && added && process.env.UPDATE_LIBRARY_PORT_IDS) {
      const sorted = Object.fromEntries(Object.entries(next).sort(([a], [b]) => (a < b ? -1 : 1)));
      writeFileSync(PIN_FILE, JSON.stringify(sorted, null, 1) + "\n");
      return;
    }
    if (broken.length > 0 || added) expect.fail([...broken, added, HOW_TO_ADD].filter(Boolean).join("\n\n"));
  });

  it("port ids are unique within each template", () => {
    const repeated = [...DEVICE_TEMPLATES, ...CARD_TEMPLATES]
      .filter((t) => new Set(t.ports.map((p) => p.id)).size !== t.ports.length)
      .map((t) => t.label);
    expect(repeated).toEqual([]);
  });
});

describe("telling an addition from a shift", () => {
  const tpl = (id: string, ports: [string, string][]) =>
    ({ id, label: id.toUpperCase(), ports: ports.map(([pid, label]) => ({ id: pid, label }) as Port) });
  const a = tpl("a", [["port-1", "In"], ["port-2", "Out"]]);
  const b = tpl("b", [["port-3", "In"], ["port-4", "Out"], ["fixed", "Net"]]);
  const pins: Pins = { a: pinOf(a.ports), b: pinOf(b.ports) };

  it("packs and unpacks id lists", () => {
    const ids = ["fixed", "port-9", "port-10", "port-11", "x-01", "x-02", "port-13"];
    expect(packIds(ids)).toBe("fixed,port-9..11,x-01..2,port-13");
    expect(unpackIds(packIds(ids))).toEqual(ids);
  });

  it("unchanged, or listed in another order: nothing to say", () => {
    expect(compare([{ ...b, ports: [...b.ports].reverse() }, a], pins)).toMatchObject({ broken: [], added: "" });
  });

  it("a new template, or a new port on an existing one, with fixed ids is an addition", () => {
    const r = compare([a, tpl("new", [["new-in", "In"]]), { ...b, ports: [...b.ports, { id: "b-usb", label: "USB" } as Port] }], pins);
    expect(r.broken).toEqual([]);
    expect(r.added).toContain("No existing id changed");
    expect(r.added).toContain("NEW (new): new template new-in");
    expect(r.added).toContain("B (b): new ports b-usb");
    expect(Object.keys(r.next)).toEqual(["a", "b", "new"]);
  });

  it("a counter port added in the middle is a shift, naming the templates it moved", () => {
    const moved = tpl("b", [["port-4", "In"], ["port-5", "Out"], ["fixed", "Net"]]);
    const r = compare([{ ...a, ports: [...a.ports, { id: "port-3", label: "USB" } as Port] }, moved], pins);
    expect(r.broken.join("\n")).toMatch(/SHIFTED OR LOST PORT IDS in 1[^]*B \(b\)[^]*NEW PORTS WITH COUNTER IDS in 1[^]*A \(a\): port-3/);
  });

  it("two counter ports swapping places is caught though the id list is the same", () => {
    const r = compare([tpl("a", [["port-1", "Out"], ["port-2", "In"]]), b], pins);
    expect(r.broken).toHaveLength(1);
    expect(r.broken[0]).toContain("NOW BELONG TO OTHER PORT NAMES");
  });

  it("a removed template is reported", () => {
    expect(compare([a], pins).broken[0]).toContain("b: template no longer in the library");
  });
});
