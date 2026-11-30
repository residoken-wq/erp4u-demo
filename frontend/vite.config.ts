import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  server: {
    host: true, // Cho phep Docker map port
    port: 5173,
    allowedHosts: ['localhost:3000'],
    proxy: {
      '/api': {
        target: 'http://localhost:3999',
        changeOrigin: true,
      },
    },
  },
  build: {
    minify: false, // Tắt minify để tránh treo RAM trên VPS yếu
    sourcemap: false,
    reportCompressedSize: false, // Tắt tính toán gzip size để tăng tốc build
    rollupOptions: {
      output: {
        manualChunks(id) {
          const nid = id.replace(/\\/g, '/');
          if (!nid.includes('/node_modules/')) {
            return;
          }
          if (/\/node_modules\/(@ant-design\/plots|@antv|recharts|d3-[a-z0-9-]+|d3|internmap)\//.test(nid)) {
            return 'vendor-charts';
          }
          if (/\/node_modules\/(ckeditor5|@ckeditor)\//.test(nid)) {
            return 'vendor-ckeditor';
          }
          if (/\/node_modules\/(exceljs|file-saver)\//.test(nid)) {
            return 'vendor-exceljs';
          }
          if (/\/node_modules\/(jspdf|fflate)\//.test(nid)) {
            return 'vendor-jspdf';
          }
          if (/\/node_modules\/dayjs\//.test(nid)) {
            return 'vendor-dayjs';
          }
          if (/\/node_modules\/@ant-design\/icons/.test(nid)) {
            return 'vendor-antd-icons';
          }
          if (/\/node_modules\/(antd|@ant-design|@rc-component|rc-[a-z0-9-]+)\//.test(nid)) {
            return 'vendor-antd';
          }
          if (/\/node_modules\/(react|react-dom|scheduler|react-router|react-router-dom|@remix-run\/router|react-is)\//.test(nid)) {
            return 'vendor-react';
          }
        }
      }
    }
  }
})
