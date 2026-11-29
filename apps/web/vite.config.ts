import { defineConfig } from 'vite';

// The browser always calls /api/*; Vite forwards it to the Fastify API.
// In docker compose API_PROXY_TARGET points at the api service.
const target = process.env['API_PROXY_TARGET'] ?? 'http://localhost:3000';
const proxy = {
  '/api': {
    target,
    changeOrigin: true,
    rewrite: (path: string) => path.replace(/^\/api/, ''),
  },
};

export default defineConfig({
  server: { port: 5173, host: true, proxy },
  preview: { port: 5173, host: true, proxy },
});
