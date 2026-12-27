import { handle, HttpError, json, requireSession, type Env } from '../../server/core';

// GET /api/wx?ids=KBFL,KTSP → latest raw METAR and TAF text per station from aviationweather.gov (NOAA, free, no key).
// Cached at Cloudflare for 5 minutes so every phone shares one upstream request.
interface WxEnv extends Env { WX_API_BASE?: string /* tests only */ }
const UPSTREAM = 'https://aviationweather.gov/api/data';

export const onRequestGet = handle(async ({ request, env }) => {
  await requireSession(request, env);
  const ids = [...new Set((new URL(request.url).searchParams.get('ids') ?? '').toUpperCase().split(',').map((s) => s.trim()).filter(Boolean))];
  if (!ids.length || ids.length > 8 || ids.some((i) => !/^[A-Z0-9]{3,4}$/.test(i))) throw new HttpError(400, 'Give 1–8 airport codes.');
  const base = (env as WxEnv).WX_API_BASE || UPSTREAM;
  const q = encodeURIComponent(ids.join(','));
  const get = async (path: string) => {
    const url = `${base}/${path}`;
    const cache = (globalThis as unknown as { caches?: { default?: Cache } }).caches?.default;
    const key = new Request(url);
    const hit = cache ? await cache.match(key) : undefined;
    if (hit) return hit.text();
    const r = await fetch(url, { headers: { accept: 'text/plain', 'user-agent': '733XZ-kneeboard' } });
    if (r.status === 204) return '';
    if (!r.ok) throw new HttpError(502, `Weather service returned ${r.status}. Try again in a minute.`);
    const text = await r.text();
    if (cache) await cache.put(key, new Response(text, { headers: { 'cache-control': 'public, max-age=300' } }));
    return text;
  };
  const [metar, taf] = await Promise.all([get(`metar?ids=${q}&format=raw`), get(`taf?ids=${q}&format=raw`).catch(() => '')]);
  return json({ metar, taf, fetchedAt: new Date().toISOString(), source: 'aviationweather.gov' });
});
