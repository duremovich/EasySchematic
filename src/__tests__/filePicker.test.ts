/** Only a dismissed picker counts as a cancel; any other rejection is reported (#492). */
import { afterEach, describe, expect, it, vi } from "vitest";
import { runPicker } from "../filePicker";

afterEach(() => vi.restoreAllMocks());

describe("runPicker", () => {
  it("hands back what was picked", async () => {
    expect(await runPicker(async () => "file")).toEqual({ status: "picked", value: "file" });
  });

  it("treats AbortError as a cancel, quietly", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(await runPicker(() => Promise.reject(new DOMException("", "AbortError")))).toEqual({ status: "cancelled" });
    expect(warn).not.toHaveBeenCalled();
  });

  it.each([
    new DOMException("", "NotAllowedError"),
    new DOMException("", "SecurityError"),
    new TypeError("bad options"),
    undefined,
  ])("treats %s as blocked", async (err) => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(await runPicker(() => Promise.reject(err))).toEqual({ status: "blocked" });
  });

  it("does nothing while a picker is open, however often it is asked", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    let choose!: (file: string) => void;
    const pick = vi.fn(() => new Promise<string>((resolve) => { choose = resolve; }));
    const first = runPicker(pick);
    // What the browser does with a second request.
    const refused = vi.fn(() => Promise.reject(new DOMException("File picker already active.", "NotAllowedError")));
    const repeats = await Promise.all([runPicker(refused), runPicker(refused), runPicker(refused)]);
    expect(repeats).toEqual([{ status: "cancelled" }, { status: "cancelled" }, { status: "cancelled" }]);
    expect(refused).not.toHaveBeenCalled();
    expect(warn).not.toHaveBeenCalled();
    choose("file");
    expect(await first).toEqual({ status: "picked", value: "file" });
  });

  it.each([
    ["picked", () => Promise.resolve("a")],
    ["cancelled", () => Promise.reject(new DOMException("", "AbortError"))],
    ["blocked", () => Promise.reject(new DOMException("", "NotAllowedError"))],
  ])("can be opened again after it was %s", async (status, pick) => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    expect((await runPicker<string>(pick)).status).toBe(status);
    expect(await runPicker(async () => "next")).toEqual({ status: "picked", value: "next" });
  });

  it("catches a picker that throws instead of rejecting", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(await runPicker(() => { throw new Error("no"); })).toEqual({ status: "blocked" });
  });
});
