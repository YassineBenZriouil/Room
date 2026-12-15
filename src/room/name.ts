export const MAX_NAME_LENGTH = 24;

// Control characters, line breaks and direction overrides can hide or reorder text around a name.
const FORBIDDEN = /[\p{Cc}\p{Cs}\p{Zl}\p{Zp}‪-‮⁦-⁩]/u;
const VISIBLE = /[\p{L}\p{N}\p{P}\p{S}]/u;

/** The name as it is stored and sent, or null if it breaks the rules. */
export function cleanName(input: string): string | null {
  const name = input.normalize('NFC').trim().replace(/ +/g, ' ');
  if (FORBIDDEN.test(name) || !VISIBLE.test(name)) return null;
  return [...name].length <= MAX_NAME_LENGTH ? name : null;
}

/** For names from other people: they must already be clean, not merely fixable. */
export function isCleanName(value: unknown): value is string {
  return typeof value === 'string' && value.length <= MAX_NAME_LENGTH * 2 && cleanName(value) === value;
}

export function nameError(input: string): string | null {
  if (cleanName(input) !== null) return null;
  if (input.trim() === '') return 'Enter your name.';
  if ([...input.trim()].length > MAX_NAME_LENGTH) return `Use ${MAX_NAME_LENGTH} characters or fewer.`;
  return 'Use letters, numbers or symbols that people can see.';
}
