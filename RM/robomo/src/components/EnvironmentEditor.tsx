import { Check, RotateCcw } from 'lucide-react';
import { useAppStore } from '../store';
import {
  environmentPresets, resolveEnvironment, type EnvironmentOverrides,
  type EnvironmentPreset,
} from '../robot/environment-presets';
import './EnvironmentEditor.css';

const hex = (color: number) => '#' + color.toString(16).padStart(6, '0');

function Preview({ preset }: { preset: EnvironmentPreset }) {
  const key = hex(preset.keyLight.color);
  const rim = hex(preset.rimLight.color);
  return (
    <span aria-hidden="true" className="env-preview" style={{
      background: `radial-gradient(ellipse at 50% 100%, ${rim}66, transparent 68%),
        linear-gradient(${hex(preset.background)} 65%, ${hex(preset.ground.color)} 65%)`,
    }}>
      <span style={{
        background: `radial-gradient(circle at 32% 22%, ${key}, ${hex(preset.robot.color)} 26%, ${hex(preset.accent.color)} 70%, ${rim})`,
        boxShadow: `inset -4px -4px 6px #0006, inset -2px 0 2px ${rim}, 4px 5px 5px #0004`,
      }} />
    </span>
  );
}

export function EnvironmentEditor() {
  const id = useAppStore(s => s.environmentPreset);
  const select = useAppStore(s => s.setEnvironmentPreset);
  const overrides = useAppStore(s => s.environmentOverrides);
  const setOverrides = useAppStore(s => s.setEnvironmentOverrides);
  const current = resolveEnvironment(id, overrides);
  const modified = Object.keys(overrides).length > 0;

  function update(key: keyof EnvironmentOverrides, value: number, original: number) {
    const next = { ...overrides };
    if (original === value) delete next[key];
    else next[key] = value;
    setOverrides(next);
  }

  const base = resolveEnvironment(id, {});
  const colors = [
    ['background', '背景', current.background, base.background],
    ['ground', '地面', current.ground.color, base.ground.color],
    ['keyColor', '主光', current.keyLight.color, base.keyLight.color],
  ] as const;
  const sliders = [
    ['roughness', '地面粗糙度', current.ground.roughness, base.ground.roughness, 1],
    ...([['ambient', '环境光'], ['keyLight', '主光'], ['fillLight', '补光'], ['rimLight', '轮廓光']] as const)
      .map(([key, name]) => [key, name, current[key].intensity, base[key].intensity, 3] as const),
  ] as const;

  return (
    <div className="env-editor">
      <div className="env-options" role="group" aria-label="环境预设">
        {environmentPresets.map(preset => {
          const selected = preset.id === current.id;
          return (
            <button key={preset.id} type="button" aria-pressed={selected}
              onClick={() => { if (!selected) select(preset.id); }}
              title={preset.description}>
              <Preview preset={preset} />
              {selected && <Check aria-hidden="true" size={14} strokeWidth={3} />}
              {preset.name}
            </button>
          );
        })}
      </div>
      <p>{modified ? '切换预设会清除当前微调' : current.description}</p>
      <div className="env-adjust">
        <strong>场景微调</strong>
        <button type="button" disabled={!modified} onClick={() => setOverrides({})}>
          <RotateCcw size={12} aria-hidden="true" />恢复预设
        </button>
      </div>
      <div className="env-colors">
        {colors.map(([key, name, value, original]) => (
          <label key={key}>
            <input type="color" aria-label={name + '颜色'} title={hex(value)} value={hex(value)}
              onChange={e => update(key, parseInt(e.currentTarget.value.slice(1), 16), original)} />
            {name}
          </label>
        ))}
      </div>
      {sliders.map(([key, name, value, original, max]) => (
        <label className="env-slider" key={key}>
          {name}
          <input type="range" aria-label={max === 1 ? name : name + '强度'} min={0} max={max}
            step={0.01} value={value} onChange={e => update(key, e.currentTarget.valueAsNumber, original)} />
          <span>{value.toFixed(2)}</span>
        </label>
      ))}
    </div>
  );
}
