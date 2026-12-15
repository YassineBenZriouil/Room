import { describe, expect, it } from 'vitest';
import { cleanName, isCleanName, nameError } from './name';

describe('names', () => {
  it('trims and joins repeated spaces', () => {
    expect(cleanName('  Ana   Maria ')).toBe('Ana Maria');
  });

  it('accepts 1 to 24 characters, counting an astral character once', () => {
    expect(cleanName('A')).toBe('A');
    expect(cleanName('a'.repeat(24))).toBe('a'.repeat(24));
    expect(cleanName('a'.repeat(25))).toBeNull();
    expect(cleanName('𝒜'.repeat(24))).toBe('𝒜'.repeat(24));
  });

  it.each(['', '   ', '​', 'Ana\nSam', 'Ana\u0000', '‮anA', 'Ana Sam'])('refuses %j', (name) =>
    expect(cleanName(name)).toBeNull(),
  );

  it('accepts other scripts', () => {
    for (const name of ['آنا', 'Zoë', '安娜', "O'Neil"]) expect(isCleanName(name)).toBe(true);
  });

  it('refuses bad names from others rather than repairing them', () => {
    for (const bad of [' Ana', 'a'.repeat(25), 'a'.repeat(5000), '', null, 7, { name: 'Ana' }, ['Ana']]) {
      expect(isCleanName(bad)).toBe(false);
    }
  });

  it('says what to do', () => {
    expect(nameError('Ana')).toBeNull();
    expect(nameError(' ')).toBe('Enter your name.');
    expect(nameError('a'.repeat(25))).toBe('Use 24 characters or fewer.');
    expect(nameError('​')).toMatch(/can see/);
  });
});
