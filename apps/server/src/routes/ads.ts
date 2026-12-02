import type { FastifyInstance } from 'fastify';
import { adSessionStatus, handlePostback, secretMatches, startAdSession, type AdsConfig, type PostbackParams } from '../ads.js';
import { balanceOf } from '../economy.js';
import type { RouteDeps } from './ratings.js';

export function adRoutes(app: FastifyInstance, d: RouteDeps & { ads: AdsConfig }): void {
  const { db, ads } = d;

  /** Public client configuration. */
  app.get('/api/config', async () => ({
    ads: ads.monetag
      ? { enabled: true, network: 'monetag', zoneId: ads.monetag.zoneId, sdkSrc: ads.monetag.sdkSrc, reward: ads.rewardCoins, dailyLimit: ads.dailyLimit }
      : { enabled: false },
  }));

  app.post('/api/ads/session', async (req) => {
    const user = await d.requireUser(req);
    return db.tx((q) => startAdSession(q, ads, user.id));
  });

  app.get<{ Params: { ymid: string } }>('/api/ads/session/:ymid', async (req) => {
    const user = await d.requireUser(req);
    const s = await adSessionStatus(db, req.params.ymid, user.id);
    return { ...s, coins: await balanceOf(db, user.id) };
  });

  // Configure in Monetag as:
  // https://<host>/api/ads/monetag/postback?secret=<MONETAG_POSTBACK_SECRET>&ymid={ymid}&event_type={event_type}&reward_event_type={reward_event_type}&estimated_price={estimated_price}
  app.get<{ Querystring: PostbackParams & { secret?: string } }>('/api/ads/monetag/postback', async (req, reply) => {
    if (!ads.monetag || !secretMatches(req.query.secret, ads.monetag.postbackSecret)) return reply.status(403).send('forbidden');
    await db.tx((q) => handlePostback(q, req.query));
    // Always 200 for a valid secret, so Monetag does not retry events we ignore.
    return reply.type('text/plain').send('ok');
  });
}
