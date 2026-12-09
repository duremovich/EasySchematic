import { describe, it, expect } from "vitest";
import { planCommunityTypesWrite, serializeCommunityTypes, slim } from "../../api/seed/communityTypesBake";

const rec = (id: string, extra: Record<string, unknown> = {}) => ({
  kind: "signal", id, label: id.toUpperCase(), status: "active",
  data: { color: "#fff", short: id, nested: { b: 1, a: 2 } },
  created_by: "someone", created_at: "2026-01-01", updated_at: "2026-02-02", ...extra,
});

describe("planCommunityTypesWrite", () => {
  const rows = [rec("sdi"), rec("hdmi"), rec("dante")];
  const onDisk = serializeCommunityTypes(slim(rows));

  it("does not write when only row order, key order, formatting or timestamps differ", () => {
    const shuffled = [rows[2], rows[0], rows[1]].map((r) => ({
      ...r, updated_at: "2099-01-01", data: { nested: { a: 2, b: 1 }, short: r.data.short, color: "#fff" },
    }));
    expect(planCommunityTypesWrite(onDisk, shuffled).write).toBe(false);
    expect(planCommunityTypesWrite(JSON.stringify(slim(rows)), shuffled).write).toBe(false);
  });

  it("writes deterministic, sorted, newline-terminated output on a real change", () => {
    const changed = [rec("sdi", { label: "Renamed" }), rec("hdmi"), rec("dante")];
    const plan = planCommunityTypesWrite(onDisk, changed);
    expect(plan.write).toBe(true);
    expect(plan.text.endsWith("}\n]\n")).toBe(true);
    expect((JSON.parse(plan.text) as { id: string }[]).map((t) => t.id)).toEqual(["dante", "hdmi", "sdi"]);
    expect(planCommunityTypesWrite(onDisk, [...changed].reverse()).text).toBe(plan.text);
  });

  it("writes when a type is added or removed", () => {
    expect(planCommunityTypesWrite(onDisk, [...rows, rec("st2110")]).write).toBe(true);
    expect(planCommunityTypesWrite(onDisk, rows.slice(1)).write).toBe(true);
  });

  it("writes when the file is missing or unparseable", () => {
    expect(planCommunityTypesWrite(null, rows).write).toBe(true);
    expect(planCommunityTypesWrite("not json", rows).write).toBe(true);
  });

  it("refuses a non-empty response with no recognisable types, but accepts a genuinely empty list", () => {
    expect(() => planCommunityTypesWrite(onDisk, [{ error: "x" }, null, 3])).toThrow(/no recognisable/);
    expect(planCommunityTypesWrite(onDisk, []).write).toBe(true);
  });
});
