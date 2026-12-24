import { useState, type ReactNode, type SelectHTMLAttributes } from "react";
import { flushSync } from "react-dom";

/**
 * A `<select>` that holds only its current option until the pointer or keyboard reaches it.
 *
 * The device editor shows a signal picker on every port, each listing 70 or more choices.
 * Built up front, those and the connector lists were some 30,000 `<option>` elements on a
 * 160-port device, and most of the time it took to open the editor. The full list is built
 * on hover, press or focus — flushed before the browser opens the dropdown.
 *
 * A select is as wide as its widest option, so give it a width that doesn't depend on them.
 */
export default function LazySelect({
  selectedLabel,
  options,
  value,
  ...props
}: Omit<SelectHTMLAttributes<HTMLSelectElement>, "value" | "children"> & {
  value: string;
  /** Text of the current option, shown while the list isn't built. */
  selectedLabel: ReactNode;
  /** The full list, which must include `value`. */
  options: () => ReactNode;
}) {
  const [armed, setArmed] = useState(false);
  const arm = () => {
    if (!armed) flushSync(() => setArmed(true));
  };
  return (
    <select {...props} value={value} onPointerEnter={arm} onPointerDown={arm} onFocus={arm}>
      {armed ? options() : <option value={value}>{selectedLabel}</option>}
    </select>
  );
}
