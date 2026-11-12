// vite.config.ts
import { defineConfig } from "file:///Users/dorian/Documents/troe_projects/gen/RM/robomo/node_modules/vite/dist/node/index.js";
import react from "file:///Users/dorian/Documents/troe_projects/gen/RM/robomo/node_modules/@vitejs/plugin-react/dist/index.js";
import path from "path";
var __vite_injected_original_dirname = "/Users/dorian/Documents/troe_projects/gen/RM/robomo";
var vite_config_default = defineConfig({
  plugins: [react()],
  server: {
    port: 5173
  },
  resolve: {
    alias: {
      "@robomo-core": path.resolve(__vite_injected_original_dirname, "../robomo-core")
    }
  },
  optimizeDeps: {
    // MuJoCo WASM（emscripten 模块）不能被 esbuild 预打包
    exclude: ["@mujoco/mujoco"]
  },
  build: {
    rollupOptions: {
      output: {
        // 稳定 vendor 分包：大依赖独立 chunk，应用代码改动不影响其缓存
        manualChunks: {
          "vendor-three": ["three"],
          "vendor-react": ["react", "react-dom", "zustand", "immer"],
          // rapier compat 内嵌 base64 wasm（单模块 ~2.8MB），独立分包保证版本稳定缓存
          "vendor-rapier": ["@dimforge/rapier3d-compat"]
        }
      }
    },
    chunkSizeWarningLimit: 3e3
    // rapier compat 内嵌 base64 wasm（单模块 ~2.8MB），无法再拆分，属预期
  }
});
export {
  vite_config_default as default
};
//# sourceMappingURL=data:application/json;base64,ewogICJ2ZXJzaW9uIjogMywKICAic291cmNlcyI6IFsidml0ZS5jb25maWcudHMiXSwKICAic291cmNlc0NvbnRlbnQiOiBbImNvbnN0IF9fdml0ZV9pbmplY3RlZF9vcmlnaW5hbF9kaXJuYW1lID0gXCIvVXNlcnMvZG9yaWFuL0RvY3VtZW50cy90cm9lX3Byb2plY3RzL2dlbi9STS9yb2JvbW9cIjtjb25zdCBfX3ZpdGVfaW5qZWN0ZWRfb3JpZ2luYWxfZmlsZW5hbWUgPSBcIi9Vc2Vycy9kb3JpYW4vRG9jdW1lbnRzL3Ryb2VfcHJvamVjdHMvZ2VuL1JNL3JvYm9tby92aXRlLmNvbmZpZy50c1wiO2NvbnN0IF9fdml0ZV9pbmplY3RlZF9vcmlnaW5hbF9pbXBvcnRfbWV0YV91cmwgPSBcImZpbGU6Ly8vVXNlcnMvZG9yaWFuL0RvY3VtZW50cy90cm9lX3Byb2plY3RzL2dlbi9STS9yb2JvbW8vdml0ZS5jb25maWcudHNcIjtpbXBvcnQgeyBkZWZpbmVDb25maWcgfSBmcm9tICd2aXRlJztcbmltcG9ydCByZWFjdCBmcm9tICdAdml0ZWpzL3BsdWdpbi1yZWFjdCc7XG5pbXBvcnQgcGF0aCBmcm9tICdwYXRoJztcblxuZXhwb3J0IGRlZmF1bHQgZGVmaW5lQ29uZmlnKHtcbiAgcGx1Z2luczogW3JlYWN0KCldLFxuICBzZXJ2ZXI6IHtcbiAgICBwb3J0OiA1MTczLFxuICB9LFxuICByZXNvbHZlOiB7XG4gICAgYWxpYXM6IHtcbiAgICAgICdAcm9ib21vLWNvcmUnOiBwYXRoLnJlc29sdmUoX19kaXJuYW1lLCAnLi4vcm9ib21vLWNvcmUnKSxcbiAgICB9LFxuICB9LFxuICBvcHRpbWl6ZURlcHM6IHtcbiAgICAvLyBNdUpvQ28gV0FTTVx1RkYwOGVtc2NyaXB0ZW4gXHU2QTIxXHU1NzU3XHVGRjA5XHU0RTBEXHU4MEZEXHU4OEFCIGVzYnVpbGQgXHU5ODg0XHU2MjUzXHU1MzA1XG4gICAgZXhjbHVkZTogWydAbXVqb2NvL211am9jbyddLFxuICB9LFxuICBidWlsZDoge1xuICAgIHJvbGx1cE9wdGlvbnM6IHtcbiAgICAgIG91dHB1dDoge1xuICAgICAgICAvLyBcdTdBMzNcdTVCOUEgdmVuZG9yIFx1NTIwNlx1NTMwNVx1RkYxQVx1NTkyN1x1NEY5RFx1OEQ1Nlx1NzJFQ1x1N0FDQiBjaHVua1x1RkYwQ1x1NUU5NFx1NzUyOFx1NEVFM1x1NzgwMVx1NjUzOVx1NTJBOFx1NEUwRFx1NUY3MVx1NTRDRFx1NTE3Nlx1N0YxM1x1NUI1OFxuICAgICAgICBtYW51YWxDaHVua3M6IHtcbiAgICAgICAgICAndmVuZG9yLXRocmVlJzogWyd0aHJlZSddLFxuICAgICAgICAgICd2ZW5kb3ItcmVhY3QnOiBbJ3JlYWN0JywgJ3JlYWN0LWRvbScsICd6dXN0YW5kJywgJ2ltbWVyJ10sXG4gICAgICAgICAgLy8gcmFwaWVyIGNvbXBhdCBcdTUxODVcdTVENEMgYmFzZTY0IHdhc21cdUZGMDhcdTUzNTVcdTZBMjFcdTU3NTcgfjIuOE1CXHVGRjA5XHVGRjBDXHU3MkVDXHU3QUNCXHU1MjA2XHU1MzA1XHU0RkREXHU4QkMxXHU3MjQ4XHU2NzJDXHU3QTMzXHU1QjlBXHU3RjEzXHU1QjU4XG4gICAgICAgICAgJ3ZlbmRvci1yYXBpZXInOiBbJ0BkaW1mb3JnZS9yYXBpZXIzZC1jb21wYXQnXSxcbiAgICAgICAgfSxcbiAgICAgIH0sXG4gICAgfSxcbiAgICBjaHVua1NpemVXYXJuaW5nTGltaXQ6IDMwMDAsIC8vIHJhcGllciBjb21wYXQgXHU1MTg1XHU1RDRDIGJhc2U2NCB3YXNtXHVGRjA4XHU1MzU1XHU2QTIxXHU1NzU3IH4yLjhNQlx1RkYwOVx1RkYwQ1x1NjVFMFx1NkNENVx1NTE4RFx1NjJDNlx1NTIwNlx1RkYwQ1x1NUM1RVx1OTg4NFx1NjcxRlxuICB9LFxufSk7XG4iXSwKICAibWFwcGluZ3MiOiAiO0FBQTJVLFNBQVMsb0JBQW9CO0FBQ3hXLE9BQU8sV0FBVztBQUNsQixPQUFPLFVBQVU7QUFGakIsSUFBTSxtQ0FBbUM7QUFJekMsSUFBTyxzQkFBUSxhQUFhO0FBQUEsRUFDMUIsU0FBUyxDQUFDLE1BQU0sQ0FBQztBQUFBLEVBQ2pCLFFBQVE7QUFBQSxJQUNOLE1BQU07QUFBQSxFQUNSO0FBQUEsRUFDQSxTQUFTO0FBQUEsSUFDUCxPQUFPO0FBQUEsTUFDTCxnQkFBZ0IsS0FBSyxRQUFRLGtDQUFXLGdCQUFnQjtBQUFBLElBQzFEO0FBQUEsRUFDRjtBQUFBLEVBQ0EsY0FBYztBQUFBO0FBQUEsSUFFWixTQUFTLENBQUMsZ0JBQWdCO0FBQUEsRUFDNUI7QUFBQSxFQUNBLE9BQU87QUFBQSxJQUNMLGVBQWU7QUFBQSxNQUNiLFFBQVE7QUFBQTtBQUFBLFFBRU4sY0FBYztBQUFBLFVBQ1osZ0JBQWdCLENBQUMsT0FBTztBQUFBLFVBQ3hCLGdCQUFnQixDQUFDLFNBQVMsYUFBYSxXQUFXLE9BQU87QUFBQTtBQUFBLFVBRXpELGlCQUFpQixDQUFDLDJCQUEyQjtBQUFBLFFBQy9DO0FBQUEsTUFDRjtBQUFBLElBQ0Y7QUFBQSxJQUNBLHVCQUF1QjtBQUFBO0FBQUEsRUFDekI7QUFDRixDQUFDOyIsCiAgIm5hbWVzIjogW10KfQo=
