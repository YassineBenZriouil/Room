// Checks at the end of a build. The build fails if the first visit has become too large, or if the
// security headers in vercel.json would block the small theme script in index.html.
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import type { Plugin } from 'vite';

/** Everything the browser must have before the first screen, compressed. */
const MAX_FIRST_LOAD_KB = 115;

/** The scripts and styles that the page asks for itself. */
export const firstFiles = (page: string): string[] =>
  [...page.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map((match) => match[1]!);

/** How the Content-Security-Policy names each script that is written in the page. */
export const inlineScripts = (page: string): string[] =>
  [...page.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(
    (match) => `'sha256-${createHash('sha256').update(match[1]!).digest('base64')}'`,
  );

export function checkPolicy(page: string, config: string): void {
  const { headers } = JSON.parse(config) as { headers: { headers: { key: string; value: string }[] }[] };
  const policy = headers.flatMap((each) => each.headers).find(({ key }) => key === 'Content-Security-Policy')?.value ?? '';
  const allowed = policy.match(/script-src ([^;]*)/)?.[1]?.split(' ').filter((source) => source.startsWith("'sha256-")) ?? [];
  const needed = inlineScripts(page);
  if (allowed.join() !== needed.join()) {
    throw new Error(`script-src in vercel.json must have exactly: ${needed.join(' ')}`);
  }
}

export function releaseChecks(): Plugin {
  let root = '';
  let outDir = '';
  return {
    name: 'room-release-checks',
    apply: 'build',
    configResolved: (config) => {
      root = config.root;
      outDir = resolve(config.root, config.build.outDir);
    },
    closeBundle: async () => {
      const page = await readFile(join(outDir, 'index.html'), 'utf8');
      checkPolicy(page, await readFile(join(root, 'vercel.json'), 'utf8'));
      const files = await Promise.all(firstFiles(page).map((path) => readFile(join(outDir, path))));
      const kilobytes = [Buffer.from(page), ...files].reduce((sum, file) => sum + gzipSync(file).length, 0) / 1000;
      if (files.length < 2) throw new Error('No script or style was found in index.html');
      if (kilobytes > MAX_FIRST_LOAD_KB) {
        throw new Error(`The first load is ${kilobytes.toFixed(1)} kB compressed. The limit is ${MAX_FIRST_LOAD_KB} kB.`);
      }
      console.log(`First load: ${kilobytes.toFixed(1)} kB compressed, of at most ${MAX_FIRST_LOAD_KB} kB`);
    },
  };
}
