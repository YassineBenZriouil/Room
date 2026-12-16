import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { followKeyboard } from './screen';

const visible = Object.assign(new EventTarget(), { height: 800, scale: 1, offsetTop: 0 });
const root = document.documentElement;
const keyboard = (height: number) => {
  visible.height = height;
  visible.dispatchEvent(new Event('resize'));
};
const scrollBy = vi.fn();

beforeEach(() => {
  window.innerHeight = 800;
  visible.height = 800;
  vi.stubGlobal('visualViewport', visible);
  vi.stubGlobal('scrollBy', scrollBy);
  scrollBy.mockClear();
  document.body.innerHTML = '<form data-above-keyboard><input type="text" /></form><button>x</button>';
  followKeyboard();
});
afterEach(() => {
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
});

describe('the keyboard of a phone', () => {
  it('is noticed only for a text field, and moves the field above it', () => {
    keyboard(400);
    expect(root.dataset.typing).toBeUndefined();
    const form = document.querySelector('form')!;
    form.getBoundingClientRect = () => ({ top: 500, bottom: 600 }) as DOMRect;
    document.querySelector('input')!.focus();
    expect(root.dataset.typing).toBe('true');
    expect(root.style.getPropertyValue('--room-visible-height')).toBe('400px');
    expect(scrollBy).toHaveBeenLastCalledWith(0, 208);
    keyboard(800);
    expect(root.dataset.typing).toBeUndefined();
    expect(root.style.getPropertyValue('--room-visible-height')).toBe('');
  });

  it('is not confused with zooming in or with a bar of the browser', () => {
    document.querySelector('input')!.focus();
    visible.scale = 2;
    keyboard(400);
    expect(root.dataset.typing).toBeUndefined();
    visible.scale = 1;
    keyboard(720);
    expect(root.dataset.typing).toBeUndefined();
  });
});
