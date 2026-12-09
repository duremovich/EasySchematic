/**
 * #442 — every `defaultCardId` in the bundled library (chassis slots and the sub-slots of
 * expansion cards) must name a card that exists and fits the slot's family.
 */
import { describe, it, expect } from "vitest";
import { DEVICE_TEMPLATES, CARD_TEMPLATES } from "../deviceLibrary";
import type { DeviceTemplate, SlotDefinition } from "../types";

const all: DeviceTemplate[] = [...DEVICE_TEMPLATES, ...CARD_TEMPLATES];
const byId = new Map(all.map((t) => [t.id, t]));

function slotRefs(): Array<{ owner: string; slot: SlotDefinition }> {
  return all.flatMap((t) => (t.slots ?? []).map((slot) => ({ owner: t.label, slot })));
}

describe("bundled library default cards (#442)", () => {
  it("every defaultCardId resolves to an existing card", () => {
    const dangling = slotRefs()
      .filter(({ slot }) => slot.defaultCardId && !byId.has(slot.defaultCardId))
      .map(({ owner, slot }) => `${owner} / ${slot.id} -> ${slot.defaultCardId}`);
    expect(dangling).toEqual([]);
  });

  it("every default card is an expansion card of the slot's family", () => {
    const mismatched = slotRefs()
      .filter(({ slot }) => slot.defaultCardId && byId.has(slot.defaultCardId))
      .filter(({ slot }) => {
        const card = byId.get(slot.defaultCardId!)!;
        return card.deviceType !== "expansion-card" || card.slotFamily !== slot.slotFamily;
      })
      .map(({ owner, slot }) => `${owner} / ${slot.id} (${slot.slotFamily}) -> ${slot.defaultCardId}`);
    expect(mismatched).toEqual([]);
  });

  it("card ids are unique", () => {
    expect(byId.size).toBe(all.length);
  });
});
