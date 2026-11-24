# P0-1 · GLB 直入 Blender：固定版本导入器探针 r1

日期：2026-11-24。范围：只做「导入器实际行为 + 节点/几何对照」，尚未改 `blender_compiler.py` 的 STL 限制，也未出真实网格的同时间点帧图。

## 版本与输入

| 项 | 值 |
| --- | --- |
| Blender | 5.3.0（build 2026-11-10），`/Applications/Blender.app/Contents/MacOS/Blender` |
| 自带 glTF 导入器 | io_scene_gltf2 5.3.43 |
| 储物柜 | `RM/robomo/public/models/heron-t0059-cabinet.glb`，614464 B |
| 烤箱 | `RM/robomo/public/models/heron-t0195-oven.glb`，1778044 B |
| 探针 | `RM/robomotion/scripts/probe_gltf_import.py`（Blender 侧）；`RM/robomo/scripts/dump-web-articulated.mjs`（Web 侧）；`RM/robomotion/scripts/compare_gltf_import.py`（对照） |

运行：`blender --background --factory-startup --python RM/robomotion/scripts/probe_gltf_import.py -- <glb> <out.json>`。原始 dump 与对照结果在 `research/rea/p0-1/`。

## 资源与坐标映射

| 层 | 储物柜 t0059 | 烤箱 t0195 |
| --- | --- | --- |
| GLB 节点数 | 44 | 69 |
| Web 解析节点数 / Blender 导入对象数 | 44 / 44 | 69 / 69 |
| 节点名缺失 / 新增 | 0 / 0 | 0 / 0 |
| 网格对象数 | 9 / 9 | 14 / 14 |
| 材质 | 17 | 29（2 张贴图） |

- Web 的 `articulated-glb.ts` 把节点空间当 **Z-up 公制**，直接读 `joint_frame__` 的 translation。
- Blender glTF 导入器按 glTF 规范把源当 **Y-up**，施加 `Rx(+90)`：`(x,y,z) → (x,-z,y)`。
- 全部关节枢轴满足 `Blender.location === Rx(+90)(Web.origin.xyz_m)`，最大差 **0 m**。
- 反向 `Rx(-90)` 逐顶点回到资产空间后，连杆 AABB 与 Web 解析结果最大差 **1.5e-8 m（柜）/ 3.5e-8 m（烤箱）**。
- 结论：节点名、层级、枢轴、几何均可一一对应；两侧只差一个固定的刚体旋转，不存在尺度或轴翻转问题。

**坑**：不能对「已旋转的 AABB 的 8 个角」整体做 `Rx(-90)`——先取包围盒再旋转会放大到 0.37–0.45 m 假差异。必须逐顶点反变换后再取 AABB。

## 探针查出的真实 Web 缺陷（已修）

`articulated-glb.ts` 的 `linkLocalBox` 只读 `primitives[0].attributes.POSITION`。HERON 柜抽屉 mesh 有 2 个 primitive、烤箱 carcass 有 5 个，代理盒漏掉其余几何。

| 连杆 | 修复前 AABB (m) | 修复后 AABB (m) | Blender 逐顶点真值 |
| --- | --- | --- | --- |
| 柜 carcass | 0.503×0.2845×1.003 | 不变（单 primitive） | 一致 |
| 柜 drawer_r1c1 | 0.205×0.276×0.216 | 0.2082×0.276×0.2192 | 一致到 1e-8 m |
| 烤箱 carcass | 1.000×0.7731×0.5985 | 覆盖全部 5 个 primitive | 一致到 1e-8 m |

修复后与 Blender 的 AABB 差从 0.3666 / 0.393 m 降到 1e-8 m 量级。抽屉代理盒变大 3.2 mm，运动包络最近间隙从 22.5 mm 变为 19.3 mm；回归阈值改到 15 mm 并注明新真值来源。

修复前 Web dump 留档 `web-t0059-before-multiprim.json` / `web-t0195-before-multiprim.json`，修复后 `web-t0059.json` / `web-t0195.json`。

## 未支持 / 未验证

1. `blender_compiler.py:216` 仍只允许 `.stl`；SceneSpec 目前用 AABB 代理盒，真实 GLB 网格没有进 Blender 出片链路。
2. 本轮只对照零姿态几何，没有做 Web/Blender 双端同时间点帧图（P0-1 原定最小验证的后半段）。
3. 非均匀缩放、嵌套 origin 旋转、节点重命名的对应关系只用现有两份资产覆盖；合成用例未做。
4. 材质只统计了名称/贴图存在，未做 PBR 参数逐项对照；glTF 导入器可能会有色彩空间与发光通道差异。
5. `scene.io` 的 `mesh_uri` 解析目前只走 STL 分支，GLB 需要新的引用与节点选择约定（可考虑 `visual.name` 携带 glTF 节点名，但不能改 pydantic 的 extra=forbid 契约）。

## 结论

外部 GLB 到 Blender 的**导入器层**不存在不可克服的坐标/命名障碍：固定版本下 100% 节点保真、枢轴零误差、几何误差 1e-8 m。真正的缺口在 RoboMo 自己的 SceneSpec→Blender 编译器只接受 STL，以及 Web AABB 漏 primitive 的缺陷（本轮已修）。下一步 P0-1 应在编译器里加入 GLB mesh 分支，并用 `smoke:heron-shot` 做同帧图对照。
