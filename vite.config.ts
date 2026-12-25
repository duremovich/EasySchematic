import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'
import path from 'path'
import os from 'os'
import { readFileSync, readdirSync } from 'fs'
import { execSync } from 'child_process'

// Use temp dir for cache to avoid file-locking issues
const cacheDir = path.join(os.tmpdir(), 'vite-easyschematic')

const pkg = JSON.parse(readFileSync('./package.json', 'utf-8'))

let gitHash = 'unknown'
try {
  gitHash = execSync('git rev-parse --short HEAD', { encoding: 'utf-8' }).trim()
} catch { /* not a git repo or git not available */ }

// The live site only lets pictures, fonts, styles and workers load from where public/_headers
// says. The dev server sends those rules too, or a breach works here and fails once deployed
// (#186). Not its script and connection rules, which don't fit the dev server.
const liveCsp = /Content-Security-Policy: (.+)/.exec(readFileSync('./public/_headers', 'utf-8'))![1]
const devCsp = liveCsp.split(';').map((rule) => rule.trim()).filter((rule) => /^(img|font|style|worker)-src/.test(rule)).join('; ')

// Fonts, character maps and the scan decoder the PDF reader fetches when a file needs them
// (src/pdfPages.ts). It asks for them by name, so they can't be bundled.
function pdfReaderFiles(): Plugin {
  const root = path.resolve('node_modules/pdfjs-dist')
  const files = new Map<string, string>()
  for (const dir of ['cmaps', 'standard_fonts', 'wasm']) {
    for (const name of readdirSync(path.join(root, dir))) {
      if (!name.endsWith('.wasm')) files.set(`pdfjs/${dir}/${name}`, path.join(root, dir, name))
    }
  }
  return {
    name: 'pdf-reader-files',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const file = files.get((req.url ?? '').split('?')[0].slice(1))
        if (!file) return next()
        res.setHeader('Content-Type', file.endsWith('.js') ? 'text/javascript' : 'application/octet-stream')
        res.end(readFileSync(file))
      })
    },
    generateBundle() {
      for (const [fileName, file] of files) this.emitFile({ type: 'asset', fileName, source: readFileSync(file) })
    },
  }
}

export default defineConfig({
  server: { headers: { 'Content-Security-Policy': devCsp } },
  // Resolve TypeScript sources before .js so stale emitted .js shadows can't silently win.
  resolve: {
    extensions: ['.mjs', '.mts', '.ts', '.tsx', '.js', '.jsx', '.json'],
  },
  plugins: [
    react(),
    pdfReaderFiles(),
    VitePWA({
      // 'prompt' lets src/sw-register.ts decide what to do when a new SW
      // arrives — show a pill when the user's active, silent-reload when
      // they're idle. 'autoUpdate' would swallow onNeedRefresh and force a
      // silent reload on every update, even mid-interaction.
      registerType: 'prompt',
      // We call registerSW() manually from src/main.tsx; don't let the plugin
      // auto-inject a second registration script.
      injectRegister: false,
      workbox: {
        // No skipWaiting/clientsClaim — those would auto-activate the new SW
        // and immediately reload via vite-plugin-pwa's controlling listener,
        // which races our pill out of existence. The pill (src/sw-register.ts
        // → updateSW(true)) is now what skips waiting and reloads, on the
        // user's terms or after they go idle.
        maximumFileSizeToCacheInBytes: 4 * 1024 * 1024,
        globPatterns: ['**/*.{js,css,html,svg,png,ttf,json}'],
        globIgnores: [
          '**/deviceLibrary.fallback.json',
          '**/og-image.png',
          '**/github-social.png',
          '**/landing-screenshot.png',
          '**/email-logo.png',
          // The PDF reader is big, and few people import PDFs.
          'pdfjs/**',
          '**/pdf.worker*',
          '**/pdfPages*',
        ],
      },
      manifest: {
        name: 'EasySchematic — AV Signal Flow Diagram Tool',
        short_name: 'EasySchematic',
        description: 'Design audio/video signal flow diagrams for broadcast, live production, and AV integration.',
        theme_color: '#0f172a',
        background_color: '#0f172a',
        display: 'standalone',
        scope: '/',
        start_url: '/',
        icons: [
          { src: 'pwa-192x192.png', sizes: '192x192', type: 'image/png' },
          { src: 'pwa-512x512.png', sizes: '512x512', type: 'image/png' },
          { src: 'pwa-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
          { src: 'favicon.svg', sizes: 'any', type: 'image/svg+xml' },
        ],
      },
    }),
  ],
  cacheDir,
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
    __BUILD_HASH__: JSON.stringify(gitHash),
  },
})
