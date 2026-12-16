import type { Verdict } from './state';

export const MAX_GUESS_LENGTH = 24;

// Control characters and direction overrides can hide or reorder the text around a guess.
const FORBIDDEN = /[\p{Cc}\p{Cs}\p{Zl}\p{Zp}‪-‮⁦-⁩]/u;

/** A guess as it may be sent and shown, or null if it is empty, too long or not plain text. */
export function cleanGuess(input: unknown): string | null {
  if (typeof input !== 'string' || input.length > MAX_GUESS_LENGTH * 4) return null;
  const text = input.normalize('NFC').trim().replace(/\s+/g, ' ');
  if (FORBIDDEN.test(text) || !/[\p{L}\p{N}]/u.test(text)) return null;
  return [...text].length <= MAX_GUESS_LENGTH ? text : null;
}

/** Only letters and digits, without case, accents, spaces or punctuation. */
const squash = (text: string) =>
  text
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, '');

/** How many single-letter changes turn one text into the other. */
function distance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) {
      next.push(Math.min(row[j]! + 1, next[j - 1]! + 1, row[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1)));
    }
    row = next;
  }
  return row[b.length]!;
}

/**
 * 'close' also covers any guess that contains the word, because the text of a 'wrong' guess is
 * shown to everyone and must not give the word away.
 */
export function judge(word: string, guess: string): Verdict {
  const target = squash(word);
  const text = squash(guess);
  if (text === target || squash(guess.trim().replace(/^(a|an|the)\s+/i, '')) === target) return 'right';
  const slack = target.length >= 7 ? 2 : 1;
  return text.includes(target) || distance(text, target) <= slack ? 'close' : 'wrong';
}
