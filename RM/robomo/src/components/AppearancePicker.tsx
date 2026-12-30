import { useLayoutEffect, useState } from 'react';
import { Monitor, Moon, Sun } from 'lucide-react';
import './AppearancePicker.css';

const options = [
  { mode: 'light', label: '浅色', Icon: Sun },
  { mode: 'dark', label: '深色', Icon: Moon },
  { mode: 'system', label: '跟随系统', Icon: Monitor },
] as const;
type Mode = typeof options[number]['mode'];
const key = 'robomo-appearance';

function readMode(): Mode {
  try {
    const stored = localStorage.getItem(key);
    return options.find(option => option.mode === stored)?.mode ?? 'light';
  } catch {
    return 'light';
  }
}

// SettingsDialog stays mounted while closed, including on the welcome screen.
export function useAppearance() {
  const [mode, setMode] = useState(readMode);
  const [temporary, setTemporary] = useState(false);

  useLayoutEffect(() => {
    const query = window.matchMedia('(prefers-color-scheme: dark)');
    const apply = () => {
      document.documentElement.dataset.appearance =
        mode === 'system' ? (query.matches ? 'dark' : 'light') : mode;
    };
    apply();
    if (mode === 'system') {
      query.addEventListener('change', apply);
      return () => query.removeEventListener('change', apply);
    }
  }, [mode]);

  function select(next: Mode) {
    setMode(next);
    try {
      localStorage.setItem(key, next);
      setTemporary(false);
    } catch {
      setTemporary(true);
    }
  }
  return { mode, select, temporary };
}

export function AppearancePicker({ mode, select, temporary }: ReturnType<typeof useAppearance>) {
  return (
    <fieldset className="appearance-picker" onKeyDown={event => event.stopPropagation()}>
      <legend className="setting-label">界面主题</legend>
      <div className="appearance-options">
        {options.map(({ mode: value, label, Icon }) => (
          <label key={value}>
            <input type="radio" name="appearance" checked={mode === value} onChange={() => select(value)} />
            <span><Icon size={15} aria-hidden="true" />{label}</span>
          </label>
        ))}
      </div>
      <p role="status">{temporary ? '本地存储不可用，选择仅本次有效。' : '仅改变工作台外观，场景灯光与导出画面保持不变。'}</p>
    </fieldset>
  );
}
