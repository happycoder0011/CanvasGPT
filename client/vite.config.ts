import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import { readFileSync } from 'fs';
import { createHash } from 'crypto';

/**
 * Emits dist/sw.js: the template in sw/sw.template.js plus the app-shell file list
 * (entry chunk + its static imports + CSS), versioned by a hash of those names.
 */
function pwaPrecache(): Plugin {
  return {
    name: 'canvasgpt-pwa-precache',
    apply: 'build',
    generateBundle(_opts, bundle) {
      const shell = new Set<string>();
      const visit = (file: string) => {
        const c = bundle[file];
        if (!c || shell.has(file) || c.type !== 'chunk') return;
        shell.add(file);
        c.imports.forEach(visit);
        const css = (c as { viteMetadata?: { importedCss?: Set<string> } }).viteMetadata?.importedCss;
        css?.forEach((f) => shell.add(f));
      };
      for (const [file, c] of Object.entries(bundle)) if (c.type === 'chunk' && c.isEntry) visit(file);
      const urls = [...shell].sort().map((f) => `/${f}`);
      const version = createHash('sha1').update(urls.join('|')).digest('hex').slice(0, 10);
      const tpl = readFileSync(path.resolve(__dirname, 'sw/sw.template.js'), 'utf8');
      this.emitFile({
        type: 'asset',
        fileName: 'sw.js',
        source: tpl.replace('__VERSION__', version).replace('__PRECACHE__', JSON.stringify(urls)),
      });
    },
  };
}

const pkg = JSON.parse(readFileSync(path.resolve(__dirname, 'package.json'), 'utf8')) as { version: string };

/**
 * onnxruntime-web ships a 14–27 MB WASM binary. Vite would otherwise copy it
 * into dist/assets (Cloudflare Pages rejects files over 25 MB). The voice
 * worker fetches it from jsDelivr on first use instead.
 */
const ORT_WASM_CDN = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.0-dev.20260914-8d85527a0/dist/';

function onnxWasmFromCdn(): Plugin {
  const hashed = /new URL\("\/assets\/(ort-wasm-simd-threaded(?:\.[a-z]+)?)(?:-[A-Za-z0-9]+)?\.wasm",\s*import\.meta\.url\)\.href/g;
  return {
    name: 'onnx-wasm-cdn',
    apply: 'build',
    renderChunk(code) {
      if (!code.includes('ort-wasm-simd-threaded')) return null;
      const next = code.replace(hashed, (_m, base: string) => JSON.stringify(`${ORT_WASM_CDN}${base}.wasm`));
      return next === code ? null : { code: next, map: null };
    },
    generateBundle(_opts, bundle) {
      for (const fileName of Object.keys(bundle)) {
        if (fileName.endsWith('.wasm') && fileName.includes('ort-wasm')) delete bundle[fileName];
      }
    },
  };
}

export default defineConfig({
  plugins: [react(), pwaPrecache(), onnxWasmFromCdn()],
  // Lets parallel dev servers on one checkout avoid sharing the dep-optimizer cache.
  ...(process.env.VITE_CACHE_DIR ? { cacheDir: process.env.VITE_CACHE_DIR } : {}),
  // jsPDF is loaded lazily for PDF export; pre-bundle it so dev doesn't reload on first use.
  // transformers.js is loaded only from the voice worker, never the main bundle.
  optimizeDeps: { include: ['jspdf'], exclude: ['@huggingface/transformers'] },
  worker: { format: 'es', plugins: () => [onnxWasmFromCdn()] },

  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
  },
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  build: {
    outDir: '../dist',
    emptyOutDir: true,
  },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts', 'src/**/*.test.tsx', '../functions/**/*.test.ts'],
  },
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://localhost:3001',
        changeOrigin: true,
      },
    },
  },
});
