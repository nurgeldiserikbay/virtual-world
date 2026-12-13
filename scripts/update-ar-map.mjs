#!/usr/bin/env node
// Updates vendor/ar-map-web/dist to a tested build of the ar-map web SDK.
//
//   node scripts/update-ar-map.mjs --from ../ar-map/sdk/web/dist
//       copy a bundle already built in an ar-map checkout
//       (there: bindings/web `npm run build:wasm`, then sdk/web `npm run build:bundle`)
//
// The game never copies ar-map sources: it uses this built bundle through the
// workspace package @ar-map/sdk-web, pinned to the commit in dist/BUILD.json.
// A build from uncommitted ar-map sources is refused unless --allow-dirty.
import { cpSync, existsSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2);
const at = (k) => {
  const i = args.indexOf(k);
  return i >= 0 ? args[i + 1] : undefined;
};
const from = at('--from');
if (!from) {
  console.error('usage: node scripts/update-ar-map.mjs --from <ar-map>/sdk/web/dist [--allow-dirty]');
  process.exit(2);
}
const src = resolve(from);
const build = join(src, 'BUILD.json');
if (!existsSync(join(src, 'ar-map-web.js')) || !existsSync(build)) {
  console.error(`${src}: not an ar-map web bundle (ar-map-web.js / BUILD.json missing)`);
  process.exit(1);
}
const info = JSON.parse(readFileSync(build, 'utf8'));
if (info.dirty && !args.includes('--allow-dirty')) {
  console.error(`bundle was built from uncommitted ar-map sources (commit ${info.commit}); commit there first or pass --allow-dirty`);
  process.exit(1);
}
if (!info.wasmCore) console.warn('warning: this bundle has no C++ core inside; tracking will run on the TypeScript path');
const dest = join(dirname(fileURLToPath(import.meta.url)), '..', 'vendor', 'ar-map-web', 'dist');
rmSync(dest, { recursive: true, force: true });
cpSync(src, dest, { recursive: true, filter: (p) => !p.endsWith('.map') });
// Source maps stay in ar-map (size); drop the dangling references to them.
const strip = (d) => {
  for (const f of readdirSync(d)) {
    const p = join(d, f);
    if (statSync(p).isDirectory()) strip(p);
    else if (p.endsWith('.js')) writeFileSync(p, readFileSync(p, 'utf8').replace(/\n\/\/# sourceMappingURL=\S+\s*$/, '\n'));
  }
};
strip(dest);
console.log(`vendor/ar-map-web/dist ← ar-map ${info.commit}${info.dirty ? ' (dirty)' : ''}, bundle ${info.bundle}, core ${info.wasmCore ? 'wasm' : 'ts'}`);
