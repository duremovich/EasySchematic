import { isCustomTypeKind, type CustomTypeRecord } from "../../src/customTypes/model";

type SlimType = Pick<CustomTypeRecord, "kind" | "id" | "label" | "data" | "status">;

/** Only what a client needs to render a type: no creator names or timestamps in the
 *  public repo, and a stable order so an unchanged list leaves no diff. */
export function slim(records: unknown[]): SlimType[] {
  return records
    .filter((r): r is CustomTypeRecord =>
      !!r && typeof r === "object" && isCustomTypeKind((r as CustomTypeRecord).kind) &&
      typeof (r as CustomTypeRecord).id === "string")
    .map(({ kind, id, label, data, status }) => ({ kind, id, label, data, status }))
    .sort((a, b) => a.kind.localeCompare(b.kind) || a.id.localeCompare(b.id));
}

/** Object keys sorted at every depth; array order is kept (it is content). */
function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([k, v]) => [k, sortKeys(v)]),
    );
  }
  return value;
}

export function serializeCommunityTypes(types: SlimType[]): string {
  return JSON.stringify(sortKeys(types), null, 2) + "\n";
}

/** Throws on a non-empty response with no recognisable types.
 *  Decides whether the baked file needs rewriting. `existingText` is the current file
 *  contents (null if missing). The existing file is re-serialised before comparing, so
 *  row order, key order or formatting differences alone never cause a write. */
export function planCommunityTypesWrite(
  existingText: string | null,
  fetched: unknown[],
): { write: boolean; text: string } {
  const slimmed = slim(fetched);
  // A non-empty response with nothing recognisable is a changed or broken API, not an
  // empty list: refuse it so the caller keeps the existing file like a failed fetch.
  if (fetched.length > 0 && slimmed.length === 0) throw new Error("response has no recognisable types");
  const text = serializeCommunityTypes(slimmed);
  if (existingText === null) return { write: true, text };
  try {
    const existing = serializeCommunityTypes(slim(JSON.parse(existingText) as unknown[]));
    return { write: existing !== text, text };
  } catch {
    return { write: true, text };
  }
}
