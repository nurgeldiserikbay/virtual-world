#!/usr/bin/env node
// Keeps vendor/ar-map-web on one tested, pinned build of the ar-map web SDK.
//
//   node scripts/update-ar-map.mjs --tgz ar-map-sdk-web.tgz --sha256 <hex | ar-map-sdk-web.tgz.sha256>
//       install a release package (github.com/nurgeldiserikbay/ar-map, release "sdk-latest")
//   node scripts/update-ar-map.mjs --from <ar-map>/sdk/web/dist
//       install a bundle built in an ar-map checkout (no release checksum)
//   node scripts/update-ar-map.mjs --rollback
//       go back to the previous build (run again to return)
//   node scripts/update-ar-map.mjs --verify
//       check that dist/ and the kept packages are exactly what SDK.lock.json says
//
// The game never copies ar-map sources: it uses the built bundle through the
// workspace package @ar-map/sdk-web. "sdk-latest" is a moving release, so its
// old files cannot be downloaded again: the current and the previous package
// are kept in vendor/ar-map-web/releases. A build from uncommitted ar-map
// sources is refused unless --allow-dirty.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const VENDOR = join(dirname(fileURLToPath(import.meta.url)), '..', 'vendor', 'ar-map-web');
const DIST = join(VENDOR, 'dist');
const RELEASES = join(VENDOR, 'releases');
const LOCK = join(VENDOR, 'SDK.lock.json');

const args = process.argv.slice(2);
const at = (k) => {
  const i = args.indexOf(k);
  return i >= 0 ? args[i + 1] : undefined;
};
const fail = (msg) => {
  console.error(msg);
  process.exit(1);
};
const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');
const readLock = () => (existsSync(LOCK) ? JSON.parse(readFileSync(LOCK, 'utf8')) : null);

/** All files under a folder, as sorted paths with forward slashes. */
function files(dir, prefix = '') {
  return readdirSync(dir)
    .sort()
    .flatMap((f) => (statSync(join(dir, f)).isDirectory() ? files(join(dir, f), `${prefix}${f}/`) : [`${prefix}${f}`]));
}

/** One checksum for a folder: every file's path and content. */
function treeSha256(dir) {
  const h = createHash('sha256');
  for (const f of files(dir).sort()) h.update(`${sha256(readFileSync(join(dir, f)))}  ${f}\n`);
  return h.digest('hex');
}

/** Extracts a package and returns the folder that holds the bundle. */
function unpack(tgz) {
  const tmp = mkdtempSync(join(tmpdir(), 'ar-map-sdk-'));
  // Run inside the folder with plain names: tar on Windows reads "C:" as a host.
  cpSync(tgz, join(tmp, 'sdk.tgz'));
  execFileSync('tar', ['-xzf', 'sdk.tgz'], { cwd: tmp });
  return { tmp, dir: join(tmp, 'package') };
}

function readBuild(dir) {
  if (!existsSync(join(dir, 'ar-map-web.js')) || !existsSync(join(dir, 'BUILD.json'))) fail(`${dir}: not an ar-map web bundle (ar-map-web.js / BUILD.json missing)`);
  const info = JSON.parse(readFileSync(join(dir, 'BUILD.json'), 'utf8'));
  if (!/^[0-9a-f]{40}$/.test(info.commit ?? '')) fail(`${dir}: BUILD.json has no ar-map commit`);
  return info;
}

/** Puts a bundle into dist/ without source maps and without the package's own package.json. */
function install(dir) {
  const next = `${DIST}.next`;
  rmSync(next, { recursive: true, force: true });
  cpSync(dir, next, { recursive: true, filter: (p) => !p.endsWith('.map') && p !== join(dir, 'package.json') && p !== join(dir, 'README.md') });
  // Source maps stay in ar-map (size); drop the dangling references to them.
  for (const f of files(next).filter((x) => x.endsWith('.js'))) {
    const p = join(next, f);
    writeFileSync(p, readFileSync(p, 'utf8').replace(/\n\/\/# sourceMappingURL=\S+\s*$/, '\n'));
  }
  rmSync(DIST, { recursive: true, force: true });
  renameSync(next, DIST);
}

/** Keeps a bundle as a package file, so the game can go back to it. */
function pack(dir, name) {
  const tmp = mkdtempSync(join(tmpdir(), 'ar-map-pack-'));
  cpSync(dir, join(tmp, 'package'), { recursive: true });
  execFileSync('tar', ['-czf', 'sdk.tgz', 'package'], { cwd: tmp });
  mkdirSync(RELEASES, { recursive: true });
  cpSync(join(tmp, 'sdk.tgz'), join(RELEASES, name));
  rmSync(tmp, { recursive: true, force: true });
}

function entry(info, name, source) {
  return { commit: info.commit, bundle: info.bundle, builtAt: info.builtAt, package: name, sha256: sha256(readFileSync(join(RELEASES, name))), source, distSha256: treeSha256(DIST) };
}

function writeLock(current, previous) {
  const keep = new Set([current.package, previous?.package]);
  for (const f of readdirSync(RELEASES)) if (!keep.has(f)) rmSync(join(RELEASES, f));
  writeFileSync(LOCK, `${JSON.stringify({ current, previous: previous ?? null }, null, 2)}\n`);
}

function checkPackage(e) {
  const p = join(RELEASES, e.package);
  if (!existsSync(p)) return `${e.package} is missing`;
  const got = sha256(readFileSync(p));
  return got === e.sha256 ? null : `${e.package}: sha256 ${got}, expected ${e.sha256}`;
}

if (args.includes('--verify')) {
  const lock = readLock() ?? fail('SDK.lock.json is missing');
  const bad = [checkPackage(lock.current), lock.previous && checkPackage(lock.previous)].filter(Boolean);
  const build = readBuild(DIST);
  if (build.commit !== lock.current.commit) bad.push(`dist is ar-map ${build.commit}, expected ${lock.current.commit}`);
  const tree = treeSha256(DIST);
  if (tree !== lock.current.distSha256) bad.push(`dist was changed: sha256 ${tree}, expected ${lock.current.distSha256}`);
  if (bad.length) fail(bad.join('\n'));
  console.log(`ar-map SDK ok: ${lock.current.commit} (${lock.current.package})`);
} else if (args.includes('--rollback')) {
  const lock = readLock();
  if (!lock?.previous) fail('no previous build to go back to');
  const bad = checkPackage(lock.previous);
  if (bad) fail(bad);
  const { tmp, dir } = unpack(join(RELEASES, lock.previous.package));
  const info = readBuild(dir);
  if (info.commit !== lock.previous.commit) fail(`${lock.previous.package} is ar-map ${info.commit}, expected ${lock.previous.commit}`);
  install(dir);
  rmSync(tmp, { recursive: true, force: true });
  writeLock({ ...lock.previous, distSha256: treeSha256(DIST) }, lock.current);
  console.log(`vendor/ar-map-web/dist ← ar-map ${info.commit} (rolled back from ${lock.current.commit})`);
} else {
  const tgz = at('--tgz');
  const from = at('--from');
  if (!tgz === !from) {
    console.error('usage: node scripts/update-ar-map.mjs --tgz <file> --sha256 <hex|file> | --from <dir> [--allow-dirty] | --rollback | --verify');
    process.exit(2);
  }
  let dir = from && resolve(from);
  let tmp = null;
  if (tgz) {
    const given = at('--sha256') ?? fail('--sha256 is required with --tgz (the release has ar-map-sdk-web.tgz.sha256)');
    const want = (existsSync(given) ? readFileSync(given, 'utf8') : given).trim().split(/\s+/)[0].toLowerCase();
    const got = sha256(readFileSync(tgz));
    if (got !== want) fail(`${tgz}: sha256 ${got}, expected ${want}`);
    ({ tmp, dir } = unpack(resolve(tgz)));
  }
  const info = readBuild(dir);
  if (info.dirty && !args.includes('--allow-dirty')) fail(`bundle was built from uncommitted ar-map sources (commit ${info.commit}); commit there first or pass --allow-dirty`);
  if (!info.wasmCore) console.warn('warning: this bundle has no C++ core inside; tracking will run on the TypeScript path');

  // What is installed now becomes the build to go back to.
  const lock = readLock();
  let previous = lock && lock.current.commit !== info.commit ? lock.current : (lock?.previous ?? null);
  if (!lock && existsSync(join(DIST, 'BUILD.json'))) {
    const old = readBuild(DIST);
    const name = `ar-map-sdk-web-${old.commit.slice(0, 8)}.tgz`;
    pack(DIST, name);
    previous = entry(old, name, 'repacked from this repository');
  }
  const name = `ar-map-sdk-web-${info.commit.slice(0, 8)}.tgz`;
  mkdirSync(RELEASES, { recursive: true });
  if (tgz) cpSync(resolve(tgz), join(RELEASES, name));
  else pack(dir, name);
  install(dir);
  if (tmp) rmSync(tmp, { recursive: true, force: true });
  writeLock(entry(info, name, tgz ? 'release sdk-latest' : 'local build'), previous);
  console.log(`vendor/ar-map-web/dist ← ar-map ${info.commit}${info.dirty ? ' (dirty)' : ''}, bundle ${info.bundle}, core ${info.wasmCore ? 'wasm' : 'ts'}`);
}
