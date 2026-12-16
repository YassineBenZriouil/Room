// What the app needs to know about the screen: its layout, the keyboard on it, and the network.
import { useSyncExternalStore } from 'react';

/** A phone, upright or on its side. The same condition as in styles.css. */
const PHONE = '(max-width: 767px), (max-height: 480px)';

const phone = typeof window.matchMedia === 'function' ? window.matchMedia(PHONE) : null;

export const usePhoneLayout = (): boolean =>
  useSyncExternalStore(
    (listener) => {
      phone?.addEventListener('change', listener);
      return () => phone?.removeEventListener('change', listener);
    },
    () => phone?.matches ?? false,
  );

export const useOnline = (): boolean =>
  useSyncExternalStore(
    (listener) => {
      window.addEventListener('online', listener);
      window.addEventListener('offline', listener);
      return () => {
        window.removeEventListener('online', listener);
        window.removeEventListener('offline', listener);
      };
    },
    () => navigator.onLine,
  );

/** A keyboard takes much more of the screen than the bars of a browser do. */
const KEYBOARD_SHARE = 0.2;
const GAP = 8;

/**
 * The keyboard of a phone covers the page without telling it. While one is open, this marks <html>
 * with data-typing, gives the height that is left, and keeps the field in use above the keyboard.
 */
export function followKeyboard(): void {
  const visible = window.visualViewport;
  if (!visible) return;
  const root = document.documentElement;

  const follow = () => {
    const field = document.activeElement;
    const isField = field instanceof HTMLInputElement && field.type === 'text' && !field.readOnly;
    const covered = window.innerHeight - visible.height * visible.scale;
    if (!isField || covered < window.innerHeight * KEYBOARD_SHARE) {
      delete root.dataset.typing;
      root.style.removeProperty('--room-visible-height');
      return;
    }
    root.dataset.typing = 'true';
    root.style.setProperty('--room-visible-height', `${Math.round(visible.height)}px`);
    const box = (field.closest('[data-above-keyboard]') ?? field).getBoundingClientRect();
    const below = box.bottom + GAP - (visible.offsetTop + visible.height);
    const above = visible.offsetTop + GAP - box.top;
    if (below > 0) window.scrollBy(0, below);
    else if (above > 0) window.scrollBy(0, -above);
  };

  visible.addEventListener('resize', follow);
  document.addEventListener('focusin', follow);
  // The next field may take the focus at once, and then the keyboard stays.
  document.addEventListener('focusout', () => setTimeout(follow));
}
