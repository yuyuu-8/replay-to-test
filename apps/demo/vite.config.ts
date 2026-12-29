import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react()],
  // The runner reaches the demo from a container, through host.docker.internal.
  server: { allowedHosts: ['host.docker.internal'] },
  preview: { allowedHosts: ['host.docker.internal'] },
});
