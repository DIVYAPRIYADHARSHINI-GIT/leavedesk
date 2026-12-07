import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

// All data access goes through src/services, which uses the localStorage mock backend unless
// VITE_API_BASE_URL is set at build time (`npm run build:vercel` sets it to /api for the live demo,
// whose API is in server/). Test configuration lives in vitest.config.ts.
export default defineConfig({
  plugins: [react(), tailwindcss()],
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 700,
  },
});
