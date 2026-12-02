import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile, access } from 'node:fs/promises';
import { join } from 'node:path';
import { ApiError } from './errors.js';

export const MAX_ASSET_BYTES = 15 * 1024 * 1024;

const TYPES: Record<string, { ext: string; check: (b: Buffer) => boolean }> = {
  'model/gltf-binary': { ext: 'glb', check: isGlb },
  'image/png': { ext: 'png', check: (b) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) },
  'image/jpeg': { ext: 'jpg', check: (b) => b[0] === 0xff && b[1] === 0xd8 },
  'image/webp': { ext: 'webp', check: (b) => b.subarray(0, 4).toString() === 'RIFF' && b.subarray(8, 12).toString() === 'WEBP' },
};

export const ASSET_MIME: Record<string, string> = { glb: 'model/gltf-binary', png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp' };

/** A binary glTF 2.0 file: magic "glTF", version 2, declared length = actual. */
export function isGlb(b: Buffer): boolean {
  return b.length >= 20 && b.subarray(0, 4).toString('latin1') === 'glTF' && b.readUInt32LE(4) === 2 && b.readUInt32LE(8) === b.length;
}

export interface AssetStore {
  put(bytes: Buffer, mime: string): Promise<{ key: string; url: string; size: number }>;
  get(key: string): Promise<{ bytes: Buffer; mime: string }>;
}

/**
 * Files named by their SHA-256, so a URL never changes meaning and can be
 * cached forever. Local disk for now; an S3-compatible store can implement
 * the same interface.
 */
export class LocalAssetStore implements AssetStore {
  constructor(private readonly dir: string) {}

  async put(bytes: Buffer, mime: string): Promise<{ key: string; url: string; size: number }> {
    const t = TYPES[mime];
    if (!t) throw new ApiError('bad_request', { message: 'unsupported file type' });
    if (bytes.length > MAX_ASSET_BYTES) throw new ApiError('bad_request', { message: 'file too large' });
    if (!t.check(bytes)) throw new ApiError('bad_request', { message: `not a valid ${t.ext} file` });
    const key = `${createHash('sha256').update(bytes).digest('hex')}.${t.ext}`;
    await mkdir(this.dir, { recursive: true });
    const path = join(this.dir, key);
    try {
      await access(path);
    } catch {
      await writeFile(path, bytes);
    }
    return { key, url: `/api/assets/${key}`, size: bytes.length };
  }

  async get(key: string): Promise<{ bytes: Buffer; mime: string }> {
    const m = /^[a-f0-9]{64}\.(glb|png|jpg|webp)$/.exec(key);
    if (!m) throw new ApiError('not_found');
    try {
      return { bytes: await readFile(join(this.dir, key)), mime: ASSET_MIME[m[1]!]! };
    } catch {
      throw new ApiError('not_found');
    }
  }
}
