// Dark / Light / Auto segmented control (YBZ tab track). A radio group: arrow keys move the
// choice, and only the checked option is in the tab order.
import { useRef, type KeyboardEvent } from 'react';
import { useThemeState, type ThemePref } from '../theme';

const OPTIONS: { value: ThemePref; label: string }[] = [
  { value: 'dark', label: 'Dark' },
  { value: 'light', label: 'Light' },
  { value: 'system', label: 'Auto' },
];

export default function ThemeSwitch() {
  const { pref, choose } = useThemeState();
  const refs = useRef<(HTMLButtonElement | null)[]>([]);

  const onKeyDown = (e: KeyboardEvent<HTMLButtonElement>, i: number) => {
    const step =
      e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const n = (i + step + OPTIONS.length) % OPTIONS.length;
    const next = OPTIONS[n];
    if (!next) return;
    choose(next.value);
    refs.current[n]?.focus();
  };

  return (
    <div className="segmented" role="radiogroup" aria-label="Theme">
      {OPTIONS.map((o, i) => {
        const on = o.value === pref;
        return (
          <button
            key={o.value}
            ref={(el) => {
              refs.current[i] = el;
            }}
            type="button"
            role="radio"
            aria-checked={on}
            tabIndex={on ? 0 : -1}
            onClick={() => choose(o.value)}
            onKeyDown={(e) => onKeyDown(e, i)}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}
