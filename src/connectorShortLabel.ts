/**
 * The connector name printed inside a jack circle on the Patch Bay (#471).
 *
 * The full name ('1/4" TRS (6.35mm)') is in the jack's tooltip; the circle has room for
 * about seven characters. Built-ins that overrun it have a short name here. Community and
 * user-defined connectors have only their full name, so theirs is cut to fit.
 */
import { connectorLabel } from "./typeRegistry";
import { estimateTextWidthPx } from "./textWidth";
import type { BuiltinConnectorType, ConnectorType } from "./types";

/** Text width the 42px jack circle leaves inside its ring. */
export const JACK_TEXT_WIDTH_PX = 36;
/** Normal size, then the smaller one a slightly long name drops to. */
const JACK_FONT_PX = [9, 7.5] as const;

const SHORT_LABELS: ReadonlyMap<string, string> = new Map(Object.entries({
  displayport: "DP",
  vga: "VGA",
  "trs-quarter": '1/4" TRS',
  "ts-quarter": '1/4" TS',
  "trs-eighth": "3.5mm",
  "combo-xlr-trs": "Combo",
  sfp: "SFP+",
  lc: "LC",
  sc: "SC",
  st: "ST",
  db7w2: "7W2",
  "terminal-block": "Term",
  powercon: "pCON",
  iec: "C13/14",
  "iec-c5": "C5",
  "iec-c7": "C7",
  "iec-c15": "C15",
  "iec-c20": "C20",
  schuko: "Schuko",
  "french-power": "CEE 7/5",
  europlug: "CEE 7/16",
  "uk-power": "UK",
  "cee17-16a-1p-230v": "16A 1P",
  "cee17-32a-1p-230v": "32A 1P",
  "cee17-63a-1p-230v": "63A 1P",
  "cee17-125a-1p-230v": "125A 1P",
  "cee17-16a-3p-400v": "16A 3P",
  "cee17-32a-3p-400v": "32A 3P",
  "cee17-63a-3p-400v": "63A 3P",
  "cee17-125a-3p-400v": "125A 3P",
  sc32: "SC32",
  "pa-com-8": "PA-COM",
  "binding-post": "Post",
  "binding-post-banana": "Post/Ban",
  "mini-din-4": "mDIN-4",
  "mini-din-7": "mDIN-7",
  "mini-din-8": "mDIN-8",
  "mini-hdmi": "mHDMI",
  "micro-hdmi": "µHDMI",
  "mini-displayport": "mDP",
  "mini-xlr": "mXLR",
  opticalcon: "optCON",
  "l5-20": "L5-20",
  "l6-20": "L6-20",
  "l6-30": "L6-30",
  "l21-30": "L21-30",
  "powercon-true1": "TRUE1",
  mpo: "MPO",
  "pcie-6pin": "PCIe 6",
  "lemo-2pin": "LEMO 2",
  "lemo-4pin": "LEMO 4",
  "lemo-5pin": "LEMO 5",
  "kycon-4pin": "Kycon",
  "usb-mini": "mUSB",
  "usb-micro": "µUSB",
  "trs-2.5mm": "2.5mm",
  "reverse-tnc": "R-TNC",
  "f-connector": "F",
  "solder-cup": "Solder",
  "punch-down-110": "110",
  "punch-down-66": "66",
  "krone-idc": "Krone",
  "d-hole-insert": "D-Hole",
} satisfies Partial<Record<BuiltinConnectorType, string>>));

/** Estimated width of jack text. An ellipsis and a Chinese, Japanese or Korean character are
 *  about as wide as they are tall, which the shared estimate doesn't cover. */
export function jackTextWidthPx(text: string, fontPx: number): number {
  let width = 0;
  for (const ch of text) width += ch === "…" || ch > "\u2e7f" ? fontPx : estimateTextWidthPx(ch, fontPx, "bold");
  return width;
}

/** What to print in the jack circle for a connector, and at what size. */
export function jackConnectorText(id: ConnectorType): { text: string; fontPx: number } {
  const label = SHORT_LABELS.get(id) ?? connectorLabel(id);
  for (const fontPx of JACK_FONT_PX) {
    if (jackTextWidthPx(label, fontPx) <= JACK_TEXT_WIDTH_PX) return { text: label, fontPx };
  }
  const fontPx = JACK_FONT_PX[JACK_FONT_PX.length - 1];
  const chars = [...label];
  let cut = "";
  do {
    chars.pop();
    cut = chars.join("").trimEnd() + "…";
  } while (chars.length > 1 && jackTextWidthPx(cut, fontPx) > JACK_TEXT_WIDTH_PX);
  return { text: cut, fontPx };
}
