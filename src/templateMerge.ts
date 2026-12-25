import type { DeviceTemplate } from "./types";
import { generateTemplateId } from "./import/types";

/** What identifies a template in the user's library (order, groups, deletion). */
export function templateKey(t: DeviceTemplate): string {
  return t.id ?? t.deviceType;
}

export interface TemplateImportCounts {
  /** Not in the library yet. */
  added: number;
  /** In the library with different contents. */
  changed: number;
  /** In the library already, exactly the same. */
  unchanged: number;
}

/** Port and slot ids the importer makes up when a file has none: new ones on every read. */
const GENERATED_ID = /^(p\d{13,}-[a-z0-9]{1,3}|slot-\d+-[a-z0-9]{1,4})$/;

/** Contents only: key order, undefined fields and made-up ids don't make a difference. */
function canonical(value: unknown): string {
  return JSON.stringify(value, (key, v: unknown) => {
    if (key === "id" && typeof v === "string" && GENERATED_ID.test(v)) return undefined;
    return v && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1)))
      : v;
  });
}
const withoutId = (t: DeviceTemplate) => canonical({ ...t, id: undefined, version: undefined });
/** The version only counts edits: replacing raises it, so the same file has a lower one after. */
const sameContents = (a: DeviceTemplate, b: DeviceTemplate) =>
  canonical({ ...a, version: undefined }) === canonical({ ...b, version: undefined });

/** Give ports and slots whose ids were made up on reading the ids they have in the library, where
 *  the name says which is which. Placed devices are linked to those: with new ids an update
 *  would take every port for a removed one and add it again. */
function keepIds(previous: DeviceTemplate, incoming: DeviceTemplate): DeviceTemplate {
  const idsFor = <T extends { id: string }>(old: T[], now: T[], keyOf: (x: T) => string) => {
    const only = (list: T[], key: string) => {
      const hits = list.filter((x) => keyOf(x) === key);
      return hits.length === 1 ? hits[0] : undefined;
    };
    const taken = new Set(now.map((x) => x.id));
    const ids = new Map<string, string>();
    for (const x of now) {
      const match = GENERATED_ID.test(x.id) && only(now, keyOf(x)) ? only(old, keyOf(x)) : undefined;
      if (match && !taken.has(match.id)) ids.set(x.id, match.id);
    }
    return (id: string) => ids.get(id) ?? id;
  };
  const portId = idsFor(previous.ports, incoming.ports, (p) => `${p.direction}|${p.label.trim()}`);
  const slotId = idsFor(previous.slots ?? [], incoming.slots ?? [], (s) => `${s.slotFamily}|${s.label.trim()}`);
  return {
    ...incoming,
    ports: incoming.ports.map((p) => ({
      ...p, id: portId(p.id), ...(p.normalledTo ? { normalledTo: portId(p.normalledTo) } : {}),
    })),
    ...(incoming.slots ? { slots: incoming.slots.map((s) => ({ ...s, id: slotId(s.id) })) } : {}),
  };
}

/** A library template before and after an import replaced it. */
export interface ReplacedTemplate { previous: DeviceTemplate; template: DeviceTemplate }

/** Merge imported templates into a library. New ones go at the end; one that is already there
 *  keeps its place, and its contents too unless `replaceExisting`. If the import has the
 *  same id twice, the later one counts. A template without an id can't be matched to one it
 *  should replace, so it is new unless the library has exactly the same device. */
export function mergeTemplates(
  existing: DeviceTemplate[],
  incoming: DeviceTemplate[],
  replaceExisting: boolean,
): { merged: DeviceTemplate[]; added: DeviceTemplate[]; replaced: ReplacedTemplate[]; counts: TemplateImportCounts } {
  const byId = new Map<string, DeviceTemplate>();
  const contents = new Set(existing.map(withoutId));
  let unchanged = 0;
  for (const t of incoming) {
    // Old archives have the id in deviceType, as the library's own migration knows.
    const id = t.id || (t.deviceType.startsWith("custom-") ? t.deviceType : undefined);
    if (id) byId.set(id, t.id ? t : { ...t, id });
    else if (contents.has(withoutId(t))) unchanged++;
    else {
      const newId = generateTemplateId();
      byId.set(newId, { ...t, id: newId });
    }
  }
  const current = new Map(existing.filter((t) => t.id).map((t) => [t.id, t]));
  const added: DeviceTemplate[] = [];
  const changed = new Map<string, DeviceTemplate>();
  for (const [id, t] of byId) {
    const mine = current.get(id);
    if (!mine) added.push(t);
    else if (!sameContents(mine, t)) changed.set(id, t);
    else unchanged++;
  }
  const replaced: ReplacedTemplate[] = [];
  const kept = !replaceExisting ? existing : existing.map((previous) => {
    const incomingVersion = previous.id ? changed.get(previous.id) : undefined;
    if (!incomingVersion) return previous;
    // Raised so that placed devices left as they are read as behind their template.
    const template = { ...keepIds(previous, incomingVersion), version: Math.max((previous.version ?? 0) + 1, incomingVersion.version ?? 0) };
    replaced.push({ previous, template });
    return template;
  });
  return {
    merged: [...kept, ...added],
    added,
    replaced,
    counts: {
      added: added.length,
      changed: changed.size,
      unchanged,
    },
  };
}

const devices = (n: number) => `${n} device${n === 1 ? "" : "s"}`;

/** The question to ask before an import that meets different versions of the user's devices. */
export function replacePrompt({ added, changed }: TemplateImportCounts): { title: string; message: string } {
  return {
    title: changed === 1 ? "Replace a device you already have?" : `Replace ${devices(changed)} you already have?`,
    message:
      `${changed === 1 ? "1 device in this import is" : `${devices(changed)} in this import are`} already in your library with different details. `
      + `Replacing overwrites your version${changed === 1 ? "" : "s"}. Devices already placed stay as they are unless you choose to update them.`
      + (added > 0 ? ` The ${added === 1 ? "new device is" : `${added} new devices are`} added with either choice.` : ""),
  };
}

/** The question after replacing, when some of those devices are on the open schematic. */
export function updatePlacedPrompt(count: number): { title: string; message: string } {
  const one = count === 1;
  return {
    title: one ? "Update the one on this schematic too?" : `Update the ${count} on this schematic too?`,
    message:
      `${one ? "1 device" : `${count} devices`} on this schematic ${one ? "is" : "are"} from what you just replaced. `
      + "Updating changes name, ports and specs. Cables stay connected, and names and specs you changed are kept. You can undo it.",
  };
}

/** What an import did, for the message afterwards. */
export function importSummary({ added, changed, unchanged }: TemplateImportCounts, replaced: boolean): string {
  const parts = [
    added > 0 && `added ${devices(added)}`,
    changed > 0 && (replaced ? `replaced ${changed}` : `kept your version of ${changed}`),
    unchanged > 0 && `${unchanged} already up to date`,
  ].filter(Boolean) as string[];
  const text = parts.join(", ") || "nothing to import";
  return text[0].toUpperCase() + text.slice(1);
}
