import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  base: './',
  plugins: [react()],
  server: {
    port: 5173,
    fs: { allow: ['..'] }, // bản chạy trong trình duyệt lấy mã từ ../core, ../api, ../data
    proxy: {
      '/curripath-api': {
        target: 'http://localhost:8000',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/curripath-api/, '/api'),
      },
    },
  },
});
