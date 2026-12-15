import { describe, expect, it } from 'vitest';
import { createRoomCode, readHash } from './code';

describe('room codes', () => {
  it('holds 128 random bits in URL-safe characters, and reads back', () => {
    const codes = Array.from({ length: 200 }, createRoomCode);
    expect(new Set(codes).size).toBe(200);
    for (const code of codes) {
      expect(code).toMatch(/^[A-Za-z0-9_-]{22}$/);
      expect(readHash(`#${code}`)).toEqual({ kind: 'room', code });
    }
  });

  it('treats no hash as no room', () => {
    expect(readHash('')).toEqual({ kind: 'none' });
    expect(readHash('#')).toEqual({ kind: 'none' });
  });

  it.each(['#abc', '#AAAAAAAAAAAAAAAAAAAAAA.', '#AAAAAAAAAAAAAAAAAAAAAAA', '#AAAAAAAAAAAAAAAAAAAAAB', '#%20'])(
    'reports %s as damaged',
    (hash) => expect(readHash(hash)).toEqual({ kind: 'damaged' }),
  );
});
