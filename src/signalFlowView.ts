import { create } from "zustand";
import type { SignalFlow } from "./signalFlow";

/**
 * View ▸ Show Signal Flow: whether it is on, and the direction to draw on each connection.
 *
 * Kept out of the schematic store on purpose: it is a way of looking at the schematic, not
 * part of it, so it is never saved, undone or marked as a change.
 */
interface SignalFlowViewState {
  on: boolean;
  /** Edge id → direction. Empty while off and during an export. */
  flow: ReadonlyMap<string, SignalFlow>;
}

export const useSignalFlowView = create<SignalFlowViewState>(() => ({ on: false, flow: new Map() }));

export function toggleSignalFlow(): void {
  useSignalFlowView.setState((s) => ({ on: !s.on, flow: new Map() }));
}
