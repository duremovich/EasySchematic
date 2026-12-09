/**
 * Dark-mode tint coverage oracle.
 *
 * The app's dark mode is a CSS override map in src/index.css: it re-maps the
 * light Tailwind utilities that components actually use (bg-white, bg-gray-*,
 * bg-neutral-*, and — since the dark-toolbar audit of Nov 2026 — the
 * blue/violet/sky/amber/red/green/yellow/emerald/purple tint scales plus the
 * white opacity variants) onto dark theme tokens defined in src/theme.css.
 * Anything that escapes the map renders with its light colour in dark mode:
 * that is how the print sheet toolbar (bg-blue-50), the Print View bar, the
 * sheet zoom control (bg-white/90) and the inactive page-tab chips
 * (bg-violet-50 / bg-sky-50) all shipped light-on-dark.
 *
 * This oracle scans every component source file for light-tinted utilities and
 * fails when a usage has none of the three sanctioned dark-mode handlings:
 *   1. a matching override selector in src/index.css (`.dark .bg-blue-50`,
 *      optionally scoped with `:not(.react-flow__node *)` — canvas content
 *      like the deliberately-amber NoteNode keeps its paper look that way),
 *   2. an explicit `dark:` variant on the same source line (the DeviceEditor
 *      `bg-blue-50 dark:bg-blue-900/20` pattern), or
 *   3. a file-level exemption (LandingPage is pre-app marketing chrome).
 *
 * It also pins the print/export contract: every --tint-* token the .dark theme
 * defines must be reset to its light value in BOTH neutralization blocks
 * ([data-export-capturing] and @media print), so dark tints never bleed into
 * exported images or onto paper.
 */
import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

const ROOT = join(__dirname, "..");
const INDEX_CSS = readFileSync(join(ROOT, "index.css"), "utf8");
const THEME_CSS = readFileSync(join(ROOT, "theme.css"), "utf8");

/** Files that legitimately carry light utilities without dark handling. */
const EXEMPT_FILES = [/LandingPage\.tsx$/];

/**
 * A utility "needs dark handling" when it paints a LIGHT background/border/ring
 * (hue steps 50–300, or mostly-opaque white) or a DARK-FACING text colour (hue
 * steps 600+), i.e. exactly the utilities that read wrong on dark surfaces.
 */
function needsDarkHandling(token: string): boolean {
  const whiteMatch = /^(?:hover:)?bg-white(?:\/(\d+))?$/.exec(token);
  if (whiteMatch) {
    // Plain bg-white is covered by the original map; low-alpha white is a
    // deliberate tint on already-dark hosts (UpdatePill, PatchPanelRenderer).
    const alpha = whiteMatch[1];
    return alpha !== undefined && Number(alpha) >= 50;
  }
  const stepMatch = /-(\d{2,3})(?:\/(\d+))?$/.exec(token);
  if (!stepMatch) return false;
  const step = Number(stepMatch[1]);
  if (/^(?:hover:)?bg-/.test(token)) return step <= 300;
  if (/^(?:hover:|disabled:)?text-/.test(token)) return step >= 600;
  if (/^(?:hover:|focus:)?(?:border|ring)-/.test(token)) return step <= 300;
  return false;
}

/** CSS-escape a Tailwind utility into its generated-selector form. */
const cssEscape = (token: string) => token.replace(/:/g, "\\:").replace(/\//g, "\\/");

interface SourceFile {
  path: string;
  /** Tokens that still need a override, paired with their source lines. */
  offenders: Array<{ token: string; line: number; text: string }>;
}

function scanSourceFiles(): SourceFile[] {
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir)) {
      const p = join(dir, entry);
      if (statSync(p).isDirectory()) {
        if (entry === "__tests__" || entry === "devices") continue;
        walk(p);
        continue;
      }
      if (/\.(tsx|ts)$/.test(entry)) files.push(p);
    }
  };
  walk(ROOT);

  const results: SourceFile[] = [];
  for (const path of files) {
    if (EXEMPT_FILES.some((re) => re.test(path))) continue;
    const lines = readFileSync(path, "utf8").split("\n");
    const offenders: SourceFile["offenders"] = [];
    lines.forEach((text, i) => {
      if (/^\s*(\/\/|\*|\/\*)/.test(text)) return; // comment lines only
      // Explicit dark: pairings are sanctioned inline — drop them first.
      const stripped = text.replace(/dark:[a-z:]+\S+/g, "");
      for (const m of stripped.matchAll(
        /(?<![\w:-])((?:hover:|focus:|disabled:)?(?:bg|text|border|ring)-(?:white(?:\/\d+)?|(?:gray|neutral|slate|stone|zinc|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-\d{2,3}(?:\/\d+)?))\b/g,
      )) {
        const token = m[1];
        if (needsDarkHandling(token) && !INDEX_CSS.includes(`.dark .${cssEscape(token)}`)) {
          offenders.push({ token, line: i + 1, text: text.trim().slice(0, 120) });
        }
      }
    });
    if (offenders.length) results.push({ path: path.replace(ROOT, "src"), offenders });
  }
  return results;
}

/** Every --tint-* var the .dark theme defines must reset in print AND export. */
function tintVarNeutralization(): { missingInExport: string[]; missingInPrint: string[] } {
  const darkBlock = /\.dark\s*\{([\s\S]*?)\}/.exec(THEME_CSS)?.[1] ?? "";
  const tintVars = [...darkBlock.matchAll(/(--tint-[\w-]+)\s*:/g)].map((m) => m[1]);

  // The neutralization blocks are the var-reset runs around "--color-bg: #ffffff".
  const resetRuns = [...INDEX_CSS.matchAll(/--color-bg: #ffffff[\s\S]*?\n\s*\}/g)].map((m) => m[0]);
  expect(resetRuns.length, "expected exactly the export + print reset blocks").toBe(2);
  const [exportBlock, printBlock] = resetRuns;

  return {
    missingInExport: tintVars.filter((v) => !exportBlock.includes(v)),
    missingInPrint: tintVars.filter((v) => !printBlock.includes(v)),
  };
}

describe("dark-mode tint override coverage", () => {
  it("every light-tinted utility in component sources has a .dark override or an inline dark: pairing", () => {
    const offenders = scanSourceFiles();
    const summary = offenders
      .map(
        (f) =>
          `${f.path}\n` +
          f.offenders.map((o) => `  ${o.line}: ${o.token} — ${o.text}`).join("\n"),
      )
      .join("\n");
    expect(offenders, `utilities without dark handling:\n${summary}`).toEqual([]);
  });

  it("every .dark tint token resets to its light value for image/PDF export and for print", () => {
    const { missingInExport, missingInPrint } = tintVarNeutralization();
    expect(missingInExport, "tint vars missing from [data-export-capturing] reset").toEqual([]);
    expect(missingInPrint, "tint vars missing from @media print reset").toEqual([]);
  });

  it("canvas node content (NoteNode sticky notes) is exempted from the amber tint overrides", () => {
    // Sticky notes are drawing content, deliberately amber on both themes —
    // their utilities must keep working inside .react-flow__node, which the
    // index.css overrides grant via :not(.react-flow__node *) scoping.
    expect(INDEX_CSS).toMatch(/\.dark \.bg-amber-50:not\(\.react-flow__node \*\)/);
    expect(INDEX_CSS).toMatch(/\.dark \.text-amber-800:not\(\.react-flow__node \*\)/);
  });
});
