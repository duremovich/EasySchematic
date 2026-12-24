import { compositeOver, contrastingTextColor, contrastRatio, parseColor, relativeLuminance } from "./colorContrast";
import { tintToWhite } from "./dxfExport/units";
import type { RoomData, SchematicNode } from "./types";

/** Room fill opacity in percent when the room has none of its own (#497). */
export function defaultRoomFillOpacity(room: Pick<RoomData, "color" | "isEquipmentRack">, isSubroom: boolean): number {
  // Subrooms use a slightly more opaque background so they read as distinct zones
  if (room.color) return isSubroom ? 20 : 10;
  return room.isEquipmentRack ? 12 : 30;
}

const clampPct = (pct: number) => Math.max(0, Math.min(100, pct));

/** CSS background for a room on the canvas (and so in PNG, SVG and PDF exports). Setting
 *  the standard opacity by hand gives the same string as leaving it unset. */
export function roomFillCss(room: RoomData, isSubroom: boolean, selected: boolean): string {
  const pct = clampPct(room.fillOpacity ?? defaultRoomFillOpacity(room, isSubroom));
  if (room.color) return `${room.color}${Math.round((pct / 100) * 255).toString(16).padStart(2, "0")}`;
  const base = room.isEquipmentRack ? "55,65,81" : selected ? "239,246,255" : "245,245,245";
  return `rgba(${base},${pct / 100})`;
}

const contrast = (text: string, background: string, backdrop: string): number | null => {
  const t = parseColor(text), bg = parseColor(background), under = parseColor(backdrop);
  if (!t || !bg || !under) return null;
  return contrastRatio(relativeLuminance(t), relativeLuminance(compositeOver(bg, under)));
};

/** `usual`, unless the chosen fill leaves it hard to read and harder than the standard fill
 *  does on the bare canvas. */
function readableOn(usual: string, fill: string, standardFill: string, backdrop: string, canvas = backdrop): string {
  const now = contrast(usual, fill, backdrop);
  const standard = contrast(usual, standardFill, canvas);
  if (now === null || standard === null || now >= 4.5 || now >= standard) return usual;
  return contrastingTextColor(fill, { backdrop });
}

/** Colour of a room's name when it has no border colour to take. `backdrop` is from
 *  `roomNameBackdrop`; null keeps `usual`. */
export function roomLabelColor(room: RoomData, isSubroom: boolean, usual: string, backdrop: string | null, canvas: string): string {
  if (backdrop === null) return usual;
  const standard = { ...room, fillOpacity: undefined };
  return readableOn(usual, roomFillCss(room, isSubroom, false), roomFillCss(standard, isSubroom, false), backdrop, canvas);
}

/** What shows behind a room: the canvas with the fills of the rooms around it on top. Null
 *  when neither the room nor any around it has an opacity other than the standard one, as
 *  its name then keeps the usual colour. */
export function roomNameBackdrop(roomId: string, nodes: SchematicNode[], canvas: string): string | null {
  const rooms: SchematicNode[] = [];
  for (let id: string | undefined = roomId; id && rooms.length < nodes.length;) {
    const room = nodes.find((n) => n.id === id);
    if (!room) break;
    rooms.push(room);
    id = room.parentId;
  }
  const chosen = rooms.some(({ data, parentId }) => {
    const { fillOpacity } = data as RoomData;
    return fillOpacity !== undefined && fillOpacity !== defaultRoomFillOpacity(data as RoomData, !!parentId);
  });
  if (!chosen) return null;
  let under = parseColor(canvas);
  if (!under || rooms.length === 1) return canvas;
  for (const r of rooms.slice(1).reverse()) {
    const fill = parseColor(roomFillCss(r.data as RoomData, !!r.parentId, false));
    if (fill) under = compositeOver(fill, under);
  }
  return `rgb(${under.r},${under.g},${under.b})`;
}

/**
 * Fill for the DXF export, or null for none. That format version has no transparency, so
 * `strength` (0 to 1) is how far to mix the colour in over white paper. DXF has always
 * drawn a standard fill as 15%, or not at all for an uncoloured room; the scale runs from
 * nothing through that at the standard opacity to the solid colour at 100.
 */
export function roomDxfFill(room: RoomData, isSubroom: boolean): { color: string; strength: number } | null {
  const standardStrength = room.color ? 0.15 : 0;
  const standard = defaultRoomFillOpacity(room, isSubroom);
  const pct = clampPct(room.fillOpacity ?? standard);
  const strength = pct <= standard
    ? standardStrength * (pct / standard)
    : standardStrength + (1 - standardStrength) * ((pct - standard) / (100 - standard));
  if (strength === 0) return null;
  return { color: room.color ?? (room.isEquipmentRack ? "#374151" : "#f5f5f5"), strength };
}

/** Colour of a room's name in DXF. `rooms` is the room, then the one around it, and so on
 *  out. `usual` is its line colour, or undefined for plain ink. */
export function roomDxfLabelColor(rooms: RoomData[], usual: string | undefined): string | undefined {
  if (rooms[0].borderColor) return usual;
  // Fills are solid in DXF, so only the innermost one shows.
  const behind = (rs: RoomData[]) => {
    const fill = rs.map((r, i) => roomDxfFill(r, i < rs.length - 1)).find((f) => f !== null);
    return fill ? tintToWhite(fill.color, 1 - fill.strength) : "#ffffff";
  };
  const ink = usual ?? "#1e293b";
  const color = readableOn(ink, behind(rooms), behind(rooms.map((r) => ({ ...r, fillOpacity: undefined }))), "#ffffff");
  return color === ink ? usual : color;
}
