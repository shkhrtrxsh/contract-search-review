import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  esbuild: { jsx: 'automatic' },
  server: { host: '127.0.0.1', port: Number(process.env.WEB_PORT || 5173), strictPort: true,
    proxy: { '/graphql': `http://127.0.0.1:${process.env.API_PORT || 4000}` },
  },
});
