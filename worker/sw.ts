// The service worker: it keeps a copy of Room's own files, so that a game still opens during a call
// with a bad connection, and so that the app can start offline and say why a call cannot.
//
// - Only the files of this build are kept, all of them when the worker is installed, never later.
// - A room code can be in the address of a page, after the #. Addresses that come with a request are
//   therefore only compared by path, and never stored or logged.
// - A new build waits until every open page is closed. Nothing is swapped or reloaded during a call.
//
// The build turns this file into /sw.js (worker/plugin.ts). It is a classic script: no imports.

// Filled in by the build.
declare const __VERSION__: string;
declare const __FILES__: readonly string[];
declare const __ENTRY__: string;

const worker = self as unknown as ServiceWorkerGlobalScope;

const PREFIX = 'room-files-';
const CACHE = PREFIX + __VERSION__;
const PAGE = '/';
/** On a connection that hardly works, the copy of the page is better than waiting. */
const PAGE_WAIT_MS = 3_000;

async function keepFiles() {
  const cache = await caches.open(CACHE);
  // One missing file fails the whole installation, and the browser tries again at a later visit.
  await cache.addAll(__FILES__.map((path) => new Request(path, { cache: 'reload' })));
  // A build that went live in the middle of this would mix two versions.
  const page = await (await cache.match(PAGE))?.text();
  if (!page?.includes(__ENTRY__)) {
    await caches.delete(CACHE);
    throw new Error('These files are from different builds.');
  }
}

async function dropOldFiles() {
  for (const name of await caches.keys()) {
    if (name.startsWith(PREFIX) && name !== CACHE) await caches.delete(name);
  }
  // The first visit has no worker yet. This page may be in a call, so it gets the copies too.
  await worker.clients.claim();
}

/** The newest page when the network answers, so that a normal visit is never out of date. */
async function openPage(request: Request): Promise<Response> {
  const online = fetch(request);
  const copy = async () => (await caches.open(CACHE)).match(PAGE);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const tooLong = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), PAGE_WAIT_MS);
  });
  const answer = await Promise.race([online.catch(() => null), tooLong]);
  clearTimeout(timer);
  if (answer && answer.status < 500) return answer;
  return (await copy()) ?? online;
}

/** File names change with their content, so a copy from any build is the right one. The page may be
 * newer than this worker: its files are then in the copy of the worker that is waiting. */
const openFile = async (request: Request, path: string): Promise<Response> =>
  (await caches.match(path, { ignoreVary: true })) ?? fetch(request);

worker.addEventListener('install', (event) => event.waitUntil(keepFiles()));
worker.addEventListener('activate', (event) => event.waitUntil(dropOldFiles()));
worker.addEventListener('fetch', (event) => {
  const { request } = event;
  const { origin, pathname } = new URL(request.url);
  // Everything else goes to the network untouched, also the check that the site can be reached.
  if (request.method !== 'GET' || origin !== worker.location.origin) return;
  if (request.mode === 'navigate') {
    if (pathname === PAGE) event.respondWith(openPage(request));
  } else if (pathname.startsWith('/assets/')) {
    event.respondWith(openFile(request, pathname));
  }
});
