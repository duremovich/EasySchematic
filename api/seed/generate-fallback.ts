import { DEVICE_TEMPLATES, CARD_TEMPLATES } from "../../src/deviceLibrary";
import { existsSync, readFileSync, writeFileSync } from "fs";
import { fileURLToPath } from "url";
import path from "path";
import { planCommunityTypesWrite } from "./communityTypesBake";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const outPath = path.resolve(__dirname, "../../src/deviceLibrary.fallback.json");
const typesOutPath = path.resolve(__dirname, "../../src/communityTypes.fallback.json");

const allTemplates = [...DEVICE_TEMPLATES, ...CARD_TEMPLATES];
writeFileSync(outPath, JSON.stringify(allTemplates, null, 2), "utf-8");
console.log(`Generated ${outPath} (${DEVICE_TEMPLATES.length} devices + ${CARD_TEMPLATES.length} cards = ${allTemplates.length} templates)`);

// Community types live in D1, not in code, so they're baked from the live API. A failed
// fetch (offline, API down) keeps the committed file rather than wiping it.
// The file is only rewritten when the content really changed, so builds leave a clean tree.
// FALLBACK_TYPES_URL points it elsewhere (a local API, a self-hosted one), "off" skips it.
// --skip-types does the same as "off"; `predev` uses it because a flag, unlike an inline
// env var, also works in Windows shells.
const typesUrl = process.argv.includes("--skip-types")
  ? "off"
  : (process.env.FALLBACK_TYPES_URL ?? "https://api.easyschematic.live/types");

async function bakeCommunityTypes(): Promise<void> {
  if (typesUrl === "off") {
    console.log(`Skipped community types; kept ${typesOutPath}`);
    return;
  }
  try {
    const res = await fetch(typesUrl, { signal: AbortSignal.timeout(10_000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const body: unknown = await res.json();
    if (!Array.isArray(body)) throw new Error("response is not a list");
    const plan = planCommunityTypesWrite(existsSync(typesOutPath) ? readFileSync(typesOutPath, "utf-8") : null, body);
    if (plan.write) {
      writeFileSync(typesOutPath, plan.text, "utf-8");
      console.log(`Generated ${typesOutPath} (community types from ${typesUrl})`);
    } else {
      console.log(`Community types unchanged; left ${typesOutPath} untouched`);
    }
  } catch (err) {
    if (!existsSync(typesOutPath)) writeFileSync(typesOutPath, "[]\n", "utf-8");
    const kept = (JSON.parse(readFileSync(typesOutPath, "utf-8")) as unknown[]).length;
    console.warn(`Couldn't fetch community types from ${typesUrl} (${(err as Error).message}); kept ${kept} in ${typesOutPath}`);
  }
}

void bakeCommunityTypes();
