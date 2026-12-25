/** One level of a report's sort. The first level decides; each later one orders the rows the
 *  levels before it leave tied. */
export interface SortLevel<K extends string = string> { key: K; dir: "asc" | "desc" }

const natural = new Intl.Collator(undefined, { numeric: true }).compare;

/** Report cells compare as numbers when both are numbers ("3x", "12.5"), else as text in which
 *  digits count as numbers, so 10.0.0.9 comes before 10.0.0.10. */
export function compareReportCells(a: string, b: string): number {
  const na = Number(a.replace(/[xU%]$/, "")), nb = Number(b.replace(/[xU%]$/, ""));
  return a && b && !isNaN(na) && !isNaN(nb) ? na - nb : natural(a, b);
}

/** Compares two rows by a column that holds text. */
export const compareRowCells = (a: object, b: object, key: string) => {
  const text = (row: object) => {
    const v = (row as Record<string, unknown>)[key];
    return typeof v === "string" ? v : "";
  };
  return compareReportCells(text(a), text(b));
};

/** A sorted copy of the rows. Rows tied on every level keep their order. */
export function sortByLevels<T extends object, K extends string>(
  rows: readonly T[],
  levels: readonly SortLevel<K>[],
  compare: (a: T, b: T, key: K) => number = compareRowCells,
): T[] {
  return [...rows].sort((a, b) => {
    for (const { key, dir } of levels) {
      const cmp = compare(a, b, key);
      if (cmp) return dir === "desc" ? -cmp : cmp;
    }
    return 0;
  });
}

/** The levels a printed table is set to: its Sort by, then each Then by. */
export function tableSortLevels(
  table: { sortBy: string | null; sortDir: "asc" | "desc"; thenBy?: SortLevel[] } | undefined,
): SortLevel[] {
  return table?.sortBy ? [{ key: table.sortBy, dir: table.sortDir }, ...(table.thenBy ?? [])] : [];
}

/** What a click on a column header does. A plain click sorts by that column alone, or flips it.
 *  With Shift it adds the column as the next level; again flips it, and again takes it off. */
export function clickSort<K extends string>(levels: SortLevel<K>[], key: K, add: boolean): SortLevel<K>[] {
  const current = levels.find((l) => l.key === key);
  const flipped = { key, dir: current?.dir === "asc" ? "desc" : "asc" } as const;
  if (!add) return [levels.length === 1 && current ? flipped : { key, dir: "asc" }];
  if (!current) return [...levels, { key, dir: "asc" }];
  if (current.dir === "desc" && levels.length > 1) return levels.filter((l) => l !== current);
  return levels.map((l) => (l === current ? flipped : l));
}

/** The arrow after a sorted column's header, numbered when there is more than one level. */
export function sortArrow(levels: readonly SortLevel[], key: string): string {
  const i = levels.findIndex((l) => l.key === key);
  if (i < 0) return "";
  return ` ${levels[i].dir === "asc" ? "↑" : "↓"}${levels.length > 1 ? i + 1 : ""}`;
}

export const SORT_HINT = "Click to sort. Shift-click another column to sort by it next.";
