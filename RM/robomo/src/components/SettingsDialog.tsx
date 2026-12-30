import { useState } from 'react';
import {
  Settings, X, Eye, Gamepad2, Palette, Keyboard, Info,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { AppearancePicker, useAppearance } from './AppearancePicker';
import { useAppStore } from '../store';

export function SettingsDialog() {
  const isOpen = useAppStore(s => s.isSettingsOpen);
  const close = useAppStore(s => s.closeSettings);
  const settings = useAppStore(s => s.settings);
  const toggle = useAppStore(s => s.toggleSetting);
  const setValue = useAppStore(s => s.setSettingValue);
  const [tab, setTab] = useState<'display' | 'controls' | 'render' | 'shortcuts' | 'about'>('display');

  const appearance = useAppearance();

  if (!isOpen) return null;

  const ToggleRow = ({ label, desc, settingKey }: { label: string; desc?: string; settingKey: keyof typeof settings }) => (
    <div className="setting-row">
      <div className="setting-info">
        <span className="setting-label">{label}</span>
        {desc && <span className="setting-desc">{desc}</span>}
      </div>
      <button
        className={`toggle-switch ${settings[settingKey] ? 'on' : ''}`}
        onClick={() => toggle(settingKey)}
      >
        <div className="toggle-knob"/>
      </button>
    </div>
  );

  const SliderRow = ({
    label, settingKey, min, max, step, unit = '',
  }: { label: string; settingKey: keyof typeof settings; min: number; max: number; step: number; unit?: string }) => (
    <div className="setting-row">
      <div className="setting-info">
        <span className="setting-label">{label}</span>
      </div>
      <div className="setting-slider-wrap">
        <input
          type="range"
          className="setting-slider"
          min={min} max={max} step={step}
          value={settings[settingKey] as number}
          onChange={e => setValue(settingKey, parseFloat(e.target.value))}
        />
        <span className="setting-slider-value">
          {(settings[settingKey] as number).toFixed(step < 1 ? 2 : 0)}{unit}
        </span>
      </div>
    </div>
  );

  const ShortcutRow = ({ keys, desc }: { keys: string[]; desc: string }) => (
    <div className="shortcut-row">
      <span className="shortcut-desc">{desc}</span>
      <div className="shortcut-keys">
        {keys.map((k, i) => (
          <span key={i}>
            {i > 0 && <span className="shortcut-plus">+</span>}
            <kbd className="kbd">{k}</kbd>
          </span>
        ))}
      </div>
    </div>
  );

  const tabs: Array<{ key: typeof tab; label: string; Icon: LucideIcon }> = [
    { key: 'display', label: '显示', Icon: Eye },
    { key: 'controls', label: '控制', Icon: Gamepad2 },
    { key: 'render', label: '渲染', Icon: Palette },
    { key: 'shortcuts', label: '快捷键', Icon: Keyboard },
    { key: 'about', label: '关于', Icon: Info },
  ];

  return (
    <div className="modal-overlay glass-overlay" onClick={close}>
      <div className="modal-dialog settings-modal glass-panel" onClick={e => e.stopPropagation()}>
        <div className="modal-header">
          <h3 className="gradient-text"><Settings size={18} strokeWidth={1.8} style={{verticalAlign:'middle', marginRight:6}} /> 设置</h3>
          <button className="modal-close neu-btn" onClick={close}><X size={16} strokeWidth={1.8} /></button>
        </div>

        <div className="settings-tabs">
          {tabs.map(t => (
            <button
              key={t.key}
              className={`settings-tab ${tab === t.key ? 'active' : ''}`}
              onClick={() => setTab(t.key)}
            >
              <span className="settings-tab-icon"><t.Icon size={16} strokeWidth={1.8} /></span>
              {t.label}
              {tab === t.key && <span className="settings-tab-underline" />}
            </button>
          ))}
        </div>

        <div className="modal-body settings-body glass-inset">
          {tab === 'display' && (
            <div className="settings-section">
              <AppearancePicker {...appearance} />
              <ToggleRow label="网格" desc="显示地面网格线" settingKey="showGrid"/>
              <ToggleRow label="地面" desc="显示地面平面" settingKey="showFloor"/>
              <ToggleRow label="坐标轴" desc="显示 XYZ 坐标轴辅助线" settingKey="showAxis"/>
              <ToggleRow label="工作空间" desc="显示机械臂可达范围" settingKey="showWorkspace"/>
              <ToggleRow label="关节标签" desc="在 3D 视图中显示关节名称" settingKey="showJointLabels"/>
              <ToggleRow label="末端轨迹" desc="显示末端执行器运动轨迹" settingKey="showEndEffectorTrail"/>
              <ToggleRow label="相机路径" desc="显示相机运动路径与关键帧" settingKey="showCameraPath"/>
              <ToggleRow label="碰撞警告" desc="实时检测并显示碰撞警告" settingKey="collisionWarning"/>
            </div>
          )}

          {tab === 'controls' && (
            <div className="settings-section">
              <SliderRow label="轨道灵敏度" settingKey="orbitSensitivity" min={0.1} max={3} step={0.1}/>
              <ToggleRow label="反转缩放" desc="反转鼠标滚轮缩放方向" settingKey="invertZoom"/>
              <ToggleRow label="自动旋转" desc="相机自动围绕目标旋转" settingKey="autoRotate"/>
              {settings.autoRotate && (
                <SliderRow label="旋转速度" settingKey="autoRotateSpeed" min={0.5} max={10} step={0.5}/>
              )}
              <div className="settings-divider"/>
              <ToggleRow label="循环播放" desc="播放到结尾后自动回到开头" settingKey="loopPlay"/>
              <SliderRow label="默认播放速度" settingKey="defaultPlaySpeed" min={0.25} max={4} step={0.25} unit="x"/>
            </div>
          )}

          {tab === 'render' && (
            <div className="settings-section">
              <ToggleRow label="抗锯齿" desc="启用 FXAA 抗锯齿" settingKey="antialias"/>
              <ToggleRow label="阴影" desc="启用实时阴影" settingKey="shadows"/>
              {settings.shadows && (
                <div className="setting-row">
                  <div className="setting-info">
                    <span className="setting-label">阴影质量</span>
                  </div>
                  <select
                    className="input-num"
                    style={{ width: 90 }}
                    value={settings.shadowQuality}
                    onChange={e => setValue('shadowQuality', e.target.value)}
                  >
                    <option value="low">低</option>
                    <option value="medium">中</option>
                    <option value="high">高</option>
                  </select>
                </div>
              )}
              <SliderRow label="曝光" settingKey="exposure" min={0.1} max={3} step={0.1}/>
              <ToggleRow label="泛光效果" desc="Bloom 后期效果" settingKey="bloom"/>
              {settings.bloom && (
                <SliderRow label="泛光强度" settingKey="bloomIntensity" min={0} max={2} step={0.1}/>
              )}
            </div>
          )}

          {tab === 'shortcuts' && (
            <div className="settings-section">
              <div className="settings-section-subtitle">播放控制</div>
              <ShortcutRow keys={['Space']} desc="播放 / 暂停"/>
              <ShortcutRow keys={['L']} desc="切换循环播放"/>
              <ShortcutRow keys={['Home']} desc="跳到开始"/>
              <ShortcutRow keys={['End']} desc="跳到结尾"/>

              <div className="settings-divider"/>
              <div className="settings-section-subtitle">关键帧导航</div>
              <ShortcutRow keys={['←']} desc="上一个关键帧"/>
              <ShortcutRow keys={['→']} desc="下一个关键帧"/>
              <ShortcutRow keys={['Shift', '←']} desc="逐帧后退（0.1s）"/>
              <ShortcutRow keys={['Shift', '→']} desc="逐帧前进（0.1s）"/>
              <ShortcutRow keys={['K']} desc="添加关节关键帧"/>
              <ShortcutRow keys={['Delete']} desc="删除选中关键帧"/>
              <ShortcutRow keys={['Ctrl', 'Click']} desc="多选 / 取消选关键帧"/>
              <ShortcutRow keys={['Ctrl', 'C']} desc="复制选中关键帧"/>
              <ShortcutRow keys={['Ctrl', 'V']} desc="粘贴关键帧到当前时间"/>

              <div className="settings-divider"/>
              <div className="settings-section-subtitle">编辑</div>
              <ShortcutRow keys={['Ctrl', 'Z']} desc="撤销"/>
              <ShortcutRow keys={['Ctrl', 'Shift', 'Z']} desc="重做"/>
              <ShortcutRow keys={['0']} desc="复位所有关节"/>

              <div className="settings-divider"/>
              <div className="settings-section-subtitle">全局</div>
              <ShortcutRow keys={['Ctrl', 'S']} desc="保存项目到本地"/>
              <ShortcutRow keys={['Tab']} desc="切换简单 / 专业模式"/>
              <ShortcutRow keys={['Esc']} desc="关闭弹窗 / 取消选择"/>
            </div>
          )}

          {tab === 'about' && (
            <div className="settings-section about-section">
              <img className="about-logo" src="/robomo-logo.svg" alt="RoboMo — Robotic Motion Movie" />
              <div className="about-name">RoboMo</div>
              <div className="about-version">Robotic Motion Movie · v1.0.0-beta</div>
              <div className="about-desc">
                面向工程可信机器人影片生产的开源编排层<br/>
                From Motion to Movie.
              </div>
              <div className="about-info-grid">
                <div>
                  <span className="about-info-label">引擎</span>
                  <span className="about-info-value">Three.js + WebGL</span>
                </div>
                <div>
                  <span className="about-info-label">IK 算法</span>
                  <span className="about-info-value">DLS 阻尼最小二乘</span>
                </div>
                <div>
                  <span className="about-info-label">数据格式</span>
                  <span className="about-info-value">SceneSpec v1.0</span>
                </div>
                <div>
                  <span className="about-info-label">技术栈</span>
                  <span className="about-info-value">React + TypeScript</span>
                </div>
              </div>
              <div className="about-footer">
                导入 URDF → 调关键帧 → 选模板 → 出片
              </div>
            </div>
          )}
        </div>

        <div className="modal-footer">
          <button className="btn btn-primary neu-btn-primary" onClick={close}>完成</button>
        </div>
      </div>
    </div>
  );
}
