/**
 * A* orthogonal edge routing on an integer grid.
 * Pure algorithm — no React dependencies.
 *
 * All internal computation uses integer grid coordinates where each cell = 20×20 pixels.
 * Conversion to/from pixel coordinates happens only at the entry/exit boundaries.
 *
 * Key design decisions:
 *  - Direction-aware A* state: (x, y, dir) prevents the closed set from
 *    rejecting better arrivals from a different direction.
 *  - Must arrive at goal horizontally (R2) — vertical arrivals rejected.
 */

// ---------- Types ----------

/** Pixel-coordinate rectangle (used at the boundary for obstacle input). */
export interface Rect {
  left: number;
  top: number;
  right: number;
  bottom: number;
  nodeId?: string;
}

/** Integer grid-coordinate rectangle. All fields are grid cell indices. */
export interface GridRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
  nodeId?: string;
}

export interface Point {
  x: number;
  y: number;
}

export interface PenaltyZone {
  axis: "h" | "v";
  coordinate: number;  // grid coordinate (col for vertical, row for horizontal); may be
                       // a half-cell (X.5) for half-pitch comb ribbon lanes
  rangeMin: number;     // start of segment (grid coord)
  rangeMax: number;     // end of segment (grid coord)
  signalType?: string;
  /** Overlap-penalty multiplier. Half-pitch ribbon lanes use >1 so that sitting half a
   *  cell (10px) away still costs like a full overlap — strangers stay a cell away. */
  weight?: number;
}

// ---------- Constants ----------

/**
 * Default grid cell size in pixels. All grid coordinates are multiples of the ACTIVE cell size.
 * The active size is overridable per routing run via `__routingParams.CELL_SIZE` (see `cellSize`),
 * which the portfolio uses as a search axis: a finer grid gives the column allocator more distinct
 * lanes in a tight band, which measurably cuts weaving on dense schematics — at the cost of more A*
 * cells (slower) and, below the port pitch, corridors that read as shared verticals (the failed
 * CELL_SIZE=10 experiment). 16 since schema v41: matches GRID_SIZE and the 16px port row pitch —
 * the routing grid and the port grid must agree or every endpoint picks up a sub-cell jog.
 */
export const CELL_SIZE = 16;

/**
 * Active grid cell size for the current routing run. Reads `__routingParams.CELL_SIZE` (the same
 * live-override channel ROUTING_PARAMS uses) and falls back to the default. Must stay constant for
 * the duration of one `routeAllEdges` call — callers set `__routingParams` before routing and clear
 * it after, so px2g/g2px round-trip consistently within a run (a determinism prerequisite).
 */
export const cellSize = (): number => {
  const o = (globalThis as unknown as Record<string, unknown>).__routingParams as Record<string, number> | undefined;
  const v = o?.CELL_SIZE;
  return typeof v === "number" && v > 0 ? v : CELL_SIZE;
};

/** Convert pixel coordinate to grid coordinate. */
export const px2g = (px: number) => Math.round(px / cellSize());
/** Convert grid coordinate to pixel coordinate. */
export const g2px = (g: number) => g * cellSize();

/** Default routing parameters. Values are in GRID CELLS unless noted. */
export const ROUTING_DEFAULTS = {
  TURN_PENALTY: 7,        // cost per 90° turn (in grid-cell units)
  SEPARATION_PX: 1,       // overlap penalty zone width (grid cells)
  CROSS_TYPE_SEPARATION: 0,
  OVERLAP_PENALTY: 20,    // full cost for overlapping an existing edge corridor
  SAME_SIGNAL_GAP: 0,
  CROSSING_PENALTY: 12,
  NESTING_BIAS: 0,         // disabled — needs topology-aware direction, revisiting later
  EARLY_TURN_BIAS: 0,
  PAD: 1,                 // 1 grid cell rim around devices
  GAP: 0,
  ESCAPE_MARGIN: 2,       // grid cells of margin beyond bounding box
  STUB: 1,                // 1 grid cell horizontal exit from port
};

/** Tunable routing parameters. Live-overridable via window.__routingParams for debug tuning. */
export const ROUTING_PARAMS: typeof ROUTING_DEFAULTS = new Proxy(ROUTING_DEFAULTS, {
  get(target, prop) {
    const overrides = (globalThis as unknown as Record<string, unknown>).__routingParams as Record<string, number> | undefined;
    if (overrides && prop in overrides) return overrides[prop as string];
    return target[prop as keyof typeof target];
  },
}) as typeof ROUTING_DEFAULTS;

// ---------- Deterministic work budget ----------
// Replaces a wall-clock time budget (Date.now()), which made routing nondeterministic under load —
// edges past the cutoff fell back to L-shapes, so the SAME input could route differently run-to-run.
// A* instead counts node expansions and bails when the cumulative count for the current
// routeAllEdges run exceeds the cap. Expansions are a pure function of geometry + params, so routing
// is reproducible (a prerequisite for caching candidate scores and comparing portfolio runs).
let _astarOps = 0;
let _astarOpsCap = Infinity;
/** Reset the per-run A* expansion counter and set the cap. Call once at the start of a routing run. */
export function beginRoutingBudget(cap = Infinity): void {
  _astarOps = 0;
  _astarOpsCap = cap;
}
/** True once this run's cumulative A* expansions have reached the cap. Deterministic. */
export function routingBudgetExceeded(): boolean {
  return _astarOps >= _astarOpsCap;
}
/** Total A* expansions consumed this run (for calibration / telemetry). */
export function routingOpsUsed(): number {
  return _astarOps;
}

const CORNER_RADIUS = 8;
export const ARC_R = 6;
export const GAP_HALF = 3;
const PENALTY_BUCKET = 10; // Penalty zones count within blocks of this many grid cells

// ---------- Obstacles ----------

/** Build obstacle rects from nodes. Returns pixel-coordinate rects (converted to grid later). */
export function buildObstacles(
  nodes: readonly { id: string; position: { x: number; y: number }; parentId?: string; measured?: { width?: number; height?: number }; type?: string }[],
  excludeIds: string[],
  getAbsPos: (node: typeof nodes[number]) => { x: number; y: number },
): { rects: Rect[] } {
  const rects: Rect[] = [];
  const pad = ROUTING_PARAMS.PAD * cellSize(); // PAD is in grid cells
  for (const n of nodes) {
    if (
      n.type === "room" ||
      n.type === "note" ||
      n.type === "image" ||
      n.type === "stub-label" ||
      n.type === "waypoint" ||
      n.type === "bundle-junction"
    ) continue;
    if (excludeIds.length > 0 && excludeIds.includes(n.id)) continue;
    const pos = getAbsPos(n);
    const w = n.measured?.width ?? 144;
    const h = n.measured?.height ?? 48;
    rects.push({
      left: pos.x - pad,
      top: pos.y - pad,
      right: pos.x + w + pad,
      bottom: pos.y + h + pad,
      nodeId: n.id,
    });
  }
  return { rects };
}

/** Convert pixel-coordinate obstacle rects to grid-coordinate rects. */
export function pixelRectsToGrid(rects: Rect[]): GridRect[] {
  const cs = cellSize();
  return rects.map((r) => ({
    left: Math.floor(r.left / cs),
    top: Math.floor(r.top / cs),
    right: Math.ceil(r.right / cs),
    bottom: Math.ceil(r.bottom / cs),
    nodeId: r.nodeId,
  }));
}

// ---------- Integer Grid ----------

export interface IntGrid {
  cols: number;
  rows: number;
  originX: number; // grid X of column 0 (so pixel X = (originX + col) * CELL_SIZE)
  originY: number; // grid Y of row 0
  blocked: Uint8Array; // flat: blocked[col * rows + row], 1=blocked 0=free
}

export function buildGrid(
  srcGX: number, srcGY: number,
  tgtGX: number, tgtGY: number,
  gridRects: GridRect[],
  forceOpen?: { gx: number; gy: number }[],
): IntGrid {
  // Bounding box in grid coordinates
  let minGX = Math.min(srcGX, tgtGX);
  let maxGX = Math.max(srcGX, tgtGX);
  let minGY = Math.min(srcGY, tgtGY);
  let maxGY = Math.max(srcGY, tgtGY);
  for (const r of gridRects) {
    minGX = Math.min(minGX, r.left);
    maxGX = Math.max(maxGX, r.right);
    minGY = Math.min(minGY, r.top);
    maxGY = Math.max(maxGY, r.bottom);
  }
  // Escape margin
  const margin = ROUTING_PARAMS.ESCAPE_MARGIN;
  minGX -= margin;
  maxGX += margin;
  minGY -= margin;
  maxGY += margin;

  const cols = maxGX - minGX + 1;
  const rows = maxGY - minGY + 1;

  // Build blocked grid — flat Uint8Array for single allocation + cache locality
  const blocked = new Uint8Array(cols * rows);

  for (const r of gridRects) {
    const cl = Math.max(0, r.left - minGX);
    const cr = Math.min(cols - 1, r.right - minGX);
    const rt = Math.max(0, r.top - minGY);
    const rb = Math.min(rows - 1, r.bottom - minGY);
    for (let c = cl; c <= cr; c++) {
      const base = c * rows;
      for (let row = rt; row <= rb; row++) {
        blocked[base + row] = 1;
      }
    }
  }

  // Force-unblock specific cells (source, target, stub endpoints)
  if (forceOpen) {
    for (const pt of forceOpen) {
      const c = pt.gx - minGX;
      const r = pt.gy - minGY;
      if (c >= 0 && c < cols && r >= 0 && r < rows) {
        blocked[c * rows + r] = 0;
      }
    }
  }

  return { cols, rows, originX: minGX, originY: minGY, blocked };
}

/** Build a single global grid covering all obstacles and edge endpoints.
 *  Shared across all A* calls — avoids per-edge grid allocation + obstacle marking. */
export function buildGlobalGrid(
  gridRects: GridRect[],
  endpointGXs: number[],
  endpointGYs: number[],
): IntGrid {
  const margin = ROUTING_PARAMS.ESCAPE_MARGIN;

  let minGX = Infinity, maxGX = -Infinity;
  let minGY = Infinity, maxGY = -Infinity;
  for (const r of gridRects) {
    if (r.left < minGX) minGX = r.left;
    if (r.right > maxGX) maxGX = r.right;
    if (r.top < minGY) minGY = r.top;
    if (r.bottom > maxGY) maxGY = r.bottom;
  }
  for (let i = 0; i < endpointGXs.length; i++) {
    const gx = endpointGXs[i], gy = endpointGYs[i];
    if (gx < minGX) minGX = gx;
    if (gx > maxGX) maxGX = gx;
    if (gy < minGY) minGY = gy;
    if (gy > maxGY) maxGY = gy;
  }

  minGX -= margin + 2;
  maxGX += margin + 2;
  minGY -= margin + 2;
  maxGY += margin + 2;

  const cols = maxGX - minGX + 1;
  const rows = maxGY - minGY + 1;
  const blocked = new Uint8Array(cols * rows);

  for (const r of gridRects) {
    const cl = Math.max(0, r.left - minGX);
    const cr = Math.min(cols - 1, r.right - minGX);
    const rt = Math.max(0, r.top - minGY);
    const rb = Math.min(rows - 1, r.bottom - minGY);
    for (let c = cl; c <= cr; c++) {
      const base = c * rows;
      for (let row = rt; row <= rb; row++) {
        blocked[base + row] = 1;
      }
    }
  }

  return { cols, rows, originX: minGX, originY: minGY, blocked };
}

// ---------- A* ----------

const DX = [1, 0, -1, 0];
const DY = [0, 1, 0, -1];

/** Min-heap for the A* open set, in flat arrays that are kept between searches. Ties on `f` leave
 *  in the order the sift steps below give, and drawn routes depend on that order. */
class OpenSet {
  private f = new Float64Array(4096);
  private g = new Float64Array(4096);
  private key = new Int32Array(4096);
  length = 0;
  /** The entry the last pop() took out. */
  poppedKey = -1;
  poppedG = 0;

  clear() {
    this.length = 0;
  }

  push(key: number, g: number, f: number) {
    if (this.length === this.f.length) this._grow();
    const { f: fs, g: gs, key: ks } = this;
    let i = this.length++;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (f >= fs[parent]) break;
      fs[i] = fs[parent]; gs[i] = gs[parent]; ks[i] = ks[parent];
      i = parent;
    }
    fs[i] = f; gs[i] = g; ks[i] = key;
  }

  pop() {
    const { f: fs, g: gs, key: ks } = this;
    this.poppedKey = ks[0];
    this.poppedG = gs[0];
    const n = --this.length;
    if (n === 0) return;
    const f = fs[n], g = gs[n], key = ks[n];
    let i = 0;
    while (true) {
      let smallest = i;
      let least = f;
      const left = 2 * i + 1;
      const right = left + 1;
      if (left < n && fs[left] < least) { smallest = left; least = fs[left]; }
      if (right < n && fs[right] < least) smallest = right;
      if (smallest === i) break;
      fs[i] = fs[smallest]; gs[i] = gs[smallest]; ks[i] = ks[smallest];
      i = smallest;
    }
    fs[i] = f; gs[i] = g; ks[i] = key;
  }

  private _grow() {
    const size = this.f.length * 2;
    const f = new Float64Array(size); f.set(this.f); this.f = f;
    const g = new Float64Array(size); g.set(this.g); this.g = g;
    const key = new Int32Array(size); key.set(this.key); this.key = key;
  }
}

const open = new OpenSet();

// Per-state search arrays, kept between searches. A state's entry counts only while its stamp is
// the current search's, so nothing has to be cleared.
let searchId = 0;
let bestG = new Float64Array(0);
let parentKey = new Int32Array(0);
let seenIn = new Uint32Array(0);
let closedIn = new Uint32Array(0);

function beginSearch(stateCount: number): number {
  if (bestG.length < stateCount) {
    bestG = new Float64Array(stateCount);
    parentKey = new Int32Array(stateCount);
    seenIn = new Uint32Array(stateCount);
    closedIn = new Uint32Array(stateCount);
    searchId = 0;
  } else if (searchId === 0xffffffff) {
    seenIn.fill(0);
    closedIn.fill(0);
    searchId = 0;
  }
  return ++searchId;
}

/** A* pathfinding on an integer grid. All coordinates are grid cell indices. */
export function astarOrthogonal(
  grid: IntGrid,
  startCol: number, startRow: number,
  endCol: number, endRow: number,
  penalties?: PenaltyZone[],
  freeStartDir?: boolean,
  freeEndDir?: boolean,
  excludeStartDir?: number,
  excludeEndDir?: number,
  sourceExitsRight?: boolean,
  penaltySpatialIndex?: PenaltySpatialIndex,
): { path: { gx: number; gy: number }[]; arrivalDir: number } | null {
  const { cols, rows, originX, originY, blocked } = grid;

  // Cache routing params into locals — avoids Proxy trap overhead in hot loop
  const TURN_PENALTY = ROUTING_PARAMS.TURN_PENALTY;
  const NESTING_BIAS = ROUTING_PARAMS.NESTING_BIAS;

  // Convert grid-absolute coords to grid-local indices
  const sci = startCol - originX;
  const sri = startRow - originY;
  const eci = endCol - originX;
  const eri = endRow - originY;

  if (sci < 0 || sci >= cols || sri < 0 || sri >= rows) return null;
  if (eci < 0 || eci >= cols || eri < 0 || eri >= rows) return null;
  if (blocked[sci * rows + sri] || blocked[eci * rows + eri]) return null;

  // What the penalty zones add to a step into each cell, per direction
  let field: StepCosts | null = null;
  if (penaltySpatialIndex) {
    if (penaltySpatialIndex.zones.length > 0) field = indexedStepCosts(penaltySpatialIndex, grid);
  } else if (penalties && penalties.length > 0) {
    field = localStepCosts(penalties, grid);
  }
  const stepCost = field?.cost;
  const fieldRows = field?.rows ?? 0;
  const fieldBase = field ? (originX - field.originX) * fieldRows + (originY - field.originY) : 0;

  const NUM_DIRS = 4;
  const stateCount = cols * rows * NUM_DIRS;

  const search = beginSearch(stateCount);

  const heuristic = (ci: number, ri: number, dir: number) => {
    const dc = Math.abs(ci - eci);
    const dr = Math.abs(ri - eri);
    let h = dc + dr;
    if (dc > 0 && dr > 0) h += TURN_PENALTY;
    if (dc > 0 && dr === 0 && dir !== 0 && dir !== 2 && dir >= 0) h += TURN_PENALTY;
    if (dr > 0 && dc === 0 && dir !== 1 && dir !== 3 && dir >= 0) h += TURN_PENALTY;
    if (!freeEndDir && dc === 0 && dr === 0 && (dir === 1 || dir === 3)) h += TURN_PENALTY;
    return h;
  };

  open.clear();

  if (freeStartDir) {
    const UTURN_COST = TURN_PENALTY * 10;
    for (let d = 0; d < NUM_DIRS; d++) {
      const g = d === excludeStartDir ? UTURN_COST : 0;
      const sk = (sci * rows + sri) * NUM_DIRS + d;
      seenIn[sk] = search;
      bestG[sk] = g;
      parentKey[sk] = -1;
      open.push(sk, g, g + heuristic(sci, sri, d));
    }
  } else {
    const startDir = (sourceExitsRight ?? true) ? 0 : 2;
    const sk = (sci * rows + sri) * NUM_DIRS + startDir;
    seenIn[sk] = search;
    bestG[sk] = 0;
    parentKey[sk] = -1;
    open.push(sk, 0, heuristic(sci, sri, startDir));
  }

  while (open.length > 0) {
    open.pop();
    // Deterministic work budget: count every expansion; bail (→ caller falls back) once over cap.
    if (++_astarOps >= _astarOpsCap) return null;
    const ck = open.poppedKey;
    const cg = open.poppedG;
    const dir = ck % NUM_DIRS;
    const cell = (ck - dir) / NUM_DIRS;
    const yi = cell % rows;
    const xi = (cell - yi) / rows;

    if (xi === eci && yi === eri) {
      const dirOk = (freeEndDir || dir === 0 || dir === 2)
        && dir !== excludeEndDir;
      if (dirOk) {
        // Reconstruct path from flat parentKey array
        const path: { gx: number; gy: number }[] = [];
        let key = ck;
        while (key >= 0) {
          const d = key % NUM_DIRS;
          const posKey = (key - d) / NUM_DIRS;
          const row = posKey % rows;
          const col = (posKey - row) / rows;
          path.push({ gx: col + originX, gy: row + originY });
          key = parentKey[key];
        }
        path.reverse();
        return { path, arrivalDir: dir };
      }
    }

    if (closedIn[ck] === search) continue;
    closedIn[ck] = search;

    for (let d = 0; d < 4; d++) {
      const nci = xi + DX[d];
      const nri = yi + DY[d];
      if (nci < 0 || nci >= cols || nri < 0 || nri >= rows) continue;
      if (blocked[nci * rows + nri]) continue;

      const nk = (nci * rows + nri) * NUM_DIRS + d;
      if (closedIn[nk] === search) continue;

      // Distance is always 1 (one grid cell step)
      let g = cg + 1;

      // Turn penalty with nesting bias
      if (d !== dir) {
        const isUturn = d === ((dir + 2) % 4);
        let turnCost = isUturn ? TURN_PENALTY * 5 : TURN_PENALTY;
        const hSpan = Math.abs(eci - sci);
        if (hSpan > 0 && NESTING_BIAS > 0) {
          const progress = Math.abs(nci - sci) / hSpan;
          const vSpan = Math.abs(endRow - startRow);
          turnCost -= NESTING_BIAS * vSpan * progress;
        }
        g += turnCost;
      }

      if (stepCost) g += stepCost[(fieldBase + nci * fieldRows + nri) * NUM_DIRS + d];

      if (seenIn[nk] === search && g >= bestG[nk]) continue;
      seenIn[nk] = search;
      bestG[nk] = g;
      parentKey[nk] = ck;

      open.push(nk, g, g + heuristic(nci, nri, d));
    }
  }

  return null;
}

// ---------- Penalty step costs ----------

/** What the penalty zones add to a step into each cell: `cost[(col * rows + row) * 4 + direction]`. */
interface StepCosts {
  originX: number;
  originY: number;
  cols: number;
  rows: number;
  cost: Float64Array;
}

/** The penalty zones routed so far, with their step costs filled in as zones are added. */
export interface PenaltySpatialIndex {
  zones: PenaltyZone[];
  costs: StepCosts | null;
  /** How many of `zones` are in `costs`. */
  counted: number;
}

/** Create a new empty penalty index. */
export function createPenaltySpatialIndex(): PenaltySpatialIndex {
  return { zones: [], costs: null, counted: 0 };
}

/** Grow the index to cover any newly appended penalty zones. */
export function growPenaltyIndex(
  index: PenaltySpatialIndex,
  allZones: PenaltyZone[],
): void {
  for (let i = index.zones.length; i < allZones.length; i++) index.zones.push(allZones[i]);
}

/** Room around the first grid asked for, so slightly larger ones don't start the costs again. */
const FIELD_MARGIN = 16;

function indexedStepCosts(index: PenaltySpatialIndex, grid: IntGrid): StepCosts {
  let c = index.costs;
  if (!c || grid.originX < c.originX || grid.originY < c.originY
    || grid.originX + grid.cols > c.originX + c.cols || grid.originY + grid.rows > c.originY + c.rows) {
    const originX = Math.min(grid.originX - FIELD_MARGIN, c?.originX ?? Infinity);
    const originY = Math.min(grid.originY - FIELD_MARGIN, c?.originY ?? Infinity);
    const cols = Math.max(grid.originX + grid.cols + FIELD_MARGIN, c ? c.originX + c.cols : -Infinity) - originX;
    const rows = Math.max(grid.originY + grid.rows + FIELD_MARGIN, c ? c.originY + c.rows : -Infinity) - originY;
    c = { originX, originY, cols, rows, cost: new Float64Array(cols * rows * 4) };
    index.costs = c;
    index.counted = 0;
  }
  addStepCosts(c, index.zones, index.counted);
  index.counted = index.zones.length;
  return c;
}

let localCost = new Float64Array(0);

/** Step costs for one search with its own zones. Valid until the next call. */
function localStepCosts(zones: PenaltyZone[], grid: IntGrid): StepCosts {
  const { originX, originY, cols, rows } = grid;
  const size = cols * rows * 4;
  if (localCost.length < size) localCost = new Float64Array(size);
  else localCost.fill(0, 0, size);
  const c = { originX, originY, cols, rows, cost: localCost };
  addStepCosts(c, zones, 0);
  return c;
}

/** Add zones[from…] to the step costs. A step running along a zone's line pays for the overlap; a
 *  step that touches the line crosswise pays for the crossing. */
function addStepCosts(c: StepCosts, zones: PenaltyZone[], from: number): void {
  const sep = ROUTING_PARAMS.SEPARATION_PX;
  const overlapPenalty = ROUTING_PARAMS.OVERLAP_PENALTY;
  const crossingPenalty = Math.max(0, ROUTING_PARAMS.CROSSING_PENALTY);
  const reach = Math.max(1, sep);
  const bucket = (v: number) => Math.floor(v / PENALTY_BUCKET);
  for (let i = from; i < zones.length; i++) {
    const { axis, coordinate, rangeMin, rangeMax, weight } = zones[i];
    const vertical = axis === "v";
    // Along the zone's line: 1/3 (down/up) for a vertical zone, 0/2 (right/left) for a horizontal one.
    const forward = vertical ? 1 : 0;
    const across = 1 - forward;
    const acrossOrigin = vertical ? c.originX : c.originY;
    const acrossSize = vertical ? c.cols : c.rows;
    const alongOrigin = vertical ? c.originY : c.originX;
    const alongSize = vertical ? c.rows : c.cols;
    // A zone only counts within the blocks of PENALTY_BUCKET cells it reaches into.
    const aMin = Math.max(acrossOrigin, Math.ceil(coordinate - reach), bucket(coordinate - sep) * PENALTY_BUCKET);
    const aMax = Math.min(acrossOrigin + acrossSize - 1, Math.floor(coordinate + reach), bucket(coordinate + sep) * PENALTY_BUCKET + PENALTY_BUCKET - 1);
    const lMin = Math.max(alongOrigin, Math.floor(rangeMin) - 1, bucket(rangeMin) * PENALTY_BUCKET);
    const lMax = Math.min(alongOrigin + alongSize - 1, Math.ceil(rangeMax) + 1, bucket(rangeMax) * PENALTY_BUCKET + PENALTY_BUCKET - 1);
    for (let a = aMin; a <= aMax; a++) {
      const dist = Math.abs(a - coordinate);
      const closeness = 1 - dist / sep;
      const overlap = dist < sep ? overlapPenalty * closeness * closeness * (weight ?? 1) : 0;
      const crossForward = coordinate >= a - 1 && coordinate <= a ? crossingPenalty : 0;
      const crossBack = coordinate >= a && coordinate <= a + 1 ? crossingPenalty : 0;
      for (let l = lMin; l <= lMax; l++) {
        const cell = (vertical
          ? (a - c.originX) * c.rows + (l - c.originY)
          : (l - c.originX) * c.rows + (a - c.originY)) * 4;
        if (l > rangeMin && l - 1 < rangeMax) c.cost[cell + forward] += overlap;
        if (l + 1 > rangeMin && l < rangeMax) c.cost[cell + forward + 2] += overlap;
        if (l >= rangeMin && l <= rangeMax) {
          c.cost[cell + across] += crossForward;
          c.cost[cell + across + 2] += crossBack;
        }
      }
    }
  }
}

// ---------- Path simplification ----------

export function simplifyWaypoints(points: Point[]): Point[] {
  if (points.length <= 2) return points;
  const result: Point[] = [points[0]];
  for (let i = 1; i < points.length - 1; i++) {
    const prev = result[result.length - 1];
    const next = points[i + 1];
    const cur = points[i];
    const sameX = prev.x === cur.x && cur.x === next.x;
    const sameY = prev.y === cur.y && cur.y === next.y;
    if (!sameX && !sameY) {
      result.push(cur);
    }
  }
  result.push(points[points.length - 1]);
  return result;
}

// ---------- Endpoint anchoring + sub-grid step placement ----------

/**
 * Re-anchor a simplified, orthogonal waypoint list to the EXACT pin coordinates the route was
 * asked to connect (A* works on the snapped grid, so raw output endpoints can sit up to half a
 * cell off the true pin — the wire visibly misses the port, and multi-leg callers that splice
 * legs against exact corridor points get sub-grid "jog" artifacts at the seams).
 *
 * The ≤half-cell delta is absorbed into the segment ADJACENT to the endpoint segment: that
 * segment is perpendicular (simplification guarantees alternating axes) and at least one grid
 * cell long, so shifting its shared corner can never collapse or flip it. A 2-point straight
 * route whose exact endpoints disagree on the cross-axis genuinely needs one step — it is
 * inserted one cell from the target so it hugs a pin (and the final tuck pass may relocate it).
 *
 * Pure; returns a new array. Callers' contract afterwards: waypoints[0] === src exactly and
 * waypoints[last] === tgt exactly.
 */
export function anchorRouteEndpoints(wps: Point[], src: Point, tgt: Point): Point[] {
  if (wps.length < 2) return wps;
  const pts = wps.map((p) => ({ x: p.x, y: p.y }));

  if (pts.length === 2) {
    const horizontal = pts[0].y === pts[1].y;
    const vertical = pts[0].x === pts[1].x;
    if (horizontal && src.y === tgt.y) return [{ ...src }, { ...tgt }];
    if (vertical && src.x === tgt.x) return [{ ...src }, { ...tgt }];
    const cs = cellSize();
    if (horizontal) {
      // Exact endpoints disagree in Y → one step is unavoidable; put it a cell from the target.
      const dir = Math.sign(pts[1].x - pts[0].x) || 1;
      const jogOff = Math.min(cs, Math.floor(Math.abs(tgt.x - src.x) / 2));
      if (jogOff <= 0) return pts;
      const jx = tgt.x - dir * jogOff;
      return [{ ...src }, { x: jx, y: src.y }, { x: jx, y: tgt.y }, { ...tgt }];
    }
    if (vertical) {
      const dir = Math.sign(pts[1].y - pts[0].y) || 1;
      const jogOff = Math.min(cs, Math.floor(Math.abs(tgt.y - src.y) / 2));
      if (jogOff <= 0) return pts;
      const jy = tgt.y - dir * jogOff;
      return [{ ...src }, { x: src.x, y: jy }, { x: tgt.x, y: jy }, { ...tgt }];
    }
    return pts; // non-orthogonal (shouldn't happen) — leave as-is
  }

  const anchorOneEnd = (exact: Point, atStart: boolean): void => {
    const p0 = atStart ? pts[0] : pts[pts.length - 1];
    const p1 = atStart ? pts[1] : pts[pts.length - 2];
    if (p0.x === exact.x && p0.y === exact.y) return;
    if (p0.y === p1.y) {
      p1.y = exact.y; // endpoint segment horizontal → next segment is vertical, absorbs the Y shift
    } else if (p0.x === p1.x) {
      p1.x = exact.x; // endpoint segment vertical → next segment is horizontal, absorbs the X shift
    } else {
      return; // non-orthogonal endpoint segment — leave snapped
    }
    p0.x = exact.x;
    p0.y = exact.y;
  };
  anchorOneEnd(src, true);
  anchorOneEnd(tgt, false);
  return simplifyWaypoints(pts);
}

/**
 * Relocate unavoidable sub-grid steps so they hug a pin instead of sitting mid-span.
 *
 * When two pins sit a few px apart vertically (off-grid port offsets), an orthogonal route MUST
 * contain one sub-cell vertical step. Construction places it wherever the corridor/leg seam
 * happens to fall — often mid-span, where the eye reads it as a routing mistake. This pass
 * slides such a step along its flanking horizontals to one cell from the route endpoint it is
 * nearest (only when a single horizontal separates it from that endpoint), where it reads as a
 * port entry. Length, turn count, and all other geometry are unchanged; pure; returns the same
 * array if nothing applies.
 */
export function tuckSubgridSteps(wps: Point[]): Point[] {
  if (wps.length < 4) return wps;
  const cs = cellSize();
  let pts: Point[] | null = null;
  const ensure = () => (pts ??= wps.map((p) => ({ x: p.x, y: p.y })));
  let lastTouched = -1; // guard: never write overlapping index ranges

  // A candidate step is the vertical p[i]→p[i+1] with |dy| < cell, flanked by horizontals
  // p[i-1]→p[i] and p[i+1]→p[i+2] that continue in the SAME x-direction (a stair, not a U-turn).
  for (let i = 1; i + 2 < wps.length; i++) {
    const a = wps[i - 1];
    const b = wps[i];
    const c = wps[i + 1];
    const d = wps[i + 2];
    const isStep =
      a.y === b.y && b.x === c.x && c.y === d.y &&
      b.y !== c.y && Math.abs(c.y - b.y) < cs &&
      Math.sign(b.x - a.x) === Math.sign(d.x - c.x) && b.x !== a.x;
    if (!isStep || i - 1 <= lastTouched) continue;

    const dir = Math.sign(d.x - c.x);
    // Slide toward an endpoint the step is one horizontal away from; prefer whichever flank
    // touches a route end (start wins if both do — symmetric anyway).
    if (i - 1 === 0) {
      // a is the route start: park the step one cell past the start pin
      const nx = a.x + dir * Math.min(cs, Math.abs(b.x - a.x));
      if (nx !== b.x && Math.sign(d.x - nx) === dir) {
        const out = ensure();
        out[i] = { x: nx, y: b.y };
        out[i + 1] = { x: nx, y: c.y };
        lastTouched = i + 1;
      }
    } else if (i + 2 === wps.length - 1) {
      // d is the route end: park the step one cell before the end pin
      const nx = d.x - dir * Math.min(cs, Math.abs(d.x - c.x));
      if (nx !== b.x && Math.sign(nx - a.x) === dir) {
        const out = ensure();
        out[i] = { x: nx, y: b.y };
        out[i + 1] = { x: nx, y: c.y };
        lastTouched = i + 1;
      }
    }
  }
  return pts ?? wps;
}

// ---------- SVG path generation ----------

export function waypointsToSvgPath(waypoints: Point[], radius: number = CORNER_RADIUS): string {
  if (waypoints.length < 2) return "";
  if (waypoints.length === 2) {
    return `M ${waypoints[0].x} ${waypoints[0].y} L ${waypoints[1].x} ${waypoints[1].y}`;
  }

  const parts: string[] = [`M ${waypoints[0].x} ${waypoints[0].y}`];

  for (let i = 1; i < waypoints.length - 1; i++) {
    const prev = waypoints[i - 1];
    const cur = waypoints[i];
    const next = waypoints[i + 1];

    const inLen = Math.abs(cur.x - prev.x) + Math.abs(cur.y - prev.y);
    const outLen = Math.abs(next.x - cur.x) + Math.abs(next.y - cur.y);
    const r = Math.min(radius, inLen / 2, outLen / 2);

    const inDx = Math.sign(cur.x - prev.x);
    const inDy = Math.sign(cur.y - prev.y);
    const outDx = Math.sign(next.x - cur.x);
    const outDy = Math.sign(next.y - cur.y);

    const bx = cur.x - inDx * r;
    const by = cur.y - inDy * r;
    const ax = cur.x + outDx * r;
    const ay = cur.y + outDy * r;

    parts.push(`L ${bx} ${by}`);
    parts.push(`Q ${cur.x} ${cur.y} ${ax} ${ay}`);
  }

  const last = waypoints[waypoints.length - 1];
  parts.push(`L ${last.x} ${last.y}`);

  return parts.join(" ");
}

// ---------- SVG path with hop arcs ----------

/**
 * Like waypointsToSvgPath but inserts semicircular arc hops on horizontal
 * segments and gap (moveTo) cuts on vertical segments at crossing points.
 * Horizontal edges arc over; vertical edges gap under — standard CAD convention.
 *
 * Falls back to waypointsToSvgPath when there are no crossings.
 */
export function waypointsToSvgPathWithHops(
  waypoints: Point[],
  arcCrossings: { x: number; y: number }[],
  gapCrossings: { x: number; y: number }[],
  radius: number = CORNER_RADIUS,
): string {
  if (arcCrossings.length === 0 && gapCrossings.length === 0) return waypointsToSvgPath(waypoints, radius);
  if (waypoints.length < 2) return "";

  // Index arc crossings by Y so we can quickly find relevant ones per horizontal segment
  const crossingsByY = new Map<number, number[]>();
  for (const cp of arcCrossings) {
    const key = Math.round(cp.y);
    let list = crossingsByY.get(key);
    if (!list) { list = []; crossingsByY.set(key, list); }
    list.push(cp.x);
  }

  // Index gap crossings by X so we can quickly find relevant ones per vertical segment
  const gapCrossingsByX = new Map<number, number[]>();
  for (const cp of gapCrossings) {
    const key = Math.round(cp.x);
    let list = gapCrossingsByX.get(key);
    if (!list) { list = []; gapCrossingsByX.set(key, list); }
    list.push(cp.y);
  }

  // Build path using the same corner-radius logic as waypointsToSvgPath,
  // but intercept each L command on a horizontal segment to inject arcs,
  // and on vertical segments to inject gaps.
  if (waypoints.length === 2) {
    const [a, b] = waypoints;
    if (Math.abs(a.y - b.y) < 0.5) {
      // Single horizontal segment — insert arcs directly
      return buildHorizontalSegmentWithArcs(a.x, b.x, a.y, crossingsByY);
    }
    if (Math.abs(a.x - b.x) < 0.5) {
      // Single vertical segment — insert gaps directly
      return buildVerticalSegmentWithGaps(a.y, b.y, a.x, gapCrossingsByX);
    }
    return `M ${a.x} ${a.y} L ${b.x} ${b.y}`;
  }

  const parts: string[] = [`M ${waypoints[0].x} ${waypoints[0].y}`];

  // We need to track the "current position" after each corner's Q command
  // so we can inject arcs on the segment from that position to the next
  // corner's entry point (or the final endpoint).
  //
  // For each segment between waypoints, the path goes:
  //   prev → [corner entry at cur] Q [corner exit at cur] → [corner entry at next] ...
  // So the actual line segments are:
  //   cornerExit[i-1] → cornerEntry[i]  (for intermediate waypoints)
  //   start → cornerEntry[1]            (first segment)
  //   cornerExit[N-2] → end             (last segment)

  // Pre-compute corner entry/exit points
  interface Corner { bx: number; by: number; cx: number; cy: number; ax: number; ay: number }
  const corners: (Corner | null)[] = [null]; // index 0 = start, no corner
  for (let i = 1; i < waypoints.length - 1; i++) {
    const prev = waypoints[i - 1];
    const cur = waypoints[i];
    const next = waypoints[i + 1];
    const inLen = Math.abs(cur.x - prev.x) + Math.abs(cur.y - prev.y);
    const outLen = Math.abs(next.x - cur.x) + Math.abs(next.y - cur.y);
    const r = Math.min(radius, inLen / 2, outLen / 2);
    const inDx = Math.sign(cur.x - prev.x);
    const inDy = Math.sign(cur.y - prev.y);
    const outDx = Math.sign(next.x - cur.x);
    const outDy = Math.sign(next.y - cur.y);
    corners.push({
      bx: cur.x - inDx * r, by: cur.y - inDy * r,
      cx: cur.x, cy: cur.y,
      ax: cur.x + outDx * r, ay: cur.y + outDy * r,
    });
  }
  corners.push(null); // last waypoint, no corner

  // Now emit segments. Between each pair of consecutive waypoints,
  // the drawn line goes from segStart to segEnd.
  for (let i = 0; i < waypoints.length - 1; i++) {
    const segStartX = i === 0 ? waypoints[0].x : corners[i]!.ax;
    const segStartY = i === 0 ? waypoints[0].y : corners[i]!.ay;
    const segEndX = i === waypoints.length - 2 ? waypoints[waypoints.length - 1].x : corners[i + 1]!.bx;
    const segEndY = i === waypoints.length - 2 ? waypoints[waypoints.length - 1].y : corners[i + 1]!.by;

    // Is this a horizontal segment?
    if (Math.abs(segStartY - segEndY) < 0.5) {
      const y = segStartY;
      const yKey = Math.round(y);
      const cxList = crossingsByY.get(yKey);
      if (cxList && cxList.length > 0) {
        // Filter crossings that actually fall within this segment
        const minX = Math.min(segStartX, segEndX);
        const maxX = Math.max(segStartX, segEndX);
        const relevant = cxList.filter((cx) => cx > minX + ARC_R && cx < maxX - ARC_R);

        if (relevant.length > 0) {
          const leftToRight = segEndX > segStartX;
          relevant.sort((a, b) => leftToRight ? a - b : b - a);

          // Filter out overlapping arcs (too close together)
          const filtered: number[] = [];
          let lastArcEnd = -Infinity;
          for (const cx of relevant) {
            const arcStart = leftToRight ? cx - ARC_R : cx + ARC_R;
            if (Math.abs(arcStart - lastArcEnd) < 0.5) continue; // overlapping
            // Check distance from previous arc
            if (filtered.length > 0) {
              const prevCx = filtered[filtered.length - 1];
              if (Math.abs(cx - prevCx) < 2 * ARC_R) continue;
            }
            filtered.push(cx);
            lastArcEnd = leftToRight ? cx + ARC_R : cx - ARC_R;
          }

          // Emit L commands with arc insertions
          for (const cx of filtered) {
            if (leftToRight) {
              parts.push(`L ${cx - ARC_R} ${y}`);
              parts.push(`A ${ARC_R} ${ARC_R} 0 0 1 ${cx + ARC_R} ${y}`);
            } else {
              parts.push(`L ${cx + ARC_R} ${y}`);
              parts.push(`A ${ARC_R} ${ARC_R} 0 0 0 ${cx - ARC_R} ${y}`);
            }
          }
          parts.push(`L ${segEndX} ${y}`);
        } else {
          parts.push(`L ${segEndX} ${segEndY}`);
        }
      } else {
        parts.push(`L ${segEndX} ${segEndY}`);
      }
    } else if (Math.abs(segStartX - segEndX) < 0.5) {
      // Vertical segment — insert gap (moveTo) cuts at crossing points
      const x = segStartX;
      const xKey = Math.round(x);
      const cyList = gapCrossingsByX.get(xKey);
      if (cyList && cyList.length > 0) {
        const minY = Math.min(segStartY, segEndY);
        const maxY = Math.max(segStartY, segEndY);
        // Gap center is at cy - ARC_R, so ensure that falls within segment bounds
        const relevant = cyList.filter((cy) => {
          const gc = cy - ARC_R;
          return gc - GAP_HALF > minY + 1 && gc + GAP_HALF < maxY - 1;
        });

        if (relevant.length > 0) {
          const topToBottom = segEndY > segStartY;
          relevant.sort((a, b) => topToBottom ? a - b : b - a);

          // Filter out overlapping gaps (too close together)
          const filtered: number[] = [];
          for (const cy of relevant) {
            if (filtered.length > 0 && Math.abs(cy - filtered[filtered.length - 1]) < 2 * GAP_HALF + 2) continue;
            filtered.push(cy);
          }

          for (const cy of filtered) {
            // The arc peaks at cy - ARC_R (top of the semicircle) — center the gap there
            const gapCenter = cy - ARC_R;
            if (topToBottom) {
              // Traveling downward (increasing Y): stop above gap, jump past it
              parts.push(`L ${x} ${gapCenter - GAP_HALF}`);
              parts.push(`M ${x} ${gapCenter + GAP_HALF}`);
            } else {
              // Traveling upward (decreasing Y): stop below gap, jump past it
              parts.push(`L ${x} ${gapCenter + GAP_HALF}`);
              parts.push(`M ${x} ${gapCenter - GAP_HALF}`);
            }
          }
          parts.push(`L ${segEndX} ${segEndY}`);
        } else {
          parts.push(`L ${segEndX} ${segEndY}`);
        }
      } else {
        parts.push(`L ${segEndX} ${segEndY}`);
      }
    } else {
      parts.push(`L ${segEndX} ${segEndY}`);
    }

    // Emit corner Q command if this isn't the last segment
    if (i < waypoints.length - 2) {
      const c = corners[i + 1]!;
      parts.push(`Q ${c.cx} ${c.cy} ${c.ax} ${c.ay}`);
    }
  }

  return parts.join(" ");
}

/** Build an M...L path for a single horizontal segment with arc hops. */
function buildHorizontalSegmentWithArcs(
  x1: number, x2: number, y: number,
  crossingsByY: Map<number, number[]>,
): string {
  const parts: string[] = [`M ${x1} ${y}`];
  const yKey = Math.round(y);
  const cxList = crossingsByY.get(yKey);

  if (!cxList || cxList.length === 0) {
    parts.push(`L ${x2} ${y}`);
    return parts.join(" ");
  }

  const minX = Math.min(x1, x2);
  const maxX = Math.max(x1, x2);
  const leftToRight = x2 > x1;
  const relevant = cxList
    .filter((cx) => cx > minX + ARC_R && cx < maxX - ARC_R)
    .sort((a, b) => leftToRight ? a - b : b - a);

  const filtered: number[] = [];
  for (const cx of relevant) {
    if (filtered.length > 0 && Math.abs(cx - filtered[filtered.length - 1]) < 2 * ARC_R) continue;
    filtered.push(cx);
  }

  for (const cx of filtered) {
    if (leftToRight) {
      parts.push(`L ${cx - ARC_R} ${y}`);
      parts.push(`A ${ARC_R} ${ARC_R} 0 0 1 ${cx + ARC_R} ${y}`);
    } else {
      parts.push(`L ${cx + ARC_R} ${y}`);
      parts.push(`A ${ARC_R} ${ARC_R} 0 0 0 ${cx - ARC_R} ${y}`);
    }
  }
  parts.push(`L ${x2} ${y}`);
  return parts.join(" ");
}

/** Build an M...L path for a single vertical segment with gap cuts. */
function buildVerticalSegmentWithGaps(
  y1: number, y2: number, x: number,
  gapCrossingsByX: Map<number, number[]>,
): string {
  const parts: string[] = [`M ${x} ${y1}`];
  const xKey = Math.round(x);
  const cyList = gapCrossingsByX.get(xKey);

  if (!cyList || cyList.length === 0) {
    parts.push(`L ${x} ${y2}`);
    return parts.join(" ");
  }

  const minY = Math.min(y1, y2);
  const maxY = Math.max(y1, y2);
  const topToBottom = y2 > y1;
  const relevant = cyList
    .filter((cy) => {
      const gc = cy - ARC_R;
      return gc - GAP_HALF > minY + 1 && gc + GAP_HALF < maxY - 1;
    })
    .sort((a, b) => topToBottom ? a - b : b - a);

  const filtered: number[] = [];
  for (const cy of relevant) {
    if (filtered.length > 0 && Math.abs(cy - filtered[filtered.length - 1]) < 2 * GAP_HALF + 2) continue;
    filtered.push(cy);
  }

  for (const cy of filtered) {
    // The arc peaks at cy - ARC_R (top of the semicircle) — center the gap there
    const gapCenter = cy - ARC_R;
    if (topToBottom) {
      parts.push(`L ${x} ${gapCenter - GAP_HALF}`);
      parts.push(`M ${x} ${gapCenter + GAP_HALF}`);
    } else {
      parts.push(`L ${x} ${gapCenter + GAP_HALF}`);
      parts.push(`M ${x} ${gapCenter - GAP_HALF}`);
    }
  }
  parts.push(`L ${x} ${y2}`);
  return parts.join(" ");
}

// ---------- Main entry point ----------

export function computeEdgePath(
  sourceX: number,
  sourceY: number,
  targetX: number,
  targetY: number,
  obstacles: Rect[],
  offset: number,
  _stubSpread: number = 0,
  penalties?: PenaltyZone[],
  _currentSignalType?: string,
  noSourceStub?: boolean,
  noTargetStub?: boolean,
  excludeStartDir?: number,
  excludeEndDir?: number,
  _congestion?: Map<string, number>,
  sourceExitsRight?: boolean,
  _targetEntersLeft?: boolean,
  precomputedGridRects?: GridRect[],
  penaltySpatialIndex?: PenaltySpatialIndex,
  globalGrid?: IntGrid,
  freeEndDir?: boolean,
): { path: string; labelX: number; labelY: number; turns: string; waypoints: Point[]; arrivalDir: number } | null {
  // Convert pixel coordinates to grid coordinates
  const sgx = px2g(sourceX);
  const sgy = px2g(sourceY);
  const tgx = px2g(targetX);
  const tgy = px2g(targetY);

  // Stub: 1 cell horizontal exit from port
  const srcRight = sourceExitsRight ?? true;
  const tgtLeft = _targetEntersLeft ?? true;
  const stub = ROUTING_PARAMS.STUB;
  const stubSGX = noSourceStub ? sgx : sgx + (srcRight ? stub : -stub);
  const stubTGX = noTargetStub ? tgx : tgx + (tgtLeft ? -stub : stub);

  // Use global grid if available (avoids per-edge grid construction),
  // otherwise build a per-edge grid
  let grid: IntGrid;
  let restoreCells: { idx: number; val: number }[] | null = null;
  if (globalGrid) {
    grid = globalGrid;
    // Temporarily unblock stub endpoints on the shared grid
    const { rows, originX, originY, cols, blocked } = grid;
    restoreCells = [];
    const forceOpen = [
      { gx: stubSGX, gy: sgy },
      { gx: stubTGX, gy: tgy },
    ];
    for (const pt of forceOpen) {
      const c = pt.gx - originX;
      const r = pt.gy - originY;
      if (c >= 0 && c < cols && r >= 0 && r < rows) {
        const idx = c * rows + r;
        if (blocked[idx]) {
          restoreCells.push({ idx, val: 1 });
          blocked[idx] = 0;
        }
      }
    }
  } else {
    const gridRects = precomputedGridRects ?? pixelRectsToGrid(obstacles);
    const forceOpen = [
      { gx: stubSGX, gy: sgy },
      { gx: stubTGX, gy: tgy },
    ];
    grid = buildGrid(stubSGX, sgy, stubTGX, tgy, gridRects, forceOpen);
  }

  // Run A* on integer grid
  const astarResult = astarOrthogonal(
    grid, stubSGX, sgy, stubTGX, tgy,
    penalties,
    noSourceStub, freeEndDir ?? false, excludeStartDir, excludeEndDir, sourceExitsRight,
    penaltySpatialIndex,
  );

  // Restore temporarily unblocked cells on global grid
  if (restoreCells) {
    for (const cell of restoreCells) {
      grid.blocked[cell.idx] = cell.val;
    }
  }
  if (!astarResult) return null;

  // Convert grid path to pixel waypoints
  const interiorPixels: Point[] = astarResult.path.map((p) => ({ x: g2px(p.gx), y: g2px(p.gy) }));
  const interior = simplifyWaypoints(interiorPixels);

  // Build full waypoint list: source handle → A* path → target handle
  const waypoints: Point[] = [];
  waypoints.push({ x: g2px(sgx), y: g2px(sgy) }); // Source (grid-snapped pixel)
  for (const p of interior) {
    waypoints.push({ x: p.x + offset, y: p.y + offset });
  }
  waypoints.push({ x: g2px(tgx), y: g2px(tgy) }); // Target (grid-snapped pixel)

  // Anchor the snapped route to the EXACT endpoints it was asked to connect — the wire must
  // terminate on the true pin, and multi-leg callers splice legs against exact corridor points.
  const simplified = anchorRouteEndpoints(
    simplifyWaypoints(waypoints),
    { x: sourceX, y: sourceY },
    { x: targetX, y: targetY },
  );
  const path = waypointsToSvgPath(simplified);

  const midIdx = Math.floor(simplified.length / 2);
  const labelPt = simplified[midIdx];
  const prevPt = simplified[Math.max(0, midIdx - 1)];
  const labelX = (labelPt.x + prevPt.x) / 2;
  const labelY = (labelPt.y + prevPt.y) / 2;

  const turns = simplified.length > 2
    ? simplified.slice(1, -1).map((p) => `${Math.round(p.x)},${Math.round(p.y)}`).join(" → ")
    : "straight";

  return { path, labelX, labelY, turns, waypoints: simplified, arrivalDir: astarResult.arrivalDir };
}

// ---------- Debug utilities ----------

/** Generate an ASCII representation of an integer grid. */
export function asciiGrid(
  grid: IntGrid,
  path: { gx: number; gy: number }[],
  srcGX: number, srcGY: number,
  tgtGX: number, tgtGY: number,
): string {
  const { cols, rows, originX, originY, blocked } = grid;
  const pathSet = new Set(path.map((p) => `${p.gx},${p.gy}`));

  const colW = 5;
  const lines: string[] = [];

  // Header: grid X coordinates
  let header = " ".repeat(colW);
  for (let c = 0; c < cols; c++) header += String(c + originX).padStart(colW);
  lines.push(header);

  for (let r = 0; r < rows; r++) {
    const gy = r + originY;
    let row = String(gy).padStart(colW);
    for (let c = 0; c < cols; c++) {
      const gx = c + originX;
      const key = `${gx},${gy}`;
      let ch: string;
      if (gx === srcGX && gy === srcGY) ch = "S";
      else if (gx === tgtGX && gy === tgtGY) ch = "T";
      else if (pathSet.has(key)) ch = "*";
      else if (blocked[c * rows + r]) ch = "#";
      else ch = ".";
      row += ch.padStart(colW);
    }
    lines.push(row);
  }

  return lines.join("\n");
}

// Legacy export for compatibility
export type SparseGrid = IntGrid;
