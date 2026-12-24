import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { localDateStamp } from "../localDate";

describe("localDateStamp", () => {
  const tz = process.env.TZ;
  beforeEach(() => { process.env.TZ = "America/New_York"; });
  afterEach(() => { if (tz === undefined) delete process.env.TZ; else process.env.TZ = tz; });

  it("gives the local day when UTC is already on the next one", () => {
    const evening = new Date("2026-12-25T01:30:00Z"); // 8:30 pm on the 24th in New York
    expect(evening.toISOString().slice(0, 10)).toBe("2026-12-25");
    expect(localDateStamp(evening)).toBe("2026-12-24");
  });

  it("pads single-digit months and days", () => {
    expect(localDateStamp(new Date(2026, 2, 5, 12))).toBe("2026-03-05");
  });
});
