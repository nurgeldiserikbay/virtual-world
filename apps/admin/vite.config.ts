import { defineConfig } from 'vite';

// The admin panel talks to the same API (`pnpm dev:server`, port 8787).
const proxy = { '/api': { target: 'http://localhost:8787' } };

export default defineConfig({
  server: { proxy },
  preview: { proxy },
  build: { target: 'es2022' },
});
