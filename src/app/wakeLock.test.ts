import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeSession } from '../net/fakeSession';
import { keepAwakeDuring } from './wakeLock';

const flush = () => new Promise((resolve) => setTimeout(resolve));
let visibility: DocumentVisibilityState = 'visible';
const locks: { released: boolean; release: () => Promise<void> }[] = [];
const request = vi.fn(async () => {
  const lock = {
    released: false,
    release: async () => {
      lock.released = true;
    },
  };
  locks.push(lock);
  return lock;
});
const show = async (next: DocumentVisibilityState) => {
  visibility = next;
  // The system takes the lock back from a hidden page.
  if (next === 'hidden') for (const lock of locks) lock.released = true;
  document.dispatchEvent(new Event('visibilitychange'));
  await flush();
};
const held = () => locks.filter(({ released }) => !released).length;
let stop = () => {};
const start = async () => {
  const session = createFakeSession({ code: 'x', name: 'Ana' });
  stop = keepAwakeDuring(session);
  await flush();
  return session;
};

beforeEach(() => {
  visibility = 'visible';
  locks.length = 0;
  request.mockClear();
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility);
  Object.defineProperty(navigator, 'wakeLock', { value: { request }, configurable: true });
});
afterEach(() => {
  stop();
  Reflect.deleteProperty(navigator, 'wakeLock');
});

describe('keeping the screen on', () => {
  it('lasts for the call, and ends when I leave', async () => {
    const session = await start();
    expect(request).toHaveBeenCalledExactlyOnceWith('screen');
    session.update({ status: 'connected' });
    expect(held()).toBe(1);
    await session.leave();
    expect(held()).toBe(0);
    await show('visible');
    expect(held()).toBe(0);
  });

  it('is asked for again after the background', async () => {
    await start();
    await show('hidden');
    expect(held()).toBe(0);
    await show('visible');
    expect(held()).toBe(1);
  });

  it('releases a lock that arrives after the call has ended', async () => {
    stop = keepAwakeDuring(createFakeSession({ code: 'x', name: 'Ana' }));
    stop();
    await flush();
    expect(held()).toBe(0);
  });

  it('tries again at a tap when refused, and works without support', async () => {
    request.mockRejectedValueOnce(new DOMException('', 'NotAllowedError'));
    await start();
    expect(held()).toBe(0);
    document.body.click();
    await flush();
    expect(held()).toBe(1);
    stop();
    Reflect.deleteProperty(navigator, 'wakeLock');
    await expect(start()).resolves.toBeTruthy();
  });
});
