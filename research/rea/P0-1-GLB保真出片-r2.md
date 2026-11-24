# P0-1 · GLB 保真出片 r2

日期：2026-11-24。承接 r1 的导入器探针，本轮把真实 GLB 网格接进 Blender 出片链路。

## 改动

| 位置 | 内容 |
| --- | --- |
| `RM/robomo/src/robot/articulated-glb.ts` | 新增 `toSceneSpecRigWithGLBMeshes(rig, glbUri)`：每个连杆的 visuals 改为 `kind: mesh` + `mesh_uri` + `name: glb:<节点名>#<序号>`；collisions 仍是 AABB 盒；joint 定义与代理版逐字节一致。 |
| `RM/robomotion/src/robomotion/blender_compiler.py` | `_create_visual` 增加 GLB 分支：GLB 每个文件只导入一次、源对象隐藏；按节点名复制网格对象，按 `WORLD__SCENE(Rz+90) · Rx(-90) · source.matrix_world` 换算到 SceneSpec 连杆帧；沿用 glTF 自带材质。 |
| `RM/robomo/scripts/smoke-heron-glb-blender.mjs` | 新冒烟：生成 mesh-rig SceneSpec → `robomotion recompile --render` → QA / ffprobe / 三帧抽图。 |

## 本轮查出的两个真实 bug

1. `Object.copy()` 只创建数据块，不会自动加入场景集合。第一版视频 25 帧全部是空背景，尽管 V__ 对象都在、hide_render=False、顶点数正确。修复：`bpy.context.scene.collection.objects.link(item)`。
2. `tsc` 抓到测试里 `v.name` 可能 undefined（VisualGeometry.name 可选）。改成 `(v.name ?? '')`，不改运行时行为。

## 验收

- `node scripts/smoke-heron-glb-blender.mjs`：mesh-rig SceneSpec 含 **9 个 GLB 视觉**；Blender 25 帧、QA 通过；视频 h264 640×360、25 帧、帧内容有变化。
- 抽帧目检：`blender-glb-closed.png` / `blender-glb-open.png` 显示带材质与把手的真实柜体网格，不再是 AABB 代理盒；强像素变化（>40/255）集中在 x=235–408、y=0–90 的顶层抽屉区域，与 `drawer_r1c1_slide` 的轨迹一致。
- 数值回归：articulated 87/87（新增 [12] 保真 rig 断言）、全套 10/10、`npm run verify` 失败 0、tsc 干净、Python 246 passed（用全新 `TMPDIR`，详见下）。
- 既有 `npm run smoke:heron-shot` 的 Web/Blender 抽屉姿态一致性证据继续有效；本轮未重跑它，因为 Web 侧没有 GLB 网格加载器。

证据：`.screenshots/heron-glb/`（gitignored）：`scene_spec.json`、`blender/build_scene.py`、`blender/qa_report.json`、`blender/preview.mp4`、三张帧图、`summary.json`。

## 环境坑

- pytest 沙箱下必须每次用**全新** TMPDIR：`TMPDIR=$(mktemp -d /tmp/robomo-pytest-XXXX) uv run pytest`。复用旧目录会触发 `FileExistsError: mkdir .../pytest-of-root`。
- Blender 用 `/Applications/Blender.app/Contents/MacOS/Blender` 5.3.0，glTF 导入器 5.3.43。

## 未做 / 下一步

1. Web 视口仍不加载 GLB 网格：`loadURDFMeshGeometries` 只支持 STL，导入 mesh-rig 时 Web 会显示占位盒。因此本轮只能说「Blender 保真出片打通」，还不能做双端同帧轮廓对比。
2. 相机取景仍与既有 AABB 冒烟一样裁顶；这是已知构图问题，不是 GLB 分支引入的。
3. 只跑了储物柜；烤箱 14 个网格、多 primitive 与多材质/贴图未做保真出片。
4. 非均匀缩放、嵌套 origin 旋转的合成用例未做；PBR 参数（金属度/粗糙度/色彩空间）只靠导入器默认值，未逐项对照。
5. mesh URI 用绝对路径，项目搬目录后需要重新导出 SceneSpec；资源引用契约还没做相对路径/资产根解析的完整测试。
