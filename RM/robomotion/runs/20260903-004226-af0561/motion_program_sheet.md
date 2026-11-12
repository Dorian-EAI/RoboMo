# RoboMotion 运动程序交付单

- 机器人：**robomotion_demo_arm**（2 个可动关节）
- 需求：'机械臂转台旋转展示产品，推拉镜头，8秒，转台旋转 turntable，推拉，8秒'
- 时长：8.13 s @ 30 fps
- 执行路径点：4 个（含方向反转点，可直接下发）

## 关节与单位

| 关节 | 类型 | 单位 | 起始 | 结束 |
| --- | --- | --- | --- | --- |
| elbow_joint | revolute | rad | 0 | 0 |
| shoulder_joint | revolute | rad | 0 | 0 |

## 交付文件

| 文件 | 用途 |
| --- | --- |
| `motion_program_ros.json` | ROS 1/2 JointTrajectory 消息，可直接 rostopic pub / trajectory_goals |
| `motion_program_ur.script` | UR 系列 e-Series/UR5/UR10 程序，PolyScope 运行或 RTDE 下发 |
| `motion_program_krl.src` | KUKA KRL PTP 程序（角度制），KRC 控制器加载 |
| `motion_program_rapid.mod` | ABB RAPID 模块（角度制），RobotStudio 导入 |
| `motion_program.csv` | 逐帧轨迹 CSV（原生单位），通用分析 / 自定义控制器 |

## 注意事项

- 运行前请在真机或离线编程环境复核关节限位与奇异点
- waypoint 程序（UR/KRL/RAPID）为关节空间目标点序列，段内由控制器插补
- ROS JSON 为逐帧全分辨率轨迹，适合精确轨迹跟踪
