import { API_BASE } from '../data/remoteRepo';

/** Asset URLs are stored as `/api/assets/...`; prefix the API host when it is elsewhere. */
export function resolveAssetUrl(url: string): string {
  if (url.startsWith('/api/') && /^https?:\/\//.test(API_BASE)) return API_BASE.replace(/\/api\/?$/, '') + url;
  return url;
}
