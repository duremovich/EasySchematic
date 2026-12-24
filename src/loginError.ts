/** The message for a failed sign-in email request. When the server says when sending
 *  works again, show that time in the person's own timezone. */
export function loginErrorMessage(data: { error?: string; retryAt?: string }): string {
  const retry = data.retryAt ? new Date(data.retryAt) : null;
  if (retry && !Number.isNaN(retry.getTime())) {
    const time = retry.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
    return `We can't send sign-in emails right now. Use Google sign-in, or try again after ${time}.`;
  }
  return data.error || "Failed to send login link";
}
