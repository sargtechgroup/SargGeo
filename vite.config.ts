import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { createApiApp } from './server/app.ts';

function geoCenterApiPlugin(): Plugin {
  return {
    name: 'my-geocenter-api',
    configureServer(server) {
      const apiApp = createApiApp();
      server.middlewares.use((req, res, next) => {
        if (req.url && req.url.startsWith('/api/')) {
          apiApp(req as never, res as never, next);
        } else {
          next();
        }
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), geoCenterApiPlugin()],
  server: {
    port: 5173,
  },
});
