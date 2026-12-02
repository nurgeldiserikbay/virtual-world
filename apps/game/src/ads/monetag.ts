import type { ClientConfig, RemoteRepo } from '../data/remoteRepo';

type ShowFn = (opts: { ymid: string }) => Promise<unknown>;

let sdkLoading: Promise<void> | null = null;

/** Loads the Monetag SDK tag once (src and zone come from the server config). */
function loadSdk(zoneId: string, src: string): Promise<void> {
  if (sdkLoading) return sdkLoading;
  sdkLoading = new Promise<void>((resolve, reject) => {
    const s = document.createElement('script');
    s.src = src;
    s.async = true;
    s.dataset.zone = zoneId;
    s.dataset.sdk = `show_${zoneId}`;
    s.onload = () => resolve();
    s.onerror = () => {
      sdkLoading = null;
      reject(new Error('sdk'));
    };
    document.head.append(s);
  });
  return sdkLoading;
}

export type AdOutcome = { ok: true; reward: number; coins: number } | { ok: false; reason: 'disabled' | 'daily_limit' | 'unavailable' | 'not_confirmed' };

/**
 * Rewarded ad: the server issues a ymid, the SDK shows the ad, and coins
 * arrive only when Monetag confirms a paid view to our server. We poll the
 * session for up to ~30 s to show the result.
 */
export async function watchRewardedAd(repo: RemoteRepo, cfg: ClientConfig): Promise<AdOutcome> {
  if (!cfg.ads.enabled) return { ok: false, reason: 'disabled' };
  let session: { ymid: string; zoneId: string; reward: number };
  try {
    session = await repo.startAd();
  } catch (e) {
    const reason = (e as { reason?: string }).reason;
    return { ok: false, reason: reason === 'daily_limit' ? 'daily_limit' : 'unavailable' };
  }
  try {
    await loadSdk(session.zoneId, cfg.ads.sdkSrc);
    const show = (window as unknown as Record<string, ShowFn | undefined>)[`show_${session.zoneId}`];
    if (!show) return { ok: false, reason: 'unavailable' };
    await show({ ymid: session.ymid });
  } catch {
    // The ad may still have been counted; check with the server below.
  }
  for (let i = 0; i < 20; i++) {
    const s = await repo.adStatus(session.ymid).catch(() => null);
    if (s?.status === 'rewarded') return { ok: true, reward: s.reward, coins: s.coins };
    await new Promise((r) => setTimeout(r, 1500));
  }
  return { ok: false, reason: 'not_confirmed' };
}
