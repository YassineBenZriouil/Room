import { createUserIdentity, exportUserIdentity, importUserIdentity } from 'trystero';
import { expect, it } from 'vitest';
import { loadIdentity } from './identity';

const tools = { createUserIdentity, exportUserIdentity, importUserIdentity };
const idIn = async (code: string) => (await loadIdentity(tools, code)).userId;

it('is the same person after a refresh, and someone else in another room', async () => {
  const id = await idIn('one');
  expect(await idIn('one')).toBe(id);
  expect(await idIn('two')).not.toBe(id);
  expect(await idIn('one')).toBe(id);
});

it('keeps the rooms used last, without their codes', async () => {
  const first = await idIn('room 0');
  for (let i = 1; i <= 20; i++) await idIn(`room ${i}`);
  const saved = localStorage.getItem('room.identities') ?? '';
  expect(JSON.parse(saved)).toHaveLength(20);
  expect(saved).not.toContain('room 1');
  expect(await idIn('room 0')).not.toBe(first);
});

it('starts again when the saved list or key is damaged', async () => {
  localStorage.setItem('room.identities', '{');
  const id = await idIn('one');
  const saved = JSON.parse(localStorage.getItem('room.identities')!) as { key: string }[];
  saved[0]!.key = 'damaged';
  localStorage.setItem('room.identities', JSON.stringify(saved));
  expect(await idIn('one')).not.toBe(id);
});
