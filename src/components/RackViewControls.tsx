import { useRef, type MouseEvent, type SyntheticEvent, type WheelEvent } from "react";
import { centerOn, unionRects, zoomAboutCenter, type Rect, type Size, type Viewport } from "../rackViewport";

const MAP_W = 200;
const MAP_H = 150;
const ZOOM_STEP = 1.2;

const stop = (e: SyntheticEvent) => e.stopPropagation();
/** Keeps clicks and scrolls on an overlay from reaching the rack canvas underneath. */
const shield = { onMouseDown: stop, onClick: stop, onContextMenu: stop, onWheel: stop };

function ControlButton({ label, onClick, viewBox, path }: { label: string; onClick: () => void; viewBox: string; path: string }) {
  return (
    <button
      type="button"
      className="react-flow__controls-button cursor-pointer"
      style={{ borderBottom: "1px solid var(--color-border)" }}
      title={label}
      aria-label={label}
      onClick={onClick}
    >
      <svg viewBox={viewBox}><path d={path} /></svg>
    </button>
  );
}

// Icon paths match React Flow's <Controls>, so both pages look the same.
const PLUS = "M32 18.133H18.133V32h-4.266V18.133H0v-4.266h13.867V0h4.266v13.867H32z";
const MINUS = "M0 0h32v4.2H0z";
const FIT = "M3.692 4.63c0-.53.4-.938.939-.938h5.215V0H4.708C2.13 0 0 2.054 0 4.63v5.216h3.692V4.631zM27.354 0h-5.2v3.692h5.17c.53 0 .984.4.984.939v5.215H32V4.631A4.624 4.624 0 0027.354 0zm.954 24.83c0 .532-.4.94-.939.94h-5.215v3.768h5.215c2.577 0 4.631-2.13 4.631-4.707v-5.139h-3.692v5.139zm-23.677.94c-.531 0-.939-.4-.939-.94v-5.138H0v5.139c0 2.577 2.13 4.707 4.708 4.707h5.138V25.77H4.631z";
const LOCKED = "M21.333 10.667H19.81V7.619C19.81 3.429 16.38 0 12.19 0 8 0 4.571 3.429 4.571 7.619v3.048H3.048A3.056 3.056 0 000 13.714v15.238A3.056 3.056 0 003.048 32h18.285a3.056 3.056 0 003.048-3.048V13.714a3.056 3.056 0 00-3.048-3.047zM12.19 24.533a3.056 3.056 0 01-3.047-3.047 3.056 3.056 0 013.047-3.048 3.056 3.056 0 013.048 3.048 3.056 3.056 0 01-3.048 3.047zm4.724-13.866H7.467V7.619c0-2.59 2.133-4.724 4.723-4.724 2.591 0 4.724 2.133 4.724 4.724v3.048z";
const UNLOCKED = "M21.333 10.667H19.81V7.619C19.81 3.429 16.38 0 12.19 0c-4.114 1.828-1.37 2.133.305 2.438 1.676.305 4.42 2.59 4.42 5.181v3.048H3.047A3.056 3.056 0 000 13.714v15.238A3.056 3.056 0 003.048 32h18.285a3.056 3.056 0 003.048-3.048V13.714a3.056 3.056 0 00-3.048-3.047zM12.19 24.533a3.056 3.056 0 01-3.047-3.047 3.056 3.056 0 013.047-3.048 3.056 3.056 0 013.048 3.048 3.056 3.056 0 01-3.048 3.047z";

export function RackZoomControls({ view, size, onViewChange, onFit, locked, onToggleLock }: {
  view: Viewport;
  size: Size;
  onViewChange: (view: Viewport) => void;
  onFit: () => void;
  locked: boolean;
  onToggleLock: () => void;
}) {
  return (
    <div className="react-flow__panel react-flow__controls bottom right" {...shield}>
      <ControlButton label="Zoom In" viewBox="0 0 32 32" path={PLUS} onClick={() => onViewChange(zoomAboutCenter(view, size, ZOOM_STEP))} />
      <ControlButton label="Zoom Out" viewBox="0 0 32 5" path={MINUS} onClick={() => onViewChange(zoomAboutCenter(view, size, 1 / ZOOM_STEP))} />
      <ControlButton label="Fit View" viewBox="0 0 32 30" path={FIT} onClick={onFit} />
      <ControlButton label={locked ? "Unlock rack items" : "Lock rack items"} viewBox="0 0 25 32" path={locked ? LOCKED : UNLOCKED} onClick={onToggleLock} />
    </div>
  );
}

export interface MiniMapItem extends Rect { id: string; fill: string }

/** Overview of every rack with the visible area outlined. Click or drag to move, scroll to zoom. */
export function RackMiniMap({ racks, items, view, size, onViewChange, onClose }: {
  racks: (Rect & { id: string })[];
  items: MiniMapItem[];
  view: Viewport;
  size: Size;
  onViewChange: (view: Viewport) => void;
  onClose: () => void;
}) {
  const dragging = useRef(false);
  const visible: Rect = {
    x: -view.x / view.zoom,
    y: -view.y / view.zoom,
    width: size.width / view.zoom,
    height: size.height / view.zoom,
  };
  // The map covers the racks and the view, so the outline never leaves it.
  const world = unionRects([...racks, visible]) ?? visible;
  const scale = Math.max(world.width / MAP_W, world.height / MAP_H) || 1;
  const box: Rect = {
    x: world.x + world.width / 2 - (MAP_W * scale) / 2,
    y: world.y + world.height / 2 - (MAP_H * scale) / 2,
    width: MAP_W * scale,
    height: MAP_H * scale,
  };

  const panTo = (e: MouseEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    onViewChange(centerOn(view, size, {
      x: box.x + (e.clientX - r.left) * scale,
      y: box.y + (e.clientY - r.top) * scale,
    }));
  };

  return (
    <div className="react-flow__panel react-flow__minimap bottom left overflow-hidden" style={{ width: MAP_W, height: MAP_H }} {...shield}>
      <svg
        className="react-flow__minimap-svg cursor-pointer"
        role="img"
        aria-label="Rack minimap"
        width={MAP_W}
        height={MAP_H}
        viewBox={`${box.x} ${box.y} ${box.width} ${box.height}`}
        onMouseDown={(e) => { if (e.button !== 0) return; e.preventDefault(); dragging.current = true; panTo(e); }}
        onMouseMove={(e) => { if (dragging.current && e.buttons & 1) panTo(e); }}
        onMouseUp={() => { dragging.current = false; }}
        onWheel={(e: WheelEvent) => onViewChange(zoomAboutCenter(view, size, e.deltaY > 0 ? 1 / ZOOM_STEP : ZOOM_STEP))}
      >
        {racks.map((r) => <rect key={r.id} x={r.x} y={r.y} width={r.width} height={r.height} fill="#a3a3a3" />)}
        {items.map((i) => <rect key={i.id} x={i.x} y={i.y} width={i.width} height={i.height} fill={i.fill} />)}
        <path
          className="react-flow__minimap-mask"
          style={{ fill: "rgba(115, 115, 115, 0.25)" }}
          fillRule="evenodd"
          d={`M${box.x},${box.y}h${box.width}v${box.height}h${-box.width}z M${visible.x},${visible.y}h${visible.width}v${visible.height}h${-visible.width}z`}
        />
      </svg>
      <button
        type="button"
        className="absolute top-0.5 right-0.5 flex h-[18px] w-[18px] cursor-pointer items-center justify-center rounded border text-xs leading-none"
        style={{ borderColor: "var(--color-border)", background: "var(--color-surface)", color: "var(--color-text)" }}
        title="Hide minimap (restore via View ▸ Minimap)"
        aria-label="Hide minimap"
        onClick={onClose}
      >
        ✕
      </button>
    </div>
  );
}
