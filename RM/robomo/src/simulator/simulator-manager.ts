// ============================================================
// 仿真器管理器
// ------------------------------------------------------------
// 负责创建、切换、销毁仿真器实例，维护全局单例。
// ============================================================

import type { ISimulator, SimulatorType } from './simulator-adapter';

class SimulatorManager {
  private _current: ISimulator | null = null;
  private _currentType: SimulatorType = 'builtin';

  /**
   * 获取当前仿真器实例
   */
  get current(): ISimulator | null {
    return this._current;
  }

  /**
   * 获取当前仿真器类型
   */
  get currentType(): SimulatorType {
    return this._currentType;
  }

  /**
   * 创建仿真器实例（不初始化）
   * 注意：Rapier（内嵌 ~2.8MB wasm）与 MuJoCo 均按需动态加载，
   * 不进入首屏 bundle，只有用户切换仿真器时才会拉取对应 chunk。
   */
  createSimulator(type: SimulatorType): Promise<ISimulator> {
    switch (type) {
      case 'builtin':
      case 'gazebo':
      case 'isaac':
        // gazebo / isaac 暂用内置实现（远程仿真需后端支持）
        return import('./rapier-simulator').then(m => new m.RapierSimulator());
      case 'mujoco':
        return import('./mujoco-simulator').then(m => new m.MuJoCoSimulator());
      default:
        return import('./rapier-simulator').then(m => new m.RapierSimulator());
    }
  }

  /**
   * 切换仿真器
   * @param type 目标仿真器类型
   * @returns 新仿真器实例（已初始化）
   */
  async switchTo(type: SimulatorType): Promise<ISimulator> {
    // 销毁旧的
    if (this._current) {
      this._current.dispose();
      this._current = null;
    }

    const sim = await this.createSimulator(type);
    await sim.init();

    this._current = sim;
    this._currentType = type;

    return sim;
  }

  /**
   * 确保当前仿真器已初始化
   */
  async ensureInitialized(type?: SimulatorType): Promise<ISimulator> {
    const targetType = type ?? this._currentType;
    if (this._current && this._currentType === targetType && this._current.isInitialized()) {
      return this._current;
    }
    return this.switchTo(targetType);
  }

  /**
   * 销毁当前仿真器
   */
  dispose(): void {
    if (this._current) {
      this._current.dispose();
      this._current = null;
    }
  }
}

/** 全局仿真器管理器单例 */
export const simulatorManager = new SimulatorManager();
