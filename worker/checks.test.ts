import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { checkPolicy, firstFiles, inlineScripts } from './checks.ts';

const page = readFileSync('index.html', 'utf8');
const config = readFileSync('vercel.json', 'utf8');

it('allows the theme script in index.html, and notices when it has changed', () => {
  expect(inlineScripts(page)).toHaveLength(1);
  expect(() => checkPolicy(page, config)).not.toThrow();
  expect(() => checkPolicy(page.replace("'theme'", "'other'"), config)).toThrow(/vercel\.json must have/);
  expect(() => checkPolicy(page.replace('<script>', '<script>1</script><script>'), config)).toThrow();
});

it('finds the files of the first load', () => {
  expect(firstFiles('<script src="/assets/a.js"></script><link href="/assets/b.css"><link href="/icon.svg">')).toEqual([
    '/assets/a.js',
    '/assets/b.css',
  ]);
});

it('has the headers that a call needs', () => {
  expect(config).toContain("connect-src 'self' wss:;");
  for (const each of ['microphone=(self)', 'screen-wake-lock=(self)', 'web-share=(self)', 'autoplay=(self)']) {
    expect(config).toContain(each);
  }
  // A missing file must answer 404.
  expect(JSON.parse(config)).not.toHaveProperty('rewrites');
});
