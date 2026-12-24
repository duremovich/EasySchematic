import { defineConfig, devices } from "@playwright/test";

/**
 * Thin integration/visual layer for the routing system. The headless harness
 * (src/routingHarness) is the rule oracle; this only confirms the real app boots,
 * mounts the canvas, routes without throwing, and surfaces no console errors.
 *
 * One-time setup: `npm run test:e2e:install` (downloads Chromium), then `npm run test:e2e`.
 *
 * Outside CI this reuses whatever already runs on 5173, which may be another checkout. Set
 * E2E_PORT to test this one for certain: it starts its own server there, or fails if the
 * port is taken.
 */
const ownPort = process.env.E2E_PORT;
const url = `http://localhost:${ownPort || 5173}`;

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: "list",
  outputDir: "./e2e/test-results",
  use: {
    baseURL: url,
    trace: "on-first-retry",
    screenshot: "only-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: {
    // PowerShell-safe: a single command, no && chaining.
    command: ownPort ? `npm run dev -- --port ${ownPort} --strictPort` : "npm run dev",
    url,
    reuseExistingServer: !process.env.CI && !ownPort,
    timeout: 120_000,
  },
});
