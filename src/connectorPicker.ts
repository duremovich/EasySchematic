/**
 * What the connector picker lists, in which order, and how its search matches (#302).
 * Ordering only: every pickable connector is always in the list, whatever the signal.
 */
import type { BuiltinConnectorType, BuiltinSignalType, ConnectorType, SignalType } from "./types";
import {
  allConnectors,
  builtinEntry,
  connectorGroups,
  connectorLabel,
  connectorsByLabel,
  defaultConnector,
  perRegistryVersion,
  signalLabel,
  UNKNOWN_CONNECTOR,
} from "./typeRegistry";

const NETWORK_EXTRAS: readonly BuiltinConnectorType[] = ["ethercon", "sfp"];

/**
 * Connectors a signal commonly lands on besides its DEFAULT_CONNECTOR, most used first.
 * Hand-kept from what library devices use; a signal that isn't here only ever uses its
 * default. `connectorPicker.test.ts` fails when the bundled library outgrows it.
 */
export const ALSO_COMMON_CONNECTORS: Partial<Record<BuiltinSignalType, readonly BuiltinConnectorType[]>> = {
  // Video
  sdi: ["hd-bnc", "sfp"],
  hdmi: ["mini-hdmi", "micro-hdmi", "dvi"],
  displayport: ["mini-displayport", "usb-c"],
  dvi: ["hdmi"],
  composite: ["rca", "trs-eighth"],
  "component-video": ["rca", "vga"],
  "s-video": ["mini-din-7", "mini-din-8"],
  vga: ["db15", "bnc"],
  hdbaset: ["ethercon"],
  // Audio
  "analog-audio": ["phoenix", "trs-eighth", "trs-quarter", "ts-quarter", "rca", "combo-xlr-trs", "terminal-block", "mini-xlr", "xlr-5", "db25"],
  "speaker-level": ["phoenix", "terminal-block", "binding-post", "binding-post-banana", "banana", "sc32", "pa-com-8", "ts-quarter", "socapex"],
  aes: ["bnc", "phoenix", "db25"],
  madi: ["sfp", "sc", "lc"],
  spdif: ["toslink", "bnc"],
  digilink: ["f-connector"],
  ultranet: ["ethercon"],
  aes50: ["rj45"],
  gigaace: ["rj45"],
  dx5: ["rj45"],
  slink: ["rj45"],
  soundgrid: ["rj45"],
  dsnake: ["rj45"],
  fibreace: ["lc"],
  // Network
  ethernet: ["ethercon", "sfp", "lc", "opticalcon", "wireless"],
  fiber: ["sfp", "sc", "st", "opticalcon", "mpo", "qsfp28", "qsfp"],
  dante: NETWORK_EXTRAS,
  avb: NETWORK_EXTRAS,
  aes67: NETWORK_EXTRAS,
  ndi: NETWORK_EXTRAS,
  srt: NETWORK_EXTRAS,
  artnet: NETWORK_EXTRAS,
  sacn: NETWORK_EXTRAS,
  st2110: ["sfp", "qsfp28", "qsfp", "lc"],
  // Control / data
  dmx: ["xlr-3", "phoenix", "rj45", "wireless"],
  rs422: ["rj45", "phoenix", "terminal-block", "mini-din-8"],
  rs485: ["terminal-block", "rj45", "db9"],
  serial: ["phoenix", "terminal-block", "trs-eighth", "rj45", "mini-din-8"],
  gpio: ["terminal-block", "db25", "db15", "db9", "trs-quarter", "rj45", "rj11"],
  "contact-closure": ["terminal-block", "trs-quarter", "trs-eighth"],
  tally: ["phoenix", "terminal-block", "db25", "db15"],
  ir: ["phoenix", "trs-eighth", "trs-2.5mm"],
  midi: ["trs-eighth", "usb-b"],
  usb: ["usb-c", "usb-b", "usb-mini", "usb-micro"],
  thunderbolt: ["mini-displayport"],
  dxlink: ["rj45"],
  "control-voltage": ["terminal-block", "rj45", "trs-eighth"],
  cresnet: ["phoenix"],
  sensor: ["terminal-block", "rj45"],
  // Sync / RF
  genlock: ["xlr-3", "hd-bnc"],
  timecode: ["xlr-3", "trs-eighth", "lemo-5pin"],
  gps: ["sma", "bnc"],
  rf: ["sma", "f-connector", "reverse-tnc", "wireless"],
  // Power
  power: ["powercon", "powercon-true1", "edison", "barrel", "phoenix", "iec-c7", "iec-c20", "usb-c", "xlr-4", "schuko", "uk-power", "l5-20", "l6-20"],
  "power-neutral": ["terminal-block"],
  "power-ground": ["terminal-block"],
};

// CEE17 is "Commando" or "Ceeform" on most job sites.
const CEE17_ALIASES = ["ceeform", "commando", "iec 60309"];

/** Other names people type for a connector. Case and punctuation never matter. */
export const CONNECTOR_ALIASES: Partial<Record<BuiltinConnectorType, readonly string[]>> = {
  "hd-bnc": ["micro bnc"],
  displayport: ["dp"],
  "mini-displayport": ["mini dp", "mdp"],
  vga: ["hd15", "de15"],
  "xlr-3": ["3 pin", "cannon", "canon"],
  "xlr-4": ["4 pin"],
  "xlr-5": ["5 pin"],
  "mini-xlr": ["ta3", "ta4", "ta5", "tiny xlr"],
  "trs-quarter": ["jack", "quarter inch", "phone", "stereo jack"],
  "ts-quarter": ["jack", "quarter inch", "phone", "mono jack", "instrument"],
  "trs-eighth": ["mini jack", "minijack", "1/8 inch", "eighth inch", "aux", "headphone"],
  "trs-2.5mm": ["sub mini jack"],
  "combo-xlr-trs": ["combo jack", "neutrik combo"],
  rca: ["phono", "cinch"],
  toslink: ["optical", "adat"],
  "din-5": ["midi", "din 5 pin"],
  "mini-din-4": ["s-video", "svideo"],
  rj45: ["ethernet", "8p8c", "cat5", "cat5e", "cat6", "cat6a", "network"],
  ethercon: ["ether con", "rugged rj45", "neutrik rj45"],
  sfp: ["sfp+", "sfp28", "mini gbic"],
  lc: ["fibre lc", "optical"],
  sc: ["fibre sc", "optical"],
  st: ["fibre st", "optical"],
  opticalcon: ["fibre opticalcon", "neutrik fiber"],
  mpo: ["mtp", "fibre mpo"],
  rj11: ["phone", "telephone", "6p2c", "6p4c"],
  rj12: ["6p6c"],
  "usb-a": ["type a"],
  "usb-b": ["type b"],
  "usb-c": ["type c", "thunderbolt"],
  "usb-mini": ["mini b"],
  "usb-micro": ["micro b"],
  db7w2: ["dsub", "7w2"],
  db9: ["de9", "d-sub 9", "serial", "rs232"],
  db15: ["da15", "d-sub 15"],
  db25: ["d-sub 25", "tascam"],
  db37: ["dc37", "d-sub 37"],
  phoenix: ["euroblock", "euro block", "captive screw", "pluggable terminal"],
  "terminal-block": ["screw terminal", "barrier strip", "bare wire"],
  multipin: ["multicore", "edac", "elco"],
  "punch-down-110": ["idc"],
  "punch-down-66": ["idc"],
  "krone-idc": ["lsa", "punch down"],
  powercon: ["neutrik power", "nac3"],
  "powercon-true1": ["true 1", "nac3"],
  edison: ["nema 5-15", "us power", "household"],
  iec: ["kettle", "c14", "mains"],
  "iec-c5": ["cloverleaf", "mickey mouse", "c6"],
  "iec-c7": ["figure 8", "figure eight", "c8"],
  "iec-c15": ["c16"],
  "iec-c20": ["c19"],
  schuko: ["german power", "type f"],
  "french-power": ["type e"],
  europlug: ["type c mains"],
  "uk-power": ["type g", "13a", "british"],
  "cee17-16a-1p-230v": CEE17_ALIASES,
  "cee17-32a-1p-230v": CEE17_ALIASES,
  "cee17-63a-1p-230v": CEE17_ALIASES,
  "cee17-125a-1p-230v": CEE17_ALIASES,
  "cee17-16a-3p-400v": CEE17_ALIASES,
  "cee17-32a-3p-400v": CEE17_ALIASES,
  "cee17-63a-3p-400v": CEE17_ALIASES,
  "cee17-125a-3p-400v": CEE17_ALIASES,
  "cam-lok": ["camlock", "cam lock"],
  socapex: ["soca", "19 pin"],
  barrel: ["coaxial power", "dc jack", "wall wart"],
  "d-tap": ["p-tap", "powertap"],
  "v-mount": ["v-lock"],
  speakon: ["nl2", "nl4", "nl8"],
  banana: ["4mm"],
  "binding-post-banana": ["5 way"],
  "reverse-tnc": ["rp-tnc"],
  "f-connector": ["f type", "coax", "catv"],
  wireless: ["antenna", "wifi", "bluetooth"],
  "d-hole-insert": ["d series", "blank"],
};

/** Likely connectors for a signal, its default first. Empty when there is nothing useful
 *  to say (no signal, or one that defaults to "Other"). */
export function likelyConnectors(signal: SignalType | undefined): ConnectorType[] {
  if (!signal) return [];
  const first = defaultConnector(signal);
  const ids = [...(first === UNKNOWN_CONNECTOR ? [] : [first]), ...(builtinEntry(ALSO_COMMON_CONNECTORS, signal) ?? [])];
  const pickable = new Set(allConnectors());
  return [...new Set(ids)].filter((id) => pickable.has(id));
}

/** `connectorGroups()` in its order, alphabetized within each group, with any connector
 *  missing from its groups swept into "Other" so a new ConnectorType never silently
 *  disappears from the picker. */
const connectorGroupEntries: () => Array<[string, ConnectorType[]]> = perRegistryVersion(() => {
  const groups = connectorGroups();
  const grouped = new Set<ConnectorType>(Object.values(groups).flat());
  const orphans = connectorsByLabel().filter((c) => !grouped.has(c));
  if (orphans.length > 0) (groups["Other"] ??= []).push(...orphans);
  return Object.entries(groups).map(([name, list]) =>
    [name, list.sort((a, b) => connectorLabel(a).localeCompare(connectorLabel(b)))] as [string, ConnectorType[]],
  );
});

export interface ConnectorSection {
  heading: string;
  ids: ConnectorType[];
}

/**
 * The full list: the current connector when it isn't a likely one, the signal's likely
 * connectors, then the usual groups. Each connector appears once. An unknown or retired
 * `value` still shows, as the current one.
 */
export function connectorSections(signal: SignalType | undefined, value: ConnectorType | undefined): ConnectorSection[] {
  const likely = likelyConnectors(signal);
  const out: ConnectorSection[] = [];
  const listed = new Set<ConnectorType>(likely);
  if (value && !listed.has(value)) {
    out.push({ heading: "Current", ids: [value] });
    listed.add(value);
  }
  if (likely.length > 0) out.push({ heading: `Common for ${signalLabel(signal!)}`, ids: likely });
  for (const [heading, all] of connectorGroupEntries()) {
    const ids = all.filter((id) => !listed.has(id));
    if (ids.length > 0) out.push({ heading, ids });
  }
  return out;
}

// Any script's letters count, so a user type labelled in Japanese or Greek is searchable.
function words(s: string): string[] {
  return s.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
}

/** True when the search text has something to match on; otherwise the full list shows. */
export function isConnectorQuery(query: string): boolean {
  return words(query).length > 0;
}

interface SearchEntry {
  /** Label, then id, then aliases; each as its words and as one run of characters. */
  names: Array<{ words: string[]; run: string }>;
}

function searchEntry(id: ConnectorType): SearchEntry {
  return {
    names: [connectorLabel(id), id, ...(builtinEntry(CONNECTOR_ALIASES, id) ?? [])].map((name) => {
      const w = words(name);
      return { words: w, run: w.join("") };
    }),
  };
}

const searchIndex: () => Map<ConnectorType, SearchEntry> = perRegistryVersion(() => new Map());

function startsAt(name: string[], query: string[]): boolean {
  const run = query.join("");
  if (!name.join("").startsWith(run)) return false;
  return query.length > 1 || name[0].startsWith(run) || name.some((_, i) => name.slice(0, i + 1).join("") === run);
}

/** 0 exact name, 1 a name starts with it, 2 a word starts with it, 3 anywhere,
 *  4 only word by word, in any order ("3 pin xlr"), null no match. One word that stops
 *  partway through the next one counts as anywhere: "3p" means CEE17 3P before "3 pin". */
function matchRank(entry: SearchEntry, query: string[]): number | null {
  const run = query.join("");
  let best: number | null = null;
  for (const name of entry.names) {
    let rank: number | null = null;
    if (name.run === run) rank = 0;
    else if (name.run.includes(run)) {
      const at = name.words.findIndex((_, i) => startsAt(name.words.slice(i), query));
      rank = at === 0 ? 1 : at > 0 ? 2 : 3;
    }
    if (rank !== null && (best === null || rank < best)) best = rank;
  }
  if (best !== null) return best;
  return query.every((q) => entry.names.some((n) => n.words.some((_, i) => n.words.slice(i).join("").startsWith(q)))) ? 4 : null;
}

/** Connectors matching `query`, best match first and the signal's likely ones ahead of
 *  equally good matches. */
export function searchConnectors(query: string, signal: SignalType | undefined, value: ConnectorType | undefined): ConnectorType[] {
  const q = words(query);
  if (q.length === 0) return [];
  const likely = new Set(likelyConnectors(signal));
  const index = searchIndex();
  const hits: Array<{ id: ConnectorType; rank: number; likely: number }> = [];
  for (const { ids } of connectorSections(signal, value)) {
    for (const id of ids) {
      let entry = index.get(id);
      if (!entry) index.set(id, (entry = searchEntry(id)));
      const rank = matchRank(entry, q);
      if (rank !== null) hits.push({ id, rank, likely: likely.has(id) ? 0 : 1 });
    }
  }
  return hits.sort((a, b) => a.rank - b.rank || a.likely - b.likely).map((h) => h.id);
}
