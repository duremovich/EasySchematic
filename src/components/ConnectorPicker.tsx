import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import type { ConnectorType, SignalType } from "../types";
import { connectorGroup, connectorLabel, defaultConnector } from "../typeRegistry";
import { connectorSections, isConnectorQuery, searchConnectors } from "../connectorPicker";
import { NEW_TYPE_OPTION_LABEL, NEW_TYPE_VALUE, openTypeDialog } from "../newTypeRequest";
import { useTypeRegistryVersion } from "../hooks/useTypeRegistryVersion";

const PANEL_WIDTH = 260;
const PANEL_HEIGHT = 340;
const MARGIN = 8;
const PAGE = 10;

interface Props {
  /** The port's connector, or undefined when none is set. */
  value: ConnectorType | undefined;
  /** Not called when the current connector is picked again. */
  onChange: (connector: ConnectorType) => void;
  /** Orders the list; leave out for a circuit that takes its signal from the connection. */
  signal?: SignalType;
  /** What is being picked, e.g. "Rear connector type". */
  title: string;
  className: string;
  /** With `onClear`, adds a first option that unsets the connector. */
  emptyLabel?: string;
  onClear?: () => void;
  "data-testid"?: string;
}

/**
 * A port's connector: a button that opens a searchable list, likely connectors for the
 * signal first (#302). Closed it is only a button, so a device with hundreds of ports
 * stays quick to open.
 */
export default function ConnectorPicker({ value, onChange, signal, title, className, emptyLabel = "(unset)", onClear, "data-testid": testId }: Props) {
  const triggerRef = useRef<HTMLButtonElement>(null);
  /** The search text the list opens with; null while it is closed. */
  const [openWith, setOpenWith] = useState<string | null>(null);
  const label = value ? connectorLabel(value) : emptyLabel;

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.ctrlKey || e.metaKey || e.altKey || e.nativeEvent.isComposing) return;
    // Enter and Space reach the button as a click.
    const typed = e.key.length === 1 && e.key !== " ";
    if (!typed && e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    e.stopPropagation();
    setOpenWith(typed ? e.key : "");
  };

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className={`flex items-center gap-1 text-left ${className}`}
        title={`${title}: ${label}`}
        aria-label={`${title}: ${label}`}
        aria-haspopup="listbox"
        aria-expanded={openWith !== null}
        onClick={() => setOpenWith("")}
        onKeyDown={onKeyDown}
        data-testid={testId}
      >
        <span className="flex-1 min-w-0 truncate">{label}</span>
        <svg viewBox="0 0 16 16" className="w-2.5 h-2.5 shrink-0" fill="none" stroke="currentColor" strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <path d="M3 6l5 5 5-5" />
        </svg>
      </button>
      {openWith !== null && (
        <PickerPanel
          trigger={triggerRef}
          initialQuery={openWith}
          value={value}
          signal={signal}
          title={title}
          emptyLabel={onClear && emptyLabel}
          onClose={() => {
            triggerRef.current?.focus({ preventScroll: true });
            setOpenWith(null);
          }}
          onPick={(id, query) => {
            if (id === NEW_TYPE_VALUE) openTypeDialog({ kind: "connector", initialLabel: query.trim() || undefined, onDone: onChange });
            else if (id === "") onClear?.();
            else if (id !== value) onChange(id);
          }}
        />
      )}
    </>
  );
}

/** Below the button when there is room, otherwise on whichever side has more, and always
 *  inside the window. Above the button the height is fixed, so the search box doesn't move
 *  as the results shrink. */
function panelBox(trigger: HTMLElement | null) {
  const r = trigger?.getBoundingClientRect() ?? new DOMRect();
  const below = window.innerHeight - r.bottom - MARGIN;
  const above = r.top - MARGIN;
  const under = below >= PANEL_HEIGHT || below >= above;
  const height = Math.min(PANEL_HEIGHT, under ? below : above);
  const width = Math.min(PANEL_WIDTH, window.innerWidth - 2 * MARGIN);
  return {
    top: under ? r.bottom + 2 : r.top - 2 - height,
    left: Math.max(MARGIN, Math.min(r.left, window.innerWidth - MARGIN - width)),
    width,
    ...(under ? { maxHeight: height } : { height }),
  };
}

function PickerPanel({ trigger, initialQuery, value, signal, title, emptyLabel, onClose, onPick }: {
  trigger: React.RefObject<HTMLButtonElement | null>;
  initialQuery: string;
  value: ConnectorType | undefined;
  signal: SignalType | undefined;
  title: string;
  emptyLabel: string | undefined;
  /** Closes the list and puts focus back on the button. */
  onClose: () => void;
  onPick: (id: string, query: string) => void;
}) {
  useTypeRegistryVersion(); // the list includes community and user types
  const listId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  /** The mouse button went down outside the panel; a drag that only ends there keeps it open. */
  const pressedOutside = useRef(false);
  const [box, setBox] = useState<ReturnType<typeof panelBox> | null>(null);
  const [query, setQuery] = useState(initialQuery);
  /** The option the arrow keys or pointer last reached; null for the default one. */
  const [moved, setMoved] = useState<string | null>(null);

  const searching = isConnectorQuery(query);
  const results = searching ? searchConnectors(query, signal, value) : [];
  const sections = searching ? [] : connectorSections(signal, value);
  const options: string[] = [
    ...(!searching && emptyLabel ? [""] : []),
    ...(searching ? results : sections.flatMap((s) => s.ids)),
    NEW_TYPE_VALUE,
  ];
  // Searching starts on the best match (on nothing when there is none, so Enter can't
  // open the new-type dialog by accident); the full list starts on the current connector.
  const start = searching ? results[0] : (value ?? options[0]);
  const active = moved !== null && options.includes(moved) ? moved : start;
  const optionId = (id: string) => `${listId}-${id || "unset"}`;

  useLayoutEffect(() => {
    const place = () => setBox(panelBox(trigger.current));
    place();
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, [trigger]);

  const placed = box !== null;
  useEffect(() => {
    if (placed) inputRef.current?.focus({ preventScroll: true });
  }, [placed]);

  // Keep the active option in view; at the top of the list, its heading too.
  const activeIndex = active === undefined ? -1 : options.indexOf(active);
  useLayoutEffect(() => {
    const list = listRef.current;
    if (!list || !placed) return;
    if (activeIndex <= 0) list.scrollTop = 0;
    else list.querySelector('[data-active="true"]')?.scrollIntoView({ block: "nearest" });
  }, [activeIndex, placed, query]);

  const pick = (id: string) => {
    onClose();
    onPick(id, query);
  };

  const move = (by: number) =>
    setMoved(options[Math.max(0, Math.min(options.length - 1, activeIndex + by))]);

  const onKeyDown = (e: KeyboardEvent) => {
    e.stopPropagation(); // the device editor and the canvas have their own shortcuts
    if (e.nativeEvent.isComposing) return;
    switch (e.key) {
      case "ArrowDown": move(1); break;
      case "ArrowUp": move(-1); break;
      case "PageDown": move(PAGE); break;
      case "PageUp": move(-PAGE); break;
      case "Enter":
        if (active !== undefined) pick(active);
        break;
      case "Escape": onClose(); break;
      // Focus goes back to the button first, so the browser tabs on from there.
      case "Tab": onClose(); return;
      default: return;
    }
    e.preventDefault();
  };

  const option = (id: string, children: ReactNode, extra = "") => (
    <div
      key={id}
      id={optionId(id)}
      role="option"
      aria-selected={id === (value ?? "")}
      data-active={id === active}
      data-connector={id}
      className={`px-2 py-1 flex items-center gap-2 cursor-pointer text-[var(--color-text-heading)] ${
        id === active ? "bg-[var(--color-surface-hover)] outline outline-1 -outline-offset-1 outline-blue-500" : ""
      } ${extra}`}
      // The browser also sends a move when the list changes under a resting pointer; that
      // mustn't take over from the best match while typing.
      onMouseMove={(e) => { if (id !== active && (e.movementX || e.movementY)) setMoved(id); }}
      onClick={() => pick(id)}
    >
      {children}
    </div>
  );

  const connectorOption = (id: ConnectorType, note?: string) =>
    option(
      id,
      <>
        <span className="flex-1 min-w-0 truncate" title={connectorLabel(id)}>{connectorLabel(id)}</span>
        {note && <span className="shrink-0 text-[10px] text-[var(--color-text-muted)]">{note}</span>}
        {id === value && <span aria-hidden className="shrink-0 text-blue-600">✓</span>}
      </>,
    );
  const noteFor = (id: ConnectorType) => (signal && id === defaultConnector(signal) ? "default" : undefined);

  // The backdrop takes the click that closes the list, so it can't also close the editor
  // or press what is underneath. `data-editor-layer` keeps Esc and Ctrl+Z from the editor.
  return createPortal(
    <div
      data-editor-layer
      data-connector-picker
      className="fixed inset-0 z-[10000]"
      onMouseDown={(e) => {
        e.stopPropagation();
        pressedOutside.current = e.target === e.currentTarget;
        if (e.target !== inputRef.current) e.preventDefault(); // typing focus stays put
      }}
      onClick={(e) => {
        e.stopPropagation();
        if (e.target === e.currentTarget && pressedOutside.current) onClose();
      }}
      onKeyDown={onKeyDown}
    >
      {box && (
        <div
          className="fixed flex flex-col bg-[var(--color-surface)] border border-[var(--color-border)] rounded shadow-xl text-xs overflow-hidden"
          style={box}
        >
          <input
            ref={inputRef}
            type="text"
            role="combobox"
            aria-label={`Search: ${title}`}
            aria-expanded
            aria-controls={listId}
            aria-autocomplete="list"
            aria-activedescendant={active === undefined ? undefined : optionId(active)}
            autoComplete="off"
            spellCheck={false}
            className="shrink-0 bg-[var(--color-surface)] border-b border-[var(--color-border)] px-2 py-1.5 text-xs text-[var(--color-text-heading)] outline-none placeholder:text-[var(--color-text-muted)]"
            placeholder="Search connectors…"
            value={query}
            onChange={(e) => { setQuery(e.target.value); setMoved(null); }}
          />
          <div role="status" className={searching && results.length === 0 ? "shrink-0 px-2 py-2 text-[var(--color-text-muted)]" : "sr-only"}>
            {searching && (results.length === 0 ? "No matching connector" : `${results.length} found`)}
          </div>
          <div ref={listRef} id={listId} role="listbox" aria-label={title} tabIndex={-1} className="min-h-0 overflow-y-auto pb-1 outline-none">
            {!searching && emptyLabel && option("", emptyLabel)}
            {searching && results.map((id) => connectorOption(id, connectorGroup(id)))}
            {sections.map((s, i) => (
              <div key={s.heading} role="group" aria-labelledby={`${listId}-h${i}`}>
                <div id={`${listId}-h${i}`} className="px-2 pt-2 pb-0.5 text-[10px] uppercase tracking-wider text-[var(--color-text-muted)]">
                  {s.heading}
                </div>
                {s.ids.map((id) => connectorOption(id, noteFor(id)))}
              </div>
            ))}
            {option(NEW_TYPE_VALUE, NEW_TYPE_OPTION_LABEL.connector, "mt-1 border-t border-[var(--color-border)]")}
          </div>
        </div>
      )}
    </div>,
    document.body,
  );
}
