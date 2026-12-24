import { describe, expect, it } from "vitest";
import { quotaLoginError } from "../../api/src/emailQuota";
import { loginErrorMessage } from "../loginError";

const resend = (name: string) => JSON.stringify({ statusCode: 429, name, message: "You have reached your quota." });

describe("sign-in emails when the sending quota is used up", () => {
  it("gives the next UTC midnight for the daily quota, across a year end", () => {
    expect(quotaLoginError(resend("daily_quota_exceeded"), new Date("2026-12-24T20:28:04Z"))?.retryAt).toBe("2026-12-25T00:00:00.000Z");
    expect(quotaLoginError(resend("daily_quota_exceeded"), new Date("2026-12-31T23:59:59Z"))?.retryAt).toBe("2027-01-01T00:00:00.000Z");
  });

  it("gives no time for the monthly quota, and leaves other failures alone", () => {
    const monthly = quotaLoginError(resend("monthly_quota_exceeded"));
    expect(monthly?.error).toContain("Google sign-in");
    expect(monthly?.retryAt).toBeUndefined();
    expect(quotaLoginError(resend("rate_limit_exceeded"))).toBeNull();
    expect(quotaLoginError("not json")).toBeNull();
  });

  it("shows the time in the person's own timezone", () => {
    const retryAt = "2026-12-25T00:00:00.000Z";
    const local = new Date(retryAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
    expect(loginErrorMessage({ error: "x", retryAt })).toBe(
      `We can't send sign-in emails right now. Use Google sign-in, or try again after ${local}.`,
    );
  });

  it("falls back to the server's message", () => {
    expect(loginErrorMessage({ error: "Too many login attempts." })).toBe("Too many login attempts.");
    expect(loginErrorMessage({ error: "Nope", retryAt: "garbage" })).toBe("Nope");
    expect(loginErrorMessage({})).toBe("Failed to send login link");
  });
});
