import { defineConfig } from 'vite';

const basePath = process.env.VITE_BASE_PATH || '/';
const simServerProxy = process.env.SIM_SERVER_PROXY || '';

export default defineConfig({
  base: basePath,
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
