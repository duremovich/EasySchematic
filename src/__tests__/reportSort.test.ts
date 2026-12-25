import { describe, expect, it } from "vitest";
import { clickSort, compareReportCells, sortArrow, sortByLevels, tableSortLevels, type SortLevel } from "../reportSort";

const rows = [
  { id: "C10", room: "Rack", type: "SDI" },
  { id: "C2", room: "Rack", type: "SDI" },
  { id: "C3", room: "Booth", type: "SDI" },
  { id: "C1", room: "Rack", type: "Cat6" },
];
const ids = (levels: SortLevel[]) => sortByLevels(rows, levels).map((r) => r.id);

describe("report sorting", () => {
  it("orders ties by the next level, each with its own direction", () => {
    expect(ids([{ key: "room", dir: "asc" }, { key: "id", dir: "asc" }])).toEqual(["C3", "C1", "C2", "C10"]);
    expect(ids([{ key: "room", dir: "desc" }, { key: "type", dir: "asc" }, { key: "id", dir: "desc" }])).toEqual(["C1", "C10", "C2", "C3"]);
  });

  it("keeps tied rows in their order, also when descending", () => {
    expect(ids([{ key: "room", dir: "desc" }])).toEqual(["C10", "C2", "C1", "C3"]);
    expect(ids([])).toEqual(["C10", "C2", "C3", "C1"]);
  });

  it("reads digits as numbers", () => {
    const sorted = (cells: string[]) => [...cells].sort(compareReportCells);
    expect(sorted(["10.0.0.10", "10.0.0.9", ""])).toEqual(["", "10.0.0.9", "10.0.0.10"]);
    expect(sorted(["12x", "3x"])).toEqual(["3x", "12x"]);
    expect(sorted(["1.5", "1.25", "-2"])).toEqual(["-2", "1.25", "1.5"]);
    expect(sorted(["$100.00", "$20.00"])).toEqual(["$20.00", "$100.00"]);
  });

  it("sorts by one column on a click, and adds levels with Shift", () => {
    let levels: SortLevel[] = [{ key: "id", dir: "asc" }];
    const click = (key: string, shift = false) => { levels = clickSort(levels, key, shift); return levels.map((l) => l.key + sortArrow(levels, l.key)).join(", "); };
    expect(click("id")).toBe("id ↓");
    expect(click("room")).toBe("room ↑");
    expect(click("type", true)).toBe("room ↑1, type ↑2");
    expect(click("type", true)).toBe("room ↑1, type ↓2");
    expect(click("type", true)).toBe("room ↑");
    expect(click("room", true)).toBe("room ↓");
    expect(click("room", true)).toBe("room ↑"); // never left unsorted
    click("type", true);
    expect(click("room")).toBe("room ↑"); // a plain click starts over
  });

  it("reads a printed table's Sort by and Then by, and ignores Then by without a Sort by", () => {
    const thenBy: SortLevel[] = [{ key: "id", dir: "desc" }];
    expect(tableSortLevels({ sortBy: "room", sortDir: "asc", thenBy })).toEqual([{ key: "room", dir: "asc" }, ...thenBy]);
    expect(tableSortLevels({ sortBy: null, sortDir: "asc", thenBy })).toEqual([]);
    expect(tableSortLevels(undefined)).toEqual([]);
  });
});
