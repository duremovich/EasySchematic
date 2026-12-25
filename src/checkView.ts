import { create } from "zustand";

/** View ▸ Check Schematic: whether the Check panel is open. Not part of the schematic, so
 *  it is never saved or undone. */
export const useCheckView = create<{ open: boolean }>(() => ({ open: false }));

export function toggleCheckPanel(): void {
  useCheckView.setState((s) => ({ open: !s.open }));
}
