import { afterEach, expect, it, vi } from 'vitest';
import { correctClock, readClockError } from './clock';

const server = (date: string | null) =>
  vi.fn<typeof fetch>(() => Promise.resolve(new Response(null, date === null ? {} : { headers: { date } })));
const at = (ms: number) => server(new Date(ms).toUTCString());

afterEach(() => correctClock(at(new Date().getTime())));

it('reads the time from the server of this page, past every cache', async () => {
  const ask = server('Wed, 16 Dec 2026 12:00:00 GMT');
  expect(await readClockError(ask, () => Date.parse('2026-12-16T11:58:00Z'))).toBe(120_500);
  expect(ask).toHaveBeenCalledWith('/', expect.objectContaining({ method: 'HEAD', cache: 'no-store' }));
});

it('corrects a wrong clock, and a right one is left alone', async () => {
  const real = new Date().getTime();
  await correctClock(at(real + 60_000));
  expect(Math.abs(Date.now() - real - 60_000)).toBeLessThan(2_000);
  await correctClock(at(new Date().getTime()));
  expect(Math.abs(Date.now() - new Date().getTime())).toBeLessThan(50);
});

it.each([
  ['no answer', vi.fn<typeof fetch>(() => Promise.reject(new TypeError('offline')))],
  ['no time in the answer', server(null)],
  ['a damaged time', server('soon')],
])('changes nothing with %s', async (_, ask) => {
  await correctClock(ask);
  expect(Math.abs(Date.now() - new Date().getTime())).toBeLessThan(50);
});
