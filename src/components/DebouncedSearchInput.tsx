import { useEffect, useRef, useState } from "react";

const DEBOUNCE_MS = 200;

/**
 * Search box that reports what was typed only after a pause. It keeps the live text to
 * itself so a keystroke doesn't re-render the parent, which may be showing thousands of
 * result rows. Clearing is reported at once.
 */
export default function DebouncedSearchInput({ initialValue, placeholder, onSearch }: {
  initialValue: string;
  placeholder: string;
  onSearch: (value: string) => void;
}) {
  const [text, setText] = useState(initialValue);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  const change = (value: string) => {
    setText(value);
    window.clearTimeout(timer.current);
    if (value.trim() === "") onSearch("");
    else timer.current = window.setTimeout(() => onSearch(value), DEBOUNCE_MS);
  };

  return (
    <>
      <input
        type="text"
        value={text}
        onChange={(e) => change(e.target.value)}
        placeholder={placeholder}
        className="w-full bg-white border border-[var(--color-border)] rounded pl-7 pr-2 py-1.5 text-xs text-[var(--color-text)] outline-none focus:border-blue-500 placeholder:text-[var(--color-text-muted)]"
      />
      {text && (
        <button
          onClick={() => change("")}
          className="absolute right-1.5 top-1/2 -translate-y-1/2 text-[var(--color-text-muted)] hover:text-[var(--color-text)] text-sm cursor-pointer"
        >
          &times;
        </button>
      )}
    </>
  );
}
