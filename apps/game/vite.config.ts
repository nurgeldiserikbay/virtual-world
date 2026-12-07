import { defineConfig } from 'vite';
import basicSsl from '@vitejs/plugin-basic-ssl';
import { createRequire } from 'node:module';

// OpenCV's version goes into its URL: the service worker keeps the file for good and fetches it again only for a new version.
const cvVersion = (createRequire(import.meta.url)('@techstark/opencv-js/package.json') as { version: string }).version;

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
  define: { __BUILD__: JSON.stringify(new Date().toISOString().slice(0, 16)), __CV_VERSION__: JSON.stringify(cvVersion) },
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 2500,
  },
}));
