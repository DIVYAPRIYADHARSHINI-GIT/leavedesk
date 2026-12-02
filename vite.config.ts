import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

// LeaveDesk is a frontend-only single-page app. All data access goes through src/services,
// which uses the localStorage mock backend unless VITE_API_BASE_URL is set at build time.
// Test configuration lives in vitest.config.ts.
export default defineConfig({
  plugins: [react(), tailwindcss()],
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 700,
  },
});
