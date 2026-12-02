import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile, access } from 'node:fs/promises';
import { join } from 'node:path';
import { AwsClient } from 'aws4fetch';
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
  /** A CDN address to redirect to instead of serving the bytes, if there is one. */
  publicUrl?(key: string): string | null;
}

/** Checks an upload and gives it its content-addressed name. */
export function assetKey(bytes: Buffer, mime: string): string {
  const t = TYPES[mime];
  if (!t) throw new ApiError('bad_request', { message: 'unsupported file type' });
  if (bytes.length > MAX_ASSET_BYTES) throw new ApiError('bad_request', { message: 'file too large' });
  if (!t.check(bytes)) throw new ApiError('bad_request', { message: `not a valid ${t.ext} file` });
  return `${createHash('sha256').update(bytes).digest('hex')}.${t.ext}`;
}

/** Validates a key from a URL and returns its MIME type. */
export function keyMime(key: string): string {
  const m = /^[a-f0-9]{64}\.(glb|png|jpg|webp)$/.exec(key);
  if (!m) throw new ApiError('not_found');
  return ASSET_MIME[m[1]!]!;
}

/**
 * Files named by their SHA-256, so a URL never changes meaning and can be
 * cached forever. Local disk for now; an S3-compatible store can implement
 * the same interface.
 */
export class LocalAssetStore implements AssetStore {
  constructor(private readonly dir: string) {}

  async put(bytes: Buffer, mime: string): Promise<{ key: string; url: string; size: number }> {
    const key = assetKey(bytes, mime);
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
    const mime = keyMime(key);
    try {
      return { bytes: await readFile(join(this.dir, key)), mime };
    } catch {
      throw new ApiError('not_found');
    }
  }
}

export interface S3Config {
  /** e.g. https://<account-id>.r2.cloudflarestorage.com */
  endpoint: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  /** "auto" for Cloudflare R2. */
  region?: string;
  /** Public address of the bucket (r2.dev or a custom domain); files are then served from the CDN. */
  publicBaseUrl?: string;
  /** Prefix for object names, e.g. "assets/". */
  prefix?: string;
}

/**
 * Cloudflare R2 (or any S3-compatible storage). Same content-addressed keys
 * as on disk, so moving between stores never changes item URLs.
 */
export class S3AssetStore implements AssetStore {
  private readonly client: AwsClient;
  private readonly base: string;
  private readonly prefix: string;

  constructor(private readonly cfg: S3Config) {
    this.client = new AwsClient({
      accessKeyId: cfg.accessKeyId,
      secretAccessKey: cfg.secretAccessKey,
      service: 's3',
      region: cfg.region ?? 'auto',
    });
    this.base = `${cfg.endpoint.replace(/\/+$/, '')}/${encodeURIComponent(cfg.bucket)}`;
    this.prefix = cfg.prefix ?? '';
  }

  private url(key: string): string {
    return `${this.base}/${this.prefix}${key}`;
  }

  async put(bytes: Buffer, mime: string): Promise<{ key: string; url: string; size: number }> {
    const key = assetKey(bytes, mime);
    const head = await this.client.fetch(this.url(key), { method: 'HEAD' });
    if (head.status === 404) {
      const res = await this.client.fetch(this.url(key), {
        method: 'PUT',
        body: new Uint8Array(bytes),
        headers: { 'content-type': mime, 'cache-control': 'public, max-age=31536000, immutable' },
      });
      if (!res.ok) throw new Error(`storage upload failed: ${res.status} ${await res.text()}`);
    } else if (!head.ok) {
      throw new Error(`storage check failed: ${head.status}`);
    }
    return { key, url: `/api/assets/${key}`, size: bytes.length };
  }

  async get(key: string): Promise<{ bytes: Buffer; mime: string }> {
    const mime = keyMime(key);
    const res = await this.client.fetch(this.url(key));
    if (res.status === 404) throw new ApiError('not_found');
    if (!res.ok) throw new Error(`storage read failed: ${res.status}`);
    return { bytes: Buffer.from(await res.arrayBuffer()), mime };
  }

  publicUrl(key: string): string | null {
    if (!this.cfg.publicBaseUrl) return null;
    keyMime(key);
    return `${this.cfg.publicBaseUrl.replace(/\/+$/, '')}/${this.prefix}${key}`;
  }
}

/** Picks the store from the environment: R2/S3 when configured, else local disk. */
export function assetStoreFromEnv(env: NodeJS.ProcessEnv = process.env): AssetStore {
  const { S3_ENDPOINT, S3_BUCKET, S3_ACCESS_KEY_ID, S3_SECRET_ACCESS_KEY } = env;
  if (S3_ENDPOINT && S3_BUCKET && S3_ACCESS_KEY_ID && S3_SECRET_ACCESS_KEY) {
    return new S3AssetStore({
      endpoint: S3_ENDPOINT,
      bucket: S3_BUCKET,
      accessKeyId: S3_ACCESS_KEY_ID,
      secretAccessKey: S3_SECRET_ACCESS_KEY,
      region: env.S3_REGION,
      publicBaseUrl: env.ASSETS_PUBLIC_URL,
      prefix: env.S3_PREFIX,
    });
  }
  return new LocalAssetStore(env.ASSETS_DIR ?? './data/assets');
}
