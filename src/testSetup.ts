import { cleanup } from '@testing-library/react';
import { afterEach } from 'vitest';

// jsdom has audio elements but cannot play them.
HTMLMediaElement.prototype.play = () => Promise.resolve();
HTMLMediaElement.prototype.pause = () => {};

afterEach(() => {
  cleanup();
  localStorage.clear();
  sessionStorage.clear();
  history.replaceState(null, '', '/');
});
