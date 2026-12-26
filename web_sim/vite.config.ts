import fs from 'node:fs';
import path from 'node:path';
import { defineConfig, type Plugin } from 'vite';

const basePath = process.env.VITE_BASE_PATH || '/';
const simServerProxy = process.env.SIM_SERVER_PROXY || '';

/**
 * Emits `dist/admin/index.html` and `dist/404.html` from the built `dist/index.html`
 * so static hosts (like GitHub Pages at `/3DSim/admin`) serve the SPA cleanly with
 * HTTP 200 instead of a static host 404.
 */
function emitStaticAdminRoute(): Plugin {
  let outDir = 'dist';
  return {
    name: 'emit-static-admin-route',
    configResolved(config) {
      outDir = path.resolve(config.root, config.build.outDir);
    },
    closeBundle() {
      const indexHtml = path.join(outDir, 'index.html');
      if (!fs.existsSync(indexHtml)) return;
      const html = fs.readFileSync(indexHtml, 'utf8');
      const adminDir = path.join(outDir, 'admin');
      fs.mkdirSync(adminDir, { recursive: true });
      fs.writeFileSync(path.join(adminDir, 'index.html'), html, 'utf8');
      fs.writeFileSync(path.join(outDir, '404.html'), html, 'utf8');
    },
  };
}

export default defineConfig({
  base: basePath,
  plugins: [emitStaticAdminRoute()],
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: false,
    ...(simServerProxy
      ? {
          proxy: {
            '/api': { target: simServerProxy, changeOrigin: true },
            '/ws': { target: simServerProxy, ws: true, changeOrigin: true },
          },
        }
      : {}),
  },
  preview: {
    host: '127.0.0.1',
    port: 4173,
    strictPort: false,
  },
  build: {
    target: 'es2022',
    sourcemap: process.env.VITE_SOURCEMAP === 'true',
    chunkSizeWarningLimit: 2600,
    rollupOptions: {
      output: {
        manualChunks: {
          three: ['three'],
          rapier: ['@dimforge/rapier3d-compat'],
        },
      },
    },
  },
  optimizeDeps: {
    exclude: ['@dimforge/rapier3d-compat'],
  },
});
