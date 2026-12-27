// METAR / TAF: decode the raw text reports (standard format) for the kneeboard.
import type { KbAirport, KbRunway } from './kneeboard';

export type FltCat = 'VFR' | 'MVFR' | 'IFR' | 'LIFR';
export interface Metar {
  station: string; raw: string; time: string | null; // ISO
  wind: { dir: number | null; spd: number; gust: number | null; vrb: boolean } | null;
  visSm: number | null; visText: string; ceiling: number | null; clouds: string;
  tempC: number | null; dewC: number | null; altim: number | null; // inHg
  wx: string; cat: FltCat | null; auto: boolean;
}

const frac = (s: string): number => { const [a, b] = s.split('/').map(Number); return b ? a / b : Number(s); };
const tmp = (s: string) => (s.startsWith('M') ? -Number(s.slice(1)) : Number(s));

/** Report time "270953Z" → ISO, using the month/year nearest to `now`. */
export function reportTime(ddhhmm: string, now = new Date()): string | null {
  const m = /^(\d{2})(\d{2})(\d{2})Z$/.exec(ddhhmm); if (!m) return null;
  const [d, h, mi] = [Number(m[1]), Number(m[2]), Number(m[3])];
  let t = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), d, h, mi);
  if (t - now.getTime() > 2 * 86400e3) t = Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, d, h, mi);
  return new Date(t).toISOString();
}

export function flightCategory(ceiling: number | null, visSm: number | null): FltCat | null {
  if (ceiling === null && visSm === null) return null;
  const c = ceiling ?? 99999, v = visSm ?? 99;
  if (c < 500 || v < 1) return 'LIFR';
  if (c < 1000 || v < 3) return 'IFR';
  if (c <= 3000 || v <= 5) return 'MVFR';
  return 'VFR';
}

export function parseMetar(raw: string, now = new Date()): Metar | null {
  const body = raw.replace(/\s+RMK\s.*$/, '').trim();
  const t = body.split(/\s+/);
  let i = 0;
  if (t[i] === 'METAR' || t[i] === 'SPECI') i++;
  const station = t[i++]; if (!station || !/^[A-Z0-9]{3,4}$/.test(station)) return null;
  const out: Metar = { station, raw: raw.trim(), time: null, wind: null, visSm: null, visText: '', ceiling: null, clouds: '', tempC: null, dewC: null, altim: null, wx: '', cat: null, auto: false };
  const clouds: string[] = [], wx: string[] = [];
  for (; i < t.length; i++) {
    const w = t[i];
    let m: RegExpExecArray | null;
    if (!out.time && /^\d{6}Z$/.test(w)) { out.time = reportTime(w, now); continue; }
    if (w === 'AUTO' || w === 'COR') { out.auto = out.auto || w === 'AUTO'; continue; }
    if ((m = /^(\d{3}|VRB)(\d{2,3})(?:G(\d{2,3}))?KT$/.exec(w))) { out.wind = { dir: m[1] === 'VRB' ? null : Number(m[1]), spd: Number(m[2]), gust: m[3] ? Number(m[3]) : null, vrb: m[1] === 'VRB' }; continue; }
    if (/^\d{3}V\d{3}$/.test(w)) continue;
    if (/^\d$/.test(w) && /^\d\/\dSM$/.test(t[i + 1] ?? '')) { out.visSm = Number(w) + frac(t[i + 1].replace('SM', '')); out.visText = `${w} ${t[i + 1].replace('SM', '')} SM`; i++; continue; }
    if ((m = /^([PM])?(\d+(?:\/\d+)?)SM$/.exec(w))) { out.visSm = frac(m[2]); out.visText = `${m[1] === 'P' ? '>' : m[1] === 'M' ? '<' : ''}${m[2]} SM`; continue; }
    if ((m = /^(FEW|SCT|BKN|OVC|VV)(\d{3})(CB|TCU)?$/.exec(w))) {
      const base = Number(m[2]) * 100; clouds.push(`${m[1]} ${base.toLocaleString('en-US')}${m[3] ?? ''}`);
      if ((m[1] === 'BKN' || m[1] === 'OVC' || m[1] === 'VV') && (out.ceiling === null || base < out.ceiling)) out.ceiling = base;
      continue;
    }
    if (w === 'CLR' || w === 'SKC' || w === 'NCD' || w === 'NSC') { clouds.push('Clear'); continue; }
    if ((m = /^(M?\d{2})\/(M?\d{2})?$/.exec(w))) { out.tempC = tmp(m[1]); out.dewC = m[2] ? tmp(m[2]) : null; continue; }
    if ((m = /^A(\d{4})$/.exec(w))) { out.altim = Number(m[1]) / 100; continue; }
    if ((m = /^Q(\d{4})$/.exec(w))) { out.altim = Math.round(Number(m[1]) * 0.02953 * 100) / 100; continue; }
    if (/^[-+]?(VC)?(MI|PR|BC|DR|BL|SH|TS|FZ)?(DZ|RA|SN|SG|IC|PL|GR|GS|UP|BR|FG|FU|VA|DU|SA|HZ|PY|PO|SQ|FC|SS|DS)+$/.test(w)) { wx.push(w); continue; }
  }
  out.clouds = clouds.join(', ');
  out.wx = wx.join(' ');
  out.cat = flightCategory(out.ceiling, out.visSm);
  return out;
}

/** Split raw METAR/TAF text (several stations) into one report per station. */
export function splitReports(text: string, kind: 'metar' | 'taf'): Record<string, string> {
  const out: Record<string, string> = {};
  const blocks = kind === 'metar'
    ? text.split(/\n+/)
    : text.replace(/\r/g, '').split(/\n(?=TAF\b|[A-Z]{4}\s\d{6}Z)/);
  for (const b0 of blocks) {
    const b = b0.replace(/\s+/g, ' ').trim(); if (!b) continue;
    const m = /^(?:METAR |SPECI |TAF (?:AMD |COR )?)?([A-Z0-9]{4})\s/.exec(b);
    if (m && !out[m[1]]) out[m[1]] = b;
  }
  return out;
}

/** TAF as readable lines: each FM/TEMPO/BECMG/PROB group on its own line. */
export function tafLines(raw: string): string[] {
  return raw.replace(/\s+(?=(FM\d{6}|TEMPO|BECMG|PROB\d{2}))/g, '\n').split('\n').map((l) => l.trim()).filter(Boolean);
}

export function ageMin(iso: string | null, now = Date.now()): number | null { return iso ? Math.max(0, Math.round((now - Date.parse(iso)) / 60000)) : null; }

/** Headwind (+) / tailwind (−) and crosswind (+ from the right) for a runway, using magnetic runway heading. */
export function windComponents(wind: Metar['wind'], rwy: KbRunway, magVar: number): { head: number; cross: number; gustCross: number | null } | null {
  if (!wind) return null;
  const n = parseInt(rwy.id, 10); if (!Number.isFinite(n)) return null;
  if (wind.spd === 0) return { head: 0, cross: 0, gustCross: null };
  if (wind.dir === null) return { head: 0, cross: wind.spd, gustCross: wind.gust }; // variable: assume all crosswind
  const rwyTrue = n * 10 + magVar;
  const a = ((wind.dir - rwyTrue) * Math.PI) / 180;
  const r = (x: number) => Math.round(x);
  return { head: r(wind.spd * Math.cos(a)), cross: r(wind.spd * Math.sin(a)), gustCross: wind.gust !== null ? r(Math.abs(wind.gust * Math.sin(a))) : null };
}

/** Runway with the most headwind (ties: the listed order, which puts the calm-wind runway first). */
export function bestRunway(apt: KbAirport, wind: Metar['wind']): string | null {
  if (!wind || wind.dir === null || wind.spd < 3) return null;
  let best: { id: string; head: number } | null = null;
  for (const r of apt.runways) { const c = windComponents(wind, r, apt.magVar); if (c && (!best || c.head > best.head)) best = { id: r.id, head: c.head }; }
  return best?.id ?? null;
}

export function windText(w: Metar['wind']): string {
  if (!w) return '—';
  if (w.spd === 0) return 'Calm';
  return `${w.vrb ? 'VRB' : String(w.dir).padStart(3, '0') + '°'} @ ${w.spd}${w.gust ? `G${w.gust}` : ''} kt`;
}
