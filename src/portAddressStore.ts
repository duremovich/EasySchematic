import { create } from "zustand";
import type { PlacedAddress } from "./portAddressLabel";

/** The port address plan (#494) as the canvas shows it now, kept by PortAddressLayer and empty
 *  while the option is off. Each cable's label spots are held as JSON so that a cable redraws
 *  only when its own spots change. */
export const usePortAddressPlan = create<{ addresses: PlacedAddress[]; cables: Record<string, string> }>(() => ({
  addresses: [],
  cables: {},
}));
