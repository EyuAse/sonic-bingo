import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  base: '/',
  build: {
    target: ['es2020', 'chrome87', 'safari14'],
    outDir: 'dist',
    assetsDir: 'assets',
    sourcemap: false
  },
  server: {
    host: '0.0.0.0',
    port: 3000,
    open: false,
    cors: true,
    allowedHosts: true as any,
    proxy: {
      '/api': {
        target: `http://localhost:${process.env.PORT || 5000}`,
        changeOrigin: true,
        secure: false
      },
      '/socket.io': {
        target: `http://localhost:${process.env.PORT || 5000}`,
        ws: true,
        changeOrigin: true
      }
    }
  }
});
