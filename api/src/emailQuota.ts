/** What to tell someone when Resend refuses a sign-in email because our sending quota is used up.
 *  The daily quota follows the UTC calendar day. Returns null for any other failure. */
export function quotaLoginError(
  resendError: string,
  now: Date = new Date(),
): { error: string; retryAt?: string } | null {
  if (resendError.includes("daily_quota_exceeded")) {
    const reset = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1));
    return {
      error: "We can't send sign-in emails right now. Use Google sign-in, or try again after midnight UTC.",
      retryAt: reset.toISOString(),
    };
  }
  if (resendError.includes("monthly_quota_exceeded")) {
    return { error: "We can't send sign-in emails right now. Please use Google sign-in instead." };
  }
  return null;
}
