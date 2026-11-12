// Vite 专用：把 MuJoCo 的 .wasm 二进制作为 URL 资产引入
// （esbuild/Node 环境下该文件不可用，调用方需 try/catch 动态导入）
// @ts-expect-error Vite ?url 资产导入无类型声明
import wasmUrl from '@mujoco/mujoco/mujoco.wasm?url';

export default wasmUrl;
