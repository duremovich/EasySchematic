import { useMemo, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { useSchematicStore } from "../store";
import { allSignals, signalLabel } from "../typeRegistry";
import type { SignalType } from "../types";
import { defaultCableIdPrefix } from "../cableSchedule";
import { CABLE_ID_DIGITS_MAX, CABLE_ID_DIGITS_MIN, normalizeCableIdPrefix } from "../cableIdFormat";

const selectClass =
  "bg-[var(--color-surface)] border border-[var(--color-border)] rounded px-2 py-1 text-xs outline-none cursor-pointer w-[140px]";
const prefixInputClass =
  "bg-[var(--color-surface)] border border-[var(--color-border)] rounded px-2 py-0.5 text-xs outline-none w-[64px] uppercase font-mono";

const sectionTitle = "text-[10px] uppercase tracking-wider text-[var(--color-text-muted)] mb-2";
const hint = "text-[10px] text-[var(--color-text-muted)] mt-0.5";

/** One prefix box. Keeps its own text while typing and commits on blur / Enter, so the
 *  cable IDs are recomputed once per edit rather than on every keystroke. Invalid input
 *  (not 1–4 letters) reverts to the saved value; an empty box clears the override. */
function PrefixInput({
  value,
  placeholder,
  onCommit,
  ariaLabel,
}: {
  value: string;
  placeholder: string;
  onCommit: (v: string) => void;
  ariaLabel: string;
}) {
  const [text, setText] = useState(value);
  // Re-sync the draft when the saved value changes from outside (React's
  // "adjust state during render" pattern; avoids setState inside an effect).
  const [synced, setSynced] = useState(value);
  if (synced !== value) {
    setSynced(value);
    setText(value);
  }
  const commit = () => {
    const t = text.trim();
    if (t === "") {
      onCommit("");
      return;
    }
    const p = normalizeCableIdPrefix(t);
    if (p) onCommit(p);
    else setText(value);
  };
  return (
    <input
      type="text"
      aria-label={ariaLabel}
      className={prefixInputClass}
      value={text}
      placeholder={placeholder}
      maxLength={4}
      onChange={(e) => setText(e.target.value.replace(/[^a-zA-Z]/g, "").toUpperCase())}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") (e.target as HTMLInputElement).blur();
      }}
    />
  );
}

/** Preferences → Cable IDs: how the app numbers new connections. Saved per schematic. */
export default function CableIdPreferences() {
  const scheme = useSchematicStore((s) => s.cableNamingScheme);
  const setScheme = useSchematicStore((s) => s.setCableNamingScheme);
  const digits = useSchematicStore((s) => s.cableIdDigits);
  const setDigits = useSchematicStore((s) => s.setCableIdDigits);
  const prefixes = useSchematicStore((s) => s.cableIdPrefixes);
  const setPrefix = useSchematicStore((s) => s.setCableIdPrefix);
  const seqPrefix = useSchematicStore((s) => s.cableIdSequentialPrefix);
  const setSeqPrefix = useSchematicStore((s) => s.setCableIdSequentialPrefix);
  const renumberAll = useSchematicStore((s) => s.renumberAllCableIds);
  const cableCount = useSchematicStore((s) => Object.keys(s.cableIdMap ?? {}).length);
  const [renumberResult, setRenumberResult] = useState<string | null>(null);

  const doRenumber = () => {
    const ok = window.confirm(
      "Renumber ALL cable IDs in this schematic to the format above?\n\n" +
        "Every cable gets a new ID, including ones you typed, so printed labels and paperwork " +
        "using the old IDs will no longer match. Cables keep their current order. " +
        "You can undo this with Ctrl+Z.",
    );
    if (!ok) return;
    const changes = renumberAll();
    const changed = changes.filter((c) => c.from !== c.to);
    const sample = changed.slice(0, 3).map((c) => `${c.from} \u2192 ${c.to}`).join(", ");
    setRenumberResult(
      changed.length === 0
        ? "All cable IDs already match the format."
        : `Renumbered ${changed.length} cable${changed.length === 1 ? "" : "s"}${sample ? ` (${sample}${changed.length > 3 ? ", \u2026" : ""})` : ""}.`,
    );
  };
  const usedTypes = useSchematicStore(
    useShallow((s) => {
      const set = new Set<string>();
      for (const e of s.edges) {
        const t = e.data?.signalType;
        if (t) set.add(t);
      }
      return [...set].sort();
    }),
  );
  const [showAll, setShowAll] = useState(false);

  const rows = useMemo(() => {
    const types = showAll ? (allSignals() as string[]) : usedTypes;
    // Overridden types always show, even when no cable of that type exists yet.
    const withOverrides = new Set([...types, ...Object.keys(prefixes ?? {})]);
    return [...withOverrides].sort((a, b) =>
      signalLabel(a as SignalType).localeCompare(signalLabel(b as SignalType)),
    );
  }, [showAll, usedTypes, prefixes]);

  const example = (prefix: string) => `${prefix}${"1".padStart(digits, "0")}`;
  const digitOptions: number[] = [];
  for (let d = CABLE_ID_DIGITS_MIN; d <= CABLE_ID_DIGITS_MAX; d++) digitOptions.push(d);

  return (
    <>
      <div>
        <div className={sectionTitle}>Cable IDs</div>
        <div className="flex items-center justify-between py-1">
          <span className="text-xs text-[var(--color-text)]">Numbering</span>
          <select
            className={selectClass}
            value={scheme}
            onChange={(e) => setScheme(e.target.value as "sequential" | "type-prefix")}
          >
            <option value="type-prefix">Letter per signal type</option>
            <option value="sequential">One running number</option>
          </select>
        </div>
        <div className="flex items-center justify-between py-1">
          <span className="text-xs text-[var(--color-text)]">Digits</span>
          <select className={selectClass} value={digits} onChange={(e) => setDigits(Number(e.target.value))}>
            {digitOptions.map((d) => (
              <option key={d} value={d}>
                {d} ({example(scheme === "sequential" ? seqPrefix : "C")})
              </option>
            ))}
          </select>
        </div>
        {scheme === "sequential" && (
          <div className="flex items-center justify-between py-1">
            <span className="text-xs text-[var(--color-text)]">Prefix</span>
            <PrefixInput
              value={seqPrefix === "C" ? "" : seqPrefix}
              placeholder="C"
              ariaLabel="Cable ID prefix"
              onCommit={(v) => setSeqPrefix(v || "C")}
            />
          </div>
        )}
        <p className={hint}>
          Applies to cable IDs the app generates for new connections, and is saved with this schematic. IDs
          already on the drawing (including ones you typed) are never changed; double-click a cable ID to edit
          it. New numbers carry on from the highest number in use for each prefix.
        </p>
      </div>

      <div>
        <div className={sectionTitle}>Existing cables</div>
        <div className="flex items-center justify-between py-1">
          <span className="text-xs text-[var(--color-text)]">Apply the format to every cable</span>
          <button
            type="button"
            onClick={doRenumber}
            disabled={cableCount === 0}
            className="px-2 py-1 text-xs rounded border border-[var(--color-border)] bg-[var(--color-surface)] hover:bg-[var(--color-surface-hover)] cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
          >
            Renumber all cable IDs
          </button>
        </div>
        {renumberResult && <p className="text-[10px] text-green-700 mt-0.5">{renumberResult}</p>}
        <p className={hint}>
          Gives every cable a new ID in the format above, numbered per prefix in the current order. Cables
          that share an ID (e.g. a stereo L/R pair) keep sharing one. One Ctrl+Z undoes it.
        </p>
      </div>

      {scheme === "type-prefix" && (
        <div>
          <div className={sectionTitle}>Prefix per signal type</div>
          {rows.length === 0 ? (
            <p className={hint}>No connections yet. Tick "Show all signal types" to set prefixes in advance.</p>
          ) : (
            <div className="space-y-0.5">
              {rows.map((t) => {
                const def = defaultCableIdPrefix(t);
                const cur = prefixes?.[t] ?? "";
                return (
                  <div key={t} className="flex items-center justify-between py-0.5">
                    <span className="text-xs text-[var(--color-text)] truncate mr-2">
                      {signalLabel(t as SignalType)}
                    </span>
                    <span className="flex items-center gap-2 shrink-0">
                      <span className="text-[10px] text-[var(--color-text-muted)] font-mono w-[56px] text-right">
                        {example(cur || def)}
                      </span>
                      <PrefixInput
                        value={cur}
                        placeholder={def}
                        ariaLabel={`Cable ID prefix for ${signalLabel(t as SignalType)}`}
                        onCommit={(v) => setPrefix(t, v || undefined)}
                      />
                    </span>
                  </div>
                );
              })}
            </div>
          )}
          <label className="flex items-center gap-2 py-1 mt-1 cursor-pointer">
            <input type="checkbox" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} />
            <span className="text-xs text-[var(--color-text)]">Show all signal types</span>
          </label>
          <p className={hint}>
            Leave a box empty to use the built-in letter (shown faded). Several signal types can share a letter,
            e.g. C for HDMI, HDBaseT and audio; they then count up together (C01, C02, …). 1–4 letters.
          </p>
        </div>
      )}
    </>
  );
}
