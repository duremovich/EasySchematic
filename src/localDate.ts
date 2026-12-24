/** A date as YYYY-MM-DD on the user's own calendar. toISOString() gives the UTC day, which
 *  is already tomorrow during a US evening. */
export function localDateStamp(date: Date = new Date()): string {
  const pad = (n: number, width = 2) => String(n).padStart(width, "0");
  return `${pad(date.getFullYear(), 4)}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}
