// The room code is the only key to a room: whoever has the link can join. It is 128 random bits
// as base64url, which is always 22 characters. The last character holds only 2 bits, so it can
// be one of four letters; checking that catches some mistyped links too.
const CODE = /^[A-Za-z0-9_-]{21}[AQgw]$/;

export function createRoomCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return btoa(String.fromCharCode(...bytes))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replaceAll('=', '');
}

export type HashRoute = { kind: 'none' } | { kind: 'damaged' } | { kind: 'privacy' } | { kind: 'room'; code: string };

export function readHash(hash: string): HashRoute {
  const code = hash.replace(/^#/, '');
  if (code === '') return { kind: 'none' };
  if (code === 'privacy') return { kind: 'privacy' };
  return CODE.test(code) ? { kind: 'room', code } : { kind: 'damaged' };
}
