// Runs the real worker code against small stand-ins for the browser's cache and network.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const ORIGIN = 'https://room.test';
type Listener = (event: never) => void;

/** What the site serves now. Null means that it cannot be reached. */
let site: Record<string, string> | null;
let stores: Map<string, Map<string, string>>;
const asked: string[] = [];
const claim = vi.fn(() => Promise.resolve());

const pathOf = (request: string | Request) => (typeof request === 'string' ? request : new URL(request.url).pathname);
const network = vi.fn(async (request: string | Request) => {
  asked.push(pathOf(request));
  const body = site?.[pathOf(request)];
  if (!site) throw new TypeError('no network');
  return new Response(body ?? 'missing', { status: body === undefined ? 404 : 200 });
});
const openStore = async (name: string) => {
  const store = stores.get(name) ?? new Map<string, string>();
  stores.set(name, store);
  return {
    addAll: async (requests: Request[]) => {
      const answers = await Promise.all(requests.map(async (request) => [request, await network(request)] as const));
      if (answers.some(([, answer]) => !answer.ok)) throw new TypeError('not all files');
      for (const [request, answer] of answers) store.set(pathOf(request), await answer.text());
    },
    match: async (path: string) => (store.has(path) ? new Response(store.get(path)) : undefined),
  };
};

/** One installed version of the worker. */
async function worker(version: string) {
  const listeners: Record<string, Listener> = {};
  vi.stubGlobal('self', {
    addEventListener: (name: string, listener: Listener) => void (listeners[name] = listener),
    location: { origin: ORIGIN },
    clients: { claim },
  });
  vi.stubGlobal('__VERSION__', version);
  vi.stubGlobal('__FILES__', ['/', `/assets/app-${version}.js`, `/assets/game-${version}.js`]);
  vi.stubGlobal('__ENTRY__', `/assets/app-${version}.js`);
  vi.resetModules();
  // The constants are read while the module runs, so each version keeps its own.
  await import('./sw');
  const run = async (name: string) => {
    let work: Promise<unknown> = Promise.resolve();
    vi.stubGlobal('__FILES__', ['/', `/assets/app-${version}.js`, `/assets/game-${version}.js`]);
    vi.stubGlobal('__ENTRY__', `/assets/app-${version}.js`);
    listeners[name]!({ waitUntil: (promise: Promise<unknown>) => (work = promise) } as never);
    await work;
  };
  return {
    install: () => run('install'),
    activate: () => run('activate'),
    /** Null when the worker leaves the request to the browser. */
    ask: async (url: string, init: { method?: string; mode?: string } = {}) => {
      let answer: Promise<Response> | null = null;
      const request = { url: ORIGIN + url, method: 'GET', mode: 'cors', ...init };
      listeners['fetch']!({ request, respondWith: (given: Promise<Response>) => (answer = given) } as never);
      return answer === null ? null : (await (answer as Promise<Response>)).text();
    },
  };
}
const build = (version: string) => ({
  '/': `<script src="/assets/app-${version}.js">`,
  [`/assets/app-${version}.js`]: `app ${version}`,
  [`/assets/game-${version}.js`]: `game ${version}`,
});
const PAGE = { mode: 'navigate' };

beforeEach(() => {
  vi.useRealTimers();
  site = build('1');
  stores = new Map();
  asked.length = 0;
  claim.mockClear();
  vi.stubGlobal('Request', class { url: string; constructor(path: string) { this.url = ORIGIN + path; } });
  vi.stubGlobal('fetch', network);
  vi.stubGlobal('caches', {
    open: openStore,
    keys: async () => [...stores.keys()],
    delete: async (name: string) => stores.delete(name),
    match: async (path: string) => {
      for (const store of stores.values()) if (store.has(path)) return new Response(store.get(path));
      return undefined;
    },
  });
});

describe('the service worker', () => {
  it('keeps every file of its build, and opens the app and a game without a network', async () => {
    const one = await worker('1');
    await one.install();
    await one.activate();
    expect(claim).toHaveBeenCalledOnce();
    site = null;
    expect(await one.ask('/#secret-code', PAGE)).toContain('app-1');
    expect(await one.ask('/assets/game-1.js')).toBe('game 1');
  });

  it('stores nothing later, and never the address of a room', async () => {
    const one = await worker('1');
    await one.install();
    await one.ask('/#secret-code', PAGE);
    site!['/assets/other.js'] = 'other';
    expect(await one.ask('/assets/other.js')).toBe('other');
    const kept = [...stores.values()].flatMap((store) => [...store.keys()]);
    expect(kept.sort()).toEqual(['/', '/assets/app-1.js', '/assets/game-1.js']);
  });

  it('leaves everything else to the browser', async () => {
    const one = await worker('1');
    await one.install();
    expect(await one.ask('/', { method: 'HEAD' })).toBeNull();
    expect(await one.ask('/icon.svg')).toBeNull();
    expect(await one.ask('/elsewhere', PAGE)).toBeNull();
    expect(await one.ask('.other.example/assets/x.js')).toBeNull();
  });

  it('takes the page from the network when it answers, and its copy when that fails or is slow', async () => {
    const one = await worker('1');
    await one.install();
    site = build('2');
    expect(await one.ask('/', PAGE)).toContain('app-2');
    network.mockResolvedValueOnce(new Response('broken', { status: 503 }));
    expect(await one.ask('/', PAGE)).toContain('app-1');
    vi.useFakeTimers();
    network.mockReturnValueOnce(new Promise(() => {}));
    const slow = one.ask('/', PAGE);
    await vi.advanceTimersByTimeAsync(3_000);
    expect(await slow).toContain('app-1');
  });

  it('gives an open page its old files until a new version takes over', async () => {
    const one = await worker('1');
    await one.install();
    await one.activate();
    // The site only has the new files now, and the new worker is waiting.
    site = build('2');
    const two = await worker('2');
    await two.install();
    expect(await one.ask('/assets/game-1.js')).toBe('game 1');
    asked.length = 0;
    // A page that was opened after the update still has the old worker.
    expect(await one.ask('/assets/game-2.js')).toBe('game 2');
    expect(asked).toEqual([]);
    await two.activate();
    expect([...stores.keys()]).toEqual(['room-files-2']);
  });

  it('refuses a mix of two builds, or a build with a file missing', async () => {
    site = { ...build('1'), '/': build('2')['/']! };
    const one = await worker('1');
    await expect(one.install()).rejects.toThrow('different builds');
    expect(stores.size).toBe(0);
    delete site['/assets/game-1.js'];
    await expect(one.install()).rejects.toThrow('not all files');
  });
});
