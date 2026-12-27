import { handle, HttpError, json, requireSession, type Env } from '../../server/core';

// GET /api/airport?id=KVIS → FAA airport record (runways, frequencies, elevation) from aviationweather.gov, which republishes FAA NASR data.
interface AptEnv extends Env { WX_API_BASE?: string /* tests only */ }
const UPSTREAM = 'https://aviationweather.gov/api/data';

export const onRequestGet = handle(async ({ request, env }) => {
  await requireSession(request, env);
  let id = (new URL(request.url).searchParams.get('id') ?? '').trim().toUpperCase();
  if (!/^[A-Z0-9]{3,4}$/.test(id)) throw new HttpError(400, 'Enter a 3- or 4-letter airport code.');
  if (id.length === 3 && /^[A-Z]{3}$/.test(id)) id = 'K' + id;
  const url = `${(env as AptEnv).WX_API_BASE || UPSTREAM}/airport?ids=${encodeURIComponent(id)}&format=json`;
  const cache = (globalThis as unknown as { caches?: { default?: Cache } }).caches?.default;
  const key = new Request(url);
  let text = cache ? await (await cache.match(key))?.text() : undefined;
  if (!text) {
    const r = await fetch(url, { headers: { accept: 'application/json', 'user-agent': '733XZ-kneeboard' } });
    if (r.status === 204 || r.status === 404) throw new HttpError(404, `No FAA record for ${id}.`);
    if (!r.ok) throw new HttpError(502, `FAA data service returned ${r.status}. Try again in a minute.`);
    text = await r.text();
    if (cache) await cache.put(key, new Response(text, { headers: { 'cache-control': 'public, max-age=86400' } }));
  }
  let list: unknown;
  try { list = JSON.parse(text); } catch { throw new HttpError(502, 'FAA data came back unreadable. Try again.'); }
  const rec = Array.isArray(list) ? list[0] : null;
  if (!rec) throw new HttpError(404, `No FAA record for ${id}.`);
  return json({ airport: rec, source: 'aviationweather.gov (FAA NASR)' });
});
