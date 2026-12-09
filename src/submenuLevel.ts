/** Bookkeeping shared by nested MenuSubmenu flyouts: which flyout is open at each
 *  level, which side a level's flyouts open on, and hold-open requests from controls
 *  inside a flyout. */
import { createContext, useContext } from "react";
import type { FlyoutSide } from "./contextMenuPlacement";

export interface SubmenuHandle {
  close: () => void;
}

/** One level of flyouts: the one submenu open at that level, so opening a sibling
 *  closes it, and the side the flyout holding the level opened on, which nested
 *  flyouts prefer. Each flyout gives its children a level of their own, so a nested
 *  flyout (Connection ▸ Line Style ▸) opens without closing the one it lives in.
 *  A level can also be held open by a control inside it (see useSubmenuHold); a hold
 *  propagates to every enclosing level, so the whole chain of flyouts stays put. */
export class SubmenuLevel {
  private active: SubmenuHandle | null = null;
  private holds = 0;
  side: FlyoutSide = "right";

  private readonly parent: SubmenuLevel | null;

  constructor(parent: SubmenuLevel | null = null) {
    this.parent = parent;
  }

  get held() {
    return this.holds > 0;
  }

  holdOpen() {
    this.holds++;
    this.parent?.holdOpen();
  }

  releaseHold() {
    if (this.holds > 0) this.holds--;
    this.parent?.releaseHold();
  }

  /** True when nothing else at this level is open. */
  isFree(h: SubmenuHandle) {
    return !this.active || this.active === h;
  }

  claim(h: SubmenuHandle) {
    if (this.active && this.active !== h) this.active.close();
    this.active = h;
  }

  release(h: SubmenuHandle) {
    if (this.active === h) this.active = null;
  }

  openedOn(side: FlyoutSide) {
    this.side = side;
  }
}

export const SubmenuLevelContext = createContext(new SubmenuLevel());

/** For a control inside a flyout that takes the pointer elsewhere while in use (a
 *  native colour picker): `holdOpen()` keeps every flyout it sits in from closing
 *  on hover-out until the matching `releaseHold()`. Escape and outside presses still close. */
export function useSubmenuHold(): Pick<SubmenuLevel, "holdOpen" | "releaseHold"> {
  return useContext(SubmenuLevelContext);
}
