/// <reference types="vitest" />
import { defineConfig } from 'vite';
import basicSsl from '@vitejs/plugin-basic-ssl';


// Camera, gyroscope, GPS and WebXR work only over HTTPS (or on localhost).
// `pnpm dev:https` serves the game over HTTPS on the local network so it can be
// opened on a phone; the browser will warn about the self-signed certificate.
export default defineConfig(({ mode }) => ({
  plugins: mode === 'https' ? [basicSsl()] : [],
  server: {
    host: true,
    // apps/server runs on :8787 (`pnpm dev:server`); REST and WebSocket go through here.
    proxy: { '/api': { target: 'http://localhost:8787', ws: true } },
  },
  preview: {
    proxy: { '/api': { target: 'http://localhost:8787', ws: true } },
  },
  // A label for error reports: which build the player runs.
  define: { __BUILD__: JSON.stringify(new Date().toISOString().slice(0, 16)) },
  // Browser checks in e2e/ run with Playwright (`pnpm e2e`), not here.
  test: { exclude: ['e2e/**', 'node_modules/**', 'dist/**'] },
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 2500,
  },
}));
