// Writes /sw.js at the end of a build, with the list of files the app needs: the page
// and everything in /assets. Icons and the like are for the system, not for a call.
import { createHash } from 'node:crypto';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { transformWithOxc, type Plugin } from 'vite';

export function serviceWorker(): Plugin {
  let outDir = 'dist';
  return {
    name: 'room-service-worker',
    apply: 'build',
    configResolved: (config) => {
      outDir = resolve(config.root, config.build.outDir);
    },
    closeBundle: async () => {
      const found = await readdir(outDir, { recursive: true, withFileTypes: true });
      const files = found
        .filter((each) => each.isFile())
        .map((each) => join(each.parentPath, each.name))
        .filter((file) => relative(outDir, file) === 'index.html' || relative(outDir, file).startsWith('assets'))
        .sort();
      const source = await readFile(fileURLToPath(new URL('sw.ts', import.meta.url)), 'utf8');
      const version = createHash('sha256').update(source);
      for (const file of files) version.update(relative(outDir, file)).update(await readFile(file));

      const paths = files.map((file) => `/${relative(outDir, file).split(sep).join('/')}`);
      const entry = /\/assets\/index-[^"]+\.js/.exec(await readFile(join(outDir, 'index.html'), 'utf8'))?.[0];
      if (!entry) throw new Error('The entry file is missing from index.html');
      const { code } = await transformWithOxc(source, 'sw.ts', {
        target: 'es2022',
        define: {
          __VERSION__: JSON.stringify(version.digest('hex').slice(0, 12)),
          __ENTRY__: JSON.stringify(entry),
          // The page is kept under the address that people open.
          __FILES__: JSON.stringify(paths.map((path) => (path === '/index.html' ? '/' : path))),
        },
      });
      if (/^(import|export)\b/m.test(code)) throw new Error('worker/sw.ts must stay a classic script');
      await writeFile(join(outDir, 'sw.js'), code);
    },
  };
}
