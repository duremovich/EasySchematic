/**
 * Redraws what the canvas shows as SVG shapes and text, for a PDF whose lines stay sharp and
 * whose names can be searched (#335). Everything is read off the page after the browser has
 * laid it out, so wrapping, routed paths and room positions are the ones on screen.
 *
 * The idea, and the reading of text through Range rectangles, come from Silvan Frei's fork
 * (silf21/EasySchematic).
 */
import { scrubXmlIllegalChars } from "./exportCapturePrep";

/** A rectangle with rounded corners as a path: svg2pdf's own come out visibly off round. */
export function roundedRectPath({ x, y, w, h }: { x: number; y: number; w: number; h: number }, radius: Radius): string {
  const rx = Math.min(radius.x, w / 2), ry = Math.min(radius.y, h / 2);
  const cx = rx * (1 - 0.5522847498), cy = ry * (1 - 0.5522847498); // Bézier handles for a quarter ellipse
  const right = x + w, bottom = y + h;
  return `M${x + rx} ${y}H${right - rx}C${right - cx} ${y} ${right} ${y + cy} ${right} ${y + ry}`
    + `V${bottom - ry}C${right} ${bottom - cy} ${right - cx} ${bottom} ${right - rx} ${bottom}`
    + `H${x + rx}C${x + cx} ${bottom} ${x} ${bottom - cy} ${x} ${bottom - ry}V${y + ry}C${x} ${y + cy} ${x + cx} ${y} ${x + rx} ${y}Z`;
}

/** Corner radius across and down: they differ on an ellipse. */
interface Radius { x: number; y: number }
const NO_RADIUS: Radius = { x: 0, y: 0 };
const inset = (radius: Radius, by: number): Radius => ({ x: Math.max(0, radius.x - by), y: Math.max(0, radius.y - by) });

const NS = "http://www.w3.org/2000/svg";
/** How far browsers lean text when the font has no italic of its own. */
const OBLIQUE_SKEW = 0.25;
/** Hebrew, Arabic and their neighbours: characters run against the line and join up, so a line
 *  of them is drawn whole. */
const RIGHT_TO_LEFT = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufefc]/;
/** A name this little too wide for its box is narrowed to fit rather than cut off with "…". */
const MAX_SQUEEZE = 0.03;
/** How many colour steps a line with a gradient gets. */
const GRADIENT_PIECES = 48;
/** Pixels per canvas pixel for text drawn as a picture. */
const PICTURE_SCALE = 6;

export interface VectorSceneOptions {
  /** The part of the sheet to draw, in CSS px from the container's corner. */
  width: number;
  height: number;
  /** Whether the PDF's fonts can draw this text. What they can't is drawn as a picture. */
  canDraw: (text: string, bold: boolean) => boolean;
  /** False for elements to leave out, asked for each device, cable and label. */
  filter?: (el: Element) => boolean;
}

/** What a reader sees as one character: an emoji or a letter with its accent can be several codes. */
const characters = typeof Intl.Segmenter === "function" ? new Intl.Segmenter(undefined, { granularity: "grapheme" }) : null;
const charactersOf = (text: string) => characters ? [...characters.segment(text)].map((s) => s.segment) : [...text];

interface Box { x: number; y: number; w: number; h: number }

type Attrs = Record<string, string | number | undefined>;

export function buildVectorScene(viewport: HTMLElement, container: HTMLElement, options: VectorSceneOptions): SVGSVGElement {
  const { width, height, canDraw, filter = () => true } = options;
  const origin = container.getBoundingClientRect();
  const zoom = new DOMMatrix(getComputedStyle(viewport).transform).a;
  const scratch = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
  let ids = 0;

  const add = (parent: Element, name: string, attrs: Attrs): SVGElement => {
    const el = document.createElementNS(NS, name);
    for (const [key, value] of Object.entries(attrs)) if (value !== undefined) el.setAttribute(key, String(value));
    parent.append(el);
    return el;
  };
  const scene = document.createElementNS(NS, "svg");
  for (const [key, value] of Object.entries({ xmlns: NS, width, height, viewBox: `0 0 ${width} ${height}` })) {
    scene.setAttribute(key, String(value));
  }
  const defs = add(scene, "defs", {});
  const addBox = (parent: Element, b: Box, radius: Radius, attrs: Attrs) => radius.x > 0 && radius.y > 0
    ? add(parent, "path", { d: roundedRectPath(b, radius), ...attrs })
    : add(parent, "rect", { x: b.x, y: b.y, width: b.w, height: b.h, ...attrs });
  const clipped = (parent: Element, b: Box, radius = NO_RADIUS): Element => {
    const id = `clip-${ids++}`;
    addBox(add(defs, "clipPath", { id }), b, radius, {});
    return add(parent, "g", { "clip-path": `url(#${id})` });
  };

  const boxOf = (r: DOMRect): Box => ({ x: r.left - origin.left, y: r.top - origin.top, w: r.width, h: r.height });
  const onSheet = (b: Box) => b.x + b.w >= 0 && b.y + b.h >= 0 && b.x <= width && b.y <= height;

  // Styles come back as oklch(), color-mix() and the like; a painted pixel is plain RGBA.
  const colors = new Map<string, { rgb: string; alpha: number }>();
  const colorOf = (css: string) => {
    let color = colors.get(css);
    if (!color) {
      scratch.clearRect(0, 0, 1, 1);
      scratch.fillStyle = "#000";
      scratch.fillStyle = css;
      scratch.fillRect(0, 0, 1, 1);
      const [r, g, b, a] = scratch.getImageData(0, 0, 1, 1).data;
      color = { rgb: `rgb(${r}, ${g}, ${b})`, alpha: a / 255 };
      colors.set(css, color);
    }
    return color;
  };
  const paint = (kind: "fill" | "stroke", css: string, opacity: number): Attrs => {
    if (css === "none") return { [kind]: "none" };
    const { rgb, alpha } = colorOf(css);
    const total = alpha * opacity;
    return total === 0 ? { [kind]: "none" } : { [kind]: rgb, ...(total < 1 ? { [`${kind}-opacity`]: total } : {}) };
  };

  /** A line in changing colours, as short pieces: PDF export has no gradients along a line. */
  function drawGradientLine(line: SVGGeometryElement, gradient: SVGLinearGradientElement, matrix: DOMMatrix, attrs: Attrs, opacity: number, parent: Element) {
    const stops = [...gradient.querySelectorAll("stop")].map((stop) => ({ at: stop.offset.baseVal, css: getComputedStyle(stop).stopColor }))
      .map(({ at, css }) => ({ at, rgba: colorOf(css).rgb.match(/\d+/g)!.map(Number) }));
    if (stops.length === 0) return;
    const [x1, y1, x2, y2] = (["x1", "y1", "x2", "y2"] as const).map((name) => gradient[name].baseVal.value);
    const span = (x2 - x1) ** 2 + (y2 - y1) ** 2;
    const colorAt = (p: DOMPoint) => {
      const t = span === 0 ? 0 : Math.min(1, Math.max(0, ((p.x - x1) * (x2 - x1) + (p.y - y1) * (y2 - y1)) / span));
      const after = stops.findIndex((s) => s.at >= t);
      if (after <= 0) return stops[after === 0 ? 0 : stops.length - 1].rgba;
      const from = stops[after - 1], to = stops[after];
      const share = (t - from.at) / (to.at - from.at || 1);
      return from.rgba.map((v, i) => Math.round(v + (to.rgba[i] - v) * share));
    };
    const length = line.getTotalLength();
    const pieces = Math.min(GRADIENT_PIECES, Math.max(1, Math.ceil(length / 4)));
    const pieceLength = length / pieces;
    for (let i = 0; i < pieces; i++) {
      const start = i * pieceLength;
      const end = Math.min(length, start + pieceLength * (i < pieces - 1 ? 1.05 : 1)); // no hairline gaps
      const steps = Math.max(1, Math.ceil(end - start));
      let d = "";
      for (let step = 0; step <= steps; step++) {
        const p = matrix.transformPoint(line.getPointAtLength(start + ((end - start) * step) / steps));
        d += `${step === 0 ? "M" : "L"}${p.x} ${p.y}`;
      }
      const dash = attrs["stroke-dasharray"];
      add(parent, "path", {
        d, fill: "none", stroke: `rgb(${colorAt(line.getPointAtLength((start + end) / 2)).join(", ")})`,
        ...(opacity < 1 ? { "stroke-opacity": opacity } : {}),
        "stroke-width": Number(attrs["stroke-width"]) * matrix.a, "stroke-linecap": "butt", "stroke-linejoin": "round",
        ...(dash ? { "stroke-dasharray": String(dash).split(/[\s,]+/).map((v) => Number(v) * matrix.a).join(" "), "stroke-dashoffset": start * matrix.a } : {}),
      });
    }
  }

  function drawSvg(svg: Element, parent: Element, opacity: number, scale: number) {
    // From the box and the drawing's own coordinates rather than getScreenCTM, which leaves
    // out the page's transforms in some versions of Firefox.
    const corner = boxOf(svg.getBoundingClientRect());
    const toSheet = new DOMMatrix([scale, 0, 0, scale, corner.x, corner.y]);
    for (const el of svg.querySelectorAll<SVGGraphicsElement>("path, rect, circle, ellipse, line, polyline, polygon, text")) {
      if (el.closest("defs") || el.classList.contains("react-flow__edge-interaction")) continue;
      const css = getComputedStyle(el);
      if (css.display === "none" || css.visibility === "hidden") continue;
      const own = el.getCTM();
      if (!own) continue;
      const matrix = toSheet.multiply(new DOMMatrix([own.a, own.b, own.c, own.d, own.e, own.f]));
      let alpha = opacity;
      for (let up: Element | null = el; up && up !== svg; up = up.parentElement) alpha *= Number(getComputedStyle(up).opacity);
      const strokeWidth = parseFloat(css.strokeWidth) || 0;
      const reach = strokeWidth * scale;
      const box = boxOf(el.getBoundingClientRect());
      if (!onSheet({ x: box.x - reach, y: box.y - reach, w: box.w + 2 * reach, h: box.h + 2 * reach })) continue;
      const strokeAttrs: Attrs = {
        "stroke-width": strokeWidth,
        "stroke-dasharray": css.strokeDasharray === "none" ? undefined : css.strokeDasharray.replace(/px/g, ""),
        "stroke-linecap": css.strokeLinecap, "stroke-linejoin": css.strokeLinejoin, "stroke-miterlimit": css.strokeMiterlimit,
      };
      const gradientId = /url\(["']?[^"')#]*#([^"')]+)/.exec(css.stroke)?.[1];
      if (gradientId && el instanceof SVGGeometryElement) {
        const gradient = document.getElementById(gradientId);
        if (gradient instanceof SVGLinearGradientElement) drawGradientLine(el, gradient, matrix, strokeAttrs, alpha * Number(css.strokeOpacity), parent);
        continue;
      }
      const fill = paint("fill", css.fill, alpha * Number(css.fillOpacity));
      const stroke = paint("stroke", css.stroke, alpha * Number(css.strokeOpacity));
      if (fill.fill === "none" && stroke.stroke === "none") continue;
      const copy = el.cloneNode(true) as SVGElement;
      for (const name of ["class", "style", "id", "marker-end", "marker-start", "opacity", "vector-effect"]) copy.removeAttribute(name);
      const attrs: Attrs = { ...fill, ...stroke, ...strokeAttrs, "fill-rule": css.fillRule };
      if (el instanceof SVGPolygonElement && css.vectorEffect === "non-scaling-stroke") {
        // Stretched to the shape's box, but with a line of even width.
        attrs.points = [...el.points].map((p) => matrix.transformPoint(p)).map((p) => `${p.x},${p.y}`).join(" ");
        attrs["stroke-width"] = strokeWidth * scale;
      } else attrs.transform = `matrix(${matrix.a} ${matrix.b} ${matrix.c} ${matrix.d} ${matrix.e} ${matrix.f})`;
      // svg2pdf only sets the font when the weight differs from its default, so never leave it out.
      if (el.tagName === "text") Object.assign(attrs, { "font-family": "Inter", "font-size": css.fontSize, "font-weight": Number(css.fontWeight) >= 600 ? 700 : 400 });
      for (const [key, value] of Object.entries(attrs)) if (value !== undefined) copy.setAttribute(key, String(value));
      parent.append(copy);
    }
  }

  /** Text no PDF font can draw (Chinese, emoji), as the browser draws it. */
  function drawTextPicture(text: string, css: CSSStyleDeclaration, at: { x: number; baseline: number; w: number; size: number }, parent: Element, opacity: number) {
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d")!;
    const up = at.size * 1.2, down = at.size * 0.4;
    canvas.width = Math.ceil((at.w + at.size) * PICTURE_SCALE);
    canvas.height = Math.ceil((up + down) * PICTURE_SCALE);
    ctx.scale(PICTURE_SCALE, PICTURE_SCALE);
    ctx.font = `${css.fontStyle} ${css.fontWeight} ${at.size}px ${css.fontFamily}`;
    ctx.globalAlpha = opacity;
    ctx.fillStyle = css.color;
    // Letter spacing isn't in the font string, so stretch to the width on the canvas.
    ctx.scale(at.w / (ctx.measureText(text).width || at.w), 1);
    ctx.fillText(text, 0, up);
    add(parent, "image", {
      x: at.x, y: at.baseline - up, width: canvas.width / PICTURE_SCALE, height: canvas.height / PICTURE_SCALE, href: canvas.toDataURL("image/png"),
    });
  }

  /** The block that cuts this text off with "…", if one does. */
  const ellipsisHost = (host: Element, scale: number): { box: Box; clamp: boolean } | null => {
    let el: Element | null = host;
    while (el && getComputedStyle(el).display.startsWith("inline") && el.parentElement) el = el.parentElement;
    if (!el) return null;
    const css = getComputedStyle(el);
    const clamp = Number(css.webkitLineClamp) > 0;
    if (!clamp && css.textOverflow !== "ellipsis") return null;
    const b = boxOf(el.getBoundingClientRect());
    const left = (parseFloat(css.paddingLeft) + parseFloat(css.borderLeftWidth)) * scale;
    const right = (parseFloat(css.paddingRight) + parseFloat(css.borderRightWidth)) * scale;
    return { box: { ...b, x: b.x + left, w: b.w - left - right }, clamp };
  };

  function drawText(node: Text, parent: Element, opacity: number, scale: number) {
    const content = node.data;
    if (!content.trim()) return;
    const host = node.parentElement!;
    const css = getComputedStyle(host);
    if (css.visibility === "hidden") return;
    const { rgb, alpha } = colorOf(css.color);
    if (alpha * opacity === 0) return;
    const size = parseFloat(css.fontSize) * scale;
    const range = document.createRange();

    // A line of text per line on screen, from where the browser put each character.
    interface Line { chars: { text: string; x: number; right: number }[]; x: number; right: number; y: number; h: number }
    let lines: Line[] = [];
    const rightToLeft = RIGHT_TO_LEFT.test(content);
    let cutShort = false; // Safari gives what "…" stands for no size at all
    let at = 0;
    for (const char of charactersOf(content)) {
      range.setStart(node, at);
      range.setEnd(node, at += char.length);
      const r = range.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) { // or a space that collapsed
        if (char.trim()) cutShort = true;
        continue;
      }
      const b = boxOf(r);
      const text = /^\s$/.test(char) ? " " : scrubXmlIllegalChars(
        css.textTransform === "uppercase" ? char.toUpperCase() : css.textTransform === "lowercase" ? char.toLowerCase() : char.normalize("NFC"));
      const placed = { text, x: b.x, right: b.x + b.w };
      const line = lines.at(-1);
      if (line && Math.abs(line.y - b.y) < 1 && (rightToLeft || b.x >= line.x)) {
        line.chars.push(placed);
        line.x = Math.min(line.x, placed.x);
        line.right = Math.max(line.right, placed.right);
      } else lines.push({ chars: [placed], x: placed.x, right: placed.right, y: b.y, h: b.h });
    }

    const bold = Number(css.fontWeight) >= 600;
    scratch.font = `${css.fontStyle} ${css.fontWeight} ${size}px ${css.fontFamily}`;
    const cut = ellipsisHost(host, scale);
    if (cut) {
      const limit = cut.box.x + cut.box.w;
      const shown = cut.clamp ? lines.filter((l) => l.y + l.h / 2 < cut.box.y + cut.box.h) : lines;
      const dots = scratch.measureText("…").width;
      shown.forEach((line, i) => {
        const more = i === shown.length - 1 && (cutShort || shown.length < lines.length);
        if (line.right <= limit + 0.5 && !more) return;
        const squeeze = (limit - line.x) / (line.right - line.x);
        if (!more && !rightToLeft && squeeze >= 1 - MAX_SQUEEZE) {
          for (const c of line.chars) {
            c.x = line.x + (c.x - line.x) * squeeze;
            c.right = line.x + (c.right - line.x) * squeeze;
          }
          line.right = limit;
          return;
        }
        while (line.chars.length > 0 && line.chars.at(-1)!.right + dots > limit + 0.01) line.chars.pop();
        const x = line.chars.at(-1)?.right ?? line.x;
        line.right = x + dots;
        line.chars.push({ text: "…", x, right: line.right });
      });
      lines = shown;
    }

    /** The line in stretches the PDF's fonts can and can't draw, so one emoji doesn't make the
     *  whole name a picture. */
    const runsOf = (line: Line) => {
      const runs: { text: string; x: number; right: number; drawable: boolean }[] = [];
      if (rightToLeft) return [{ text: line.chars.map((c) => c.text).join(""), x: line.x, right: line.right, drawable: false }];
      const chars = [...line.chars];
      while (chars.at(-1)?.text === " ") chars.pop();
      for (const char of chars) {
        const last = runs.at(-1);
        const drawable = char.text === " " ? last?.drawable ?? true : canDraw(char.text, bold);
        if (last?.drawable === drawable) {
          last.text += char.text;
          last.right = char.right;
        } else runs.push({ ...char, drawable });
      }
      return runs;
    };

    const metrics = scratch.measureText("x");
    const decoration = decorationOf(host);
    for (const line of lines) {
      if (!onSheet({ x: line.x, y: line.y, w: line.right - line.x, h: line.h })) continue;
      const ascent = metrics.fontBoundingBoxAscent, descent = metrics.fontBoundingBoxDescent;
      const baseline = line.y + (line.h - ascent - descent) / 2 + ascent;
      for (const run of runsOf(line)) {
        if (!run.drawable) {
          drawTextPicture(run.text, css, { x: run.x, baseline, w: run.right - run.x, size }, parent, opacity);
          continue;
        }
        const lean = css.fontStyle === "normal" ? 0 : -OBLIQUE_SKEW;
        add(parent, "text", {
          ...(lean ? { x: 0, y: 0, transform: `matrix(1 0 ${lean} 1 ${run.x} ${baseline})` } : { x: run.x, y: baseline }),
          "font-family": "Inter", "font-size": size, "font-weight": bold ? 700 : 400,
          fill: rgb, ...(alpha * opacity < 1 ? { "fill-opacity": alpha * opacity } : {}),
          // PDF text isn't kerned, so it is stretched to the width it has on the canvas.
          ...(run.text.length > 1 ? { textLength: run.right - run.x } : {}),
          "xml:space": "preserve",
        }).textContent = run.text;
      }
      for (const kind of decoration) {
        const y = kind === "underline" ? baseline + size * 0.12 : baseline - size * 0.3;
        add(parent, "line", { x1: line.x, x2: line.right, y1: y, y2: y, "stroke-width": Math.max(size * 0.07, 0.4), ...paint("stroke", css.color, opacity) });
      }
    }
  }

  /** Underline and strike-through also apply to everything inside the element that has them. */
  const decorationOf = (host: Element) => {
    const kinds = new Set<string>();
    for (let el: Element | null = host; el && el !== viewport; el = el.parentElement) {
      for (const kind of getComputedStyle(el).textDecorationLine.split(" ")) if (kind === "underline" || kind === "line-through") kinds.add(kind);
    }
    return kinds;
  };

  function drawBox(css: CSSStyleDeclaration, b: Box, parent: Element, opacity: number, scale: number): Radius {
    const [across, down = across] = css.borderTopLeftRadius.split(" ");
    const radiusOf = (value: string, side: number) => Math.min((parseFloat(value) || 0) * (value.endsWith("%") ? side / 100 : scale), side / 2);
    const radius = { x: radiusOf(across, b.w), y: radiusOf(down, b.h) };
    // "9999px" makes a pill or a circle, not an ellipse.
    if (!across.endsWith("%")) radius.x = radius.y = Math.min(radius.x, radius.y);
    const background = paint("fill", css.backgroundColor, opacity);
    if (background.fill !== "none") addBox(parent, b, radius, background);

    const sides = (["Top", "Right", "Bottom", "Left"] as const).map((side) => ({
      width: css[`border${side}Style`] === "none" ? 0 : parseFloat(css[`border${side}Width`]) * scale,
      color: css[`border${side}Color`],
      style: css[`border${side}Style`],
    }));
    const dash = (s: { width: number; style: string }) =>
      // Chrome's own lengths: thin borders get relatively longer dashes.
      s.style === "dashed" ? (s.width >= 3 * scale ? `${s.width * 2} ${s.width}` : `${s.width * 3} ${s.width * 2}`) : s.style === "dotted" ? `${s.width} ${s.width}` : undefined;
    const [top] = sides;
    if (sides.every((s) => s.width === top.width && s.color === top.color && s.style === top.style)) {
      const stroke = paint("stroke", top.color, opacity);
      if (top.width > 0 && stroke.stroke !== "none") {
        const half = top.width / 2;
        const middle = { x: b.x + half, y: b.y + half, w: Math.max(0, b.w - top.width), h: Math.max(0, b.h - top.width) };
        addBox(parent, middle, inset(radius, half), {
          fill: "none", ...stroke, "stroke-width": top.width, "stroke-dasharray": dash(top),
        });
      }
    } else {
      sides.forEach((s, i) => {
        const stroke = paint("stroke", s.color, opacity);
        if (s.width === 0 || stroke.stroke === "none") return;
        const half = s.width / 2;
        const [x1, y1, x2, y2] = [
          [b.x, b.y + half, b.x + b.w, b.y + half], [b.x + b.w - half, b.y, b.x + b.w - half, b.y + b.h],
          [b.x, b.y + b.h - half, b.x + b.w, b.y + b.h - half], [b.x + half, b.y, b.x + half, b.y + b.h],
        ][i];
        add(parent, "line", { x1, y1, x2, y2, ...stroke, "stroke-width": s.width, "stroke-dasharray": dash(s) });
      });
    }
    return radius;
  }

  function drawBullet(li: Element, css: CSSStyleDeclaration, parent: Element, opacity: number, scale: number) {
    const range = document.createRange();
    range.selectNodeContents(li);
    const first = [...range.getClientRects()].find((r) => r.width > 0 && r.height > 0);
    if (!first || css.listStyleType === "none") return;
    const line = boxOf(first);
    const size = parseFloat(css.fontSize) * scale;
    const { rgb } = colorOf(css.color);
    if (css.listStyleType === "decimal") {
      const list = li.parentElement!;
      const number = `${((list as HTMLOListElement).start || 1) + [...list.children].filter((c) => c.tagName === "LI").indexOf(li)}.`;
      scratch.font = `${css.fontWeight} ${size}px Inter`;
      add(parent, "text", {
        x: line.x - scratch.measureText(`${number} `).width, y: line.y + line.h / 2 + size * 0.36,
        "font-family": "Inter", "font-size": size, "font-weight": Number(css.fontWeight) >= 600 ? 700 : 400, fill: rgb, "fill-opacity": opacity,
      }).textContent = number;
    } else {
      add(parent, "circle", { cx: line.x - size * 0.75, cy: line.y + line.h / 2 + size * 0.03, r: size * 0.18, fill: rgb, "fill-opacity": opacity });
    }
  }

  function drawImage(img: HTMLImageElement, css: CSSStyleDeclaration, b: Box, parent: Element, opacity: number) {
    if (!img.naturalWidth || !img.naturalHeight || b.w === 0 || b.h === 0) return;
    const fit = css.objectFit === "contain" || css.objectFit === "cover"
      ? Math[css.objectFit === "contain" ? "min" : "max"](b.w / img.naturalWidth, b.h / img.naturalHeight) : 0;
    const w = fit ? img.naturalWidth * fit : b.w, h = fit ? img.naturalHeight * fit : b.h;
    const canvas = document.createElement("canvas");
    const scale = Math.min(PICTURE_SCALE, 4000 / Math.max(b.w, b.h));
    canvas.width = Math.ceil(b.w * scale);
    canvas.height = Math.ceil(b.h * scale);
    const ctx = canvas.getContext("2d")!;
    ctx.scale(scale, scale);
    ctx.globalAlpha = opacity;
    ctx.drawImage(img, (b.w - w) / 2, (b.h - h) / 2, w, h);
    add(parent, "image", { x: b.x, y: b.y, width: b.w, height: b.h, href: canvas.toDataURL("image/png") });
  }

  /** How much an element is scaled by its own transform. */
  const scaleOf = (css: CSSStyleDeclaration) => css.transform === "none" ? 1 : new DOMMatrix(css.transform).a || 1;
  const layerOf = (el: Element) => {
    const css = getComputedStyle(el);
    return css.position === "static" ? { positioned: false, z: 0 } : { positioned: true, z: parseInt(css.zIndex) || 0 };
  };

  function drawHtml(el: Element, parent: Element, inherited: number, outerScale: number) {
    if (el.hasAttribute("data-print-hide")) return;
    const css = getComputedStyle(el);
    if (css.display === "none") return;
    const opacity = inherited * Number(css.opacity);
    if (opacity === 0) return;
    const scale = outerScale * scaleOf(css);
    const visible = css.visibility !== "hidden";
    if (el instanceof SVGElement) {
      if (visible) drawSvg(el, parent, opacity, scale);
      return;
    }
    const b = boxOf(el.getBoundingClientRect());
    const cuts = [css.overflowX, css.overflowY].some((v) => v !== "visible");
    if (cuts && !onSheet(b)) return;
    let into = parent;
    if (visible && css.display !== "contents") {
      const radius = drawBox(css, b, parent, opacity, scale);
      if (el instanceof HTMLImageElement) return drawImage(el, css, b, parent, opacity);
      if (css.display === "list-item") drawBullet(el, css, parent, opacity, scale);
      const overflows = el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1;
      if (cuts && (radius.x > 0 || (overflows && css.textOverflow !== "ellipsis"))) {
        const [top, right, bottom, left] = (["Top", "Right", "Bottom", "Left"] as const).map((side) => parseFloat(css[`border${side}Width`]) * scale);
        into = clipped(parent, { x: b.x + left, y: b.y + top, w: Math.max(0, b.w - left - right), h: Math.max(0, b.h - top - bottom) }, inset(radius, Math.max(top, left)));
      }
    }
    // Positioned children are drawn over the rest, by z-index.
    const over: { child: Element; z: number }[] = [];
    for (const child of el.childNodes) {
      if (child instanceof Text) drawText(child, into, opacity, scale);
      else if (child instanceof Element) {
        const { positioned, z } = layerOf(child);
        if (positioned) over.push({ child, z });
        else drawHtml(child, into, opacity, scale);
      }
    }
    for (const { child } of over.sort((a, c) => a.z - c.z)) drawHtml(child, into, opacity, scale);
  }

  // Devices, rooms, notes, cables and cable labels share one stacking order, wherever they
  // are in the page: a note can sit between cables and devices.
  const items: { el: Element; z: number }[] = [];
  const collect = (el: Element) => { if (filter(el)) items.push({ el, z: layerOf(el).z }); };
  for (const el of viewport.querySelectorAll(".react-flow__edges > svg, .react-flow__node")) collect(el);
  const labels = viewport.querySelector(".react-flow__edgelabel-renderer");
  if (labels) for (const el of labels.children) if (filter(el)) items.push({ el, z: layerOf(labels).z });
  const sheet = clipped(scene, { x: 0, y: 0, w: width, h: height });
  for (const { el } of items.sort((a, b) => a.z - b.z)) drawHtml(el, sheet, 1, zoom);
  return scene;
}
