// Theme: localStorage.theme is 'dark', 'light' or 'system' (follows prefers-color-scheme; the
// control labels it Auto).
// The YBZ tokens are dark by default and switch on the .light class of <html>. The inline
// script in index.html sets that class before first paint; this module keeps it in step
// afterwards. The class is set synchronously (not in an effect) so anything that reads
// computed colours on the next frame already sees the new theme.
import { useCallback, useEffect, useState } from 'react';

export type ThemePref = 'dark' | 'light' | 'system';
type Resolved = 'dark' | 'light';

const LIGHT_QUERY = '(prefers-color-scheme: light)';
// --c-bg of each theme, for the browser's theme-color.
const THEME_COLOR: Record<Resolved, string> = { dark: '#000000', light: '#f5f5f7' };

function readPref(): ThemePref {
  try {
    const t = localStorage.getItem('theme');
    return t === 'dark' || t === 'light' ? t : 'system';
  } catch {
    return 'system';
  }
}

function resolve(pref: ThemePref): Resolved {
  if (pref !== 'system') return pref;
  return matchMedia(LIGHT_QUERY).matches ? 'light' : 'dark';
}

function applyToDocument(resolved: Resolved): void {
  document.documentElement.classList.toggle('light', resolved === 'light');
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', THEME_COLOR[resolved]);
}

/** For when the saved choice was changed from outside this module. */
export const applySavedTheme = (): void => applyToDocument(resolve(readPref()));

export interface ThemeState {
  pref: ThemePref;
  choose: (pref: ThemePref) => void;
}

export function useThemeState(): ThemeState {
  const [pref, setPref] = useState<ThemePref>(readPref);

  const choose = useCallback((next: ThemePref) => {
    try {
      localStorage.setItem('theme', next);
    } catch {
      // Private mode or storage disabled: the choice still applies for this visit.
    }
    applyToDocument(resolve(next));
    setPref(next);
  }, []);

  // In system mode, follow the OS when it switches between light and dark.
  useEffect(() => {
    if (pref !== 'system') return undefined;
    const mq = matchMedia(LIGHT_QUERY);
    const onChange = () => applyToDocument(mq.matches ? 'light' : 'dark');
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, [pref]);

  return { pref, choose };
}
