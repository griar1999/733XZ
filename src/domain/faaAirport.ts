import type { KbAirport, KbFreq, KbRunway } from './kneeboard';

/** Shape of one item from aviationweather.gov /api/data/airport?format=json (FAA NASR data). Fields vary, so everything is optional. */
export interface FaaAirportRaw {
  icaoId?: string; faaId?: string; name?: string; state?: string; lat?: number; lon?: number; elev?: number; // elev in meters
  magdec?: string; tower?: string | null; runways?: { id?: string; dimension?: string; surface?: string; alignment?: string }[];
  freqs?: { type?: string; freq?: number | string }[] | string | null;
}

const title = (s: string) => s.toLowerCase().replace(/\b([a-z])/g, (m) => m.toUpperCase()).replace(/\bMuni\b/, 'Municipal').replace(/\bIntl\b/, 'International');
const mhz = (f: number | string | undefined): string | null => {
  const n = typeof f === 'string' ? parseFloat(f) : f;
  return n && n >= 108 && n < 137 ? n.toFixed(3) : null;
};

/** "14E" → 14, "3W" → -3. */
export function magVarOf(s: string | undefined): number {
  const m = /^(\d+(?:\.\d+)?)\s*([EW])?/i.exec(s ?? ''); if (!m) return 13;
  return Math.round(Number(m[1]) * (m[2]?.toUpperCase() === 'W' ? -1 : 1));
}

function freqList(f: FaaAirportRaw['freqs']): { type: string; mhz: string }[] {
  if (!f) return [];
  if (Array.isArray(f)) return f.map((x) => ({ type: String(x.type ?? '').toUpperCase(), mhz: mhz(x.freq) ?? '' })).filter((x) => x.mhz);
  const out: { type: string; mhz: string }[] = [];
  for (const m of f.matchAll(/([A-Z][A-Z0-9/ -]*?)[,:= ]+(1[0-3]\d\.\d{1,3})/gi)) { const v = mhz(m[2]); if (v) out.push({ type: m[1].trim().toUpperCase(), mhz: v }); }
  return out;
}

/** Turn the FAA record into a kneeboard airport. Traffic sides are not in this data: every runway starts as LEFT and must be checked. */
export function faaToAirport(r: FaaAirportRaw): KbAirport | null {
  const icao = (r.icaoId || '').toUpperCase();
  if (!/^[A-Z0-9]{3,4}$/.test(icao)) return null;
  const elev = Math.round((r.elev ?? 0) * 3.28084);
  const name = title(r.name || icao);
  const spoken = name.split(/\s+/)[0] || icao;
  const runways: KbRunway[] = [];
  for (const rw of r.runways ?? []) {
    const id = rw.id ?? ''; if (!/^\d/.test(id)) continue; // skip helipads
    const len = /^(\d+)/.exec(rw.dimension ?? '')?.[1];
    for (const end of id.split('/')) if (/^\d{1,2}[LRC]?$/.test(end)) runways.push({ id: end.replace(/^(\d)([LRC]?)$/, '0$1$2'), pattern: 'L', note: len ? `${Number(len).toLocaleString()}′` : undefined });
  }
  const fr = freqList(r.freqs);
  const pick = (re: RegExp) => fr.find((x) => re.test(x.type))?.mhz;
  const used = new Set<string>();
  const take = (re: RegExp) => { const v = pick(re); if (v) used.add(v); return v; };
  const tower = take(/LCL|TWR|TOWER/);
  const ground = take(/GND|GROUND/);
  const wxF = take(/ATIS|AWOS|ASOS/);
  const ctaf = take(/CTAF/) ?? (tower ? undefined : take(/UNIC/));
  const appr = fr.filter((x) => /APCH|APP|A\/D|DEP/.test(x.type) && !used.has(x.mhz));
  appr.forEach((x) => used.add(x.mhz));
  const towered = r.tower === 'T' || !!tower;
  const extras: KbFreq[] = fr.filter((x) => !used.has(x.mhz)).map((x) => ({ label: x.type.replace(/\/P$/, ''), mhz: x.mhz }));
  return {
    icao, name, spoken, lat: r.lat ?? null, lon: r.lon ?? null, elev, tpa: elev + 1000, magVar: magVarOf(r.magdec), towered,
    runways: runways.length ? runways : [{ id: '', pattern: 'L' }],
    wx: { label: wxF ? (pick(/ATIS/) ? 'ATIS' : 'AWOS') : 'AWOS', mhz: wxF ?? '' },
    ctaf, tower, ground,
    approach: appr.length ? appr.map((x) => ({ label: 'Approach', mhz: x.mhz })) : undefined,
    freqs: extras.length ? extras : undefined,
    hazards: [{ text: 'Added from FAA data — traffic sides and pattern altitude assumed (left, 1,000′ AGL). Check the Chart Supplement.', level: 'caution' }],
    custom: true,
  };
}
