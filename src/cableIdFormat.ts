/**
 * The cable ID format settings (Preferences → Cable IDs). Kept free of imports: the store
 * reads these constants while it is being created, and cableSchedule.ts imports modules
 * that import the store.
 */

/** How auto-generated cable IDs are formed (Preferences → Cable IDs). Saved per schematic.
 *  Only IDs the app generates follow it; stored/user-set IDs are never rewritten. */
export interface CableNamingOptions {
  scheme: "sequential" | "type-prefix";
  /** Zero-padded digits in the number part (C001 = 3, C01 = 2). Default 3. */
  digits?: number;
  /** Per-signal-type prefix overrides for type-prefix naming (e.g. ethernet: "N"). */
  prefixes?: Partial<Record<string, string>>;
  /** Prefix for sequential naming. Default "C". */
  sequentialPrefix?: string;
}

/** A bare scheme name (legacy callers) or the full options. */
export type CableNaming = "sequential" | "type-prefix" | CableNamingOptions;

export const CABLE_ID_DIGITS_DEFAULT = 3;
export const CABLE_ID_DIGITS_MIN = 1;
export const CABLE_ID_DIGITS_MAX = 6;
export const CABLE_ID_SEQUENTIAL_PREFIX_DEFAULT = "C";

/** User-set prefixes are letters only, so where the number starts is never in doubt: 1–4, upper-case. */
export function normalizeCableIdPrefix(v: unknown): string | undefined {
  if (typeof v !== "string") return undefined;
  const p = v.trim().toUpperCase();
  return /^[A-Z]{1,4}$/.test(p) ? p : undefined;
}

export function normalizeCableIdDigits(v: unknown): number {
  const n = typeof v === "number" ? Math.round(v) : NaN;
  return Number.isFinite(n)
    ? Math.min(CABLE_ID_DIGITS_MAX, Math.max(CABLE_ID_DIGITS_MIN, n))
    : CABLE_ID_DIGITS_DEFAULT;
}
