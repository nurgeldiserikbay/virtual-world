import { handle, wake } from './edge';

export default {
  async fetch(req, env, ctx): Promise<Response> {
    try {
      return await handle(req, {
        origin: env.ORIGIN,
        fetch: (r) => fetch(r),
        cache: caches.default,
        later: (p) => ctx.waitUntil(p),
      });
    } catch (err) {
      console.error(JSON.stringify({ msg: 'edge error', path: new URL(req.url).pathname, error: String(err) }));
      return Response.json({ error: 'edge_unavailable' }, { status: 502 });
    }
  },

  /** Every 10 minutes: the free server sleeps after 15 without requests and takes a minute to wake. */
  async scheduled(_controller, env, ctx): Promise<void> {
    ctx.waitUntil(
      wake(env.ORIGIN, (r) => fetch(r)).then((r) => console.log(JSON.stringify({ msg: 'wake', ...r }))),
    );
  },
} satisfies ExportedHandler<Env>;
