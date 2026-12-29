import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react()],
  // Saved recordings are only for the static demo.
  publicDir: process.env.VITE_DEMO === '1' ? 'public-demo' : 'public',
  server: { proxy: { '/api': 'http://localhost:4300', '/login': 'http://localhost:4300' } },
});
