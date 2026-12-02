import { defineConfig } from 'vite';
import basicSsl from '@vitejs/plugin-basic-ssl';

// Camera, gyroscope, GPS and WebXR work only over HTTPS (or on localhost).
// `pnpm dev:https` serves the game over HTTPS on the local network so it can be
// opened on a phone; the browser will warn about the self-signed certificate.
export default defineConfig(({ mode }) => ({
  plugins: mode === 'https' ? [basicSsl()] : [],
  server: { host: true },
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 2500,
  },
}));
