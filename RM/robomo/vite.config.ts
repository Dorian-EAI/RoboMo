import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'path';

export default defineConfig({
  // 相对 base：构建产物可托管到任意静态路径（GitHub Pages 子目录 / Netlify Drop / 对象存储），无需改配置
  base: './',
  plugins: [react()],
  server: {
    port: 5173,
  },
  resolve: {
    alias: {
      '@robomo-core': path.resolve(__dirname, '../robomo-core'),
    },
  },
  optimizeDeps: {
    // MuJoCo WASM（emscripten 模块）不能被 esbuild 预打包
    exclude: ['@mujoco/mujoco'],
  },
  build: {
    rollupOptions: {
      output: {
        // 稳定 vendor 分包：大依赖独立 chunk，应用代码改动不影响其缓存
        manualChunks: {
          'vendor-three': ['three'],
          'vendor-react': ['react', 'react-dom', 'zustand', 'immer'],
          // rapier compat 内嵌 base64 wasm（单模块 ~2.8MB），独立分包保证版本稳定缓存
          'vendor-rapier': ['@dimforge/rapier3d-compat'],
        },
      },
    },
    chunkSizeWarningLimit: 3000, // rapier compat 内嵌 base64 wasm（单模块 ~2.8MB），无法再拆分，属预期
  },
});
