// Where the airplane is relative to a runway, and what that means for the next radio call.
// Runway ends come from FAA data (NASR via AirNav/FlightAware). Where only one end or none is on file,
// the geometry is worked out from the other end, a parallel runway, or the airport reference point.
import { destination, type KbAirport, type KbRunway, type Side } from './kneeboard';

/** Physical runway ends: [lat, lon, true heading of a landing on this end]. */
const ENDS: Record<string, Record<string, [number, number, number]>> = {
  KBFL: { '12L': [35.446341, -119.071273, 135], '30R': [35.425152, -119.045666, 315], '12R': [35.438744, -119.065628, 135], '30L': [35.423703, -119.047456, 315] },
  KTSP: { '11': [35.1381306, -118.444875, 124] },
  KHND: { '17L': [35.9808749, -115.1329482, 181] },
  KNYL: { '03L': [32.6367825, -114.629395, 44], '08': [32.6659006, -114.6056561, 89] },
  KMIT: { '12': [35.510678, -119.201025, 133] },
  KFAT: { '11L': [36.7840017, -119.7300856, 125] },
  KCMA: { '08': [34.2138388, -119.1042972, 90] },
  KVIS: { '12': [36.324988, -119.400762, 135], '30': [36.312287, -119.384961, 315] },
};
/** Distance between parallel runway centerlines where only one of the pair is on file (NM, estimated). */
const PAR_SEP: Record<string, number> = { KHND: 0.12, KFAT: 0.17, KNYL: 0.12 };

export interface RwyGeo { id: string; lat: number; lon: number; hdg: number; lenNm: number; approx: boolean }

const norm360 = (d: number) => ((d % 360) + 360) % 360;
export const norm180 = (d: number) => { const x = norm360(d); return x > 180 ? x - 360 : x; };
const numOf = (id: string) => parseInt(id, 10);
const sufOf = (id: string) => id.replace(/^\d+/, '');
export function reciprocal(id: string): string {
  const n = ((numOf(id) + 17) % 36) + 1, s = sufOf(id);
  return String(n).padStart(2, '0') + (s === 'L' ? 'R' : s === 'R' ? 'L' : s);
}
function lengthFt(apt: KbAirport, id: string): number {
  for (const r of [apt.runways.find((x) => x.id === id), apt.runways.find((x) => x.id === reciprocal(id))]) {
    const m = r?.note && /([\d,]{4,6})′/.exec(r.note);
    if (m) return Number(m[1].replace(/,/g, ''));
  }
  return 5000;
}

/** Threshold position, landing heading (true) and length for one runway end. */
export function runwayGeo(apt: KbAirport, id: string): RwyGeo | null {
  if (!/^\d/.test(id)) return null;
  const ends = ENDS[apt.icao] ?? {};
  const lenNm = lengthFt(apt, id) / 6076.1;
  const e = ends[id];
  if (e) return { id, lat: e[0], lon: e[1], hdg: e[2], lenNm, approx: false };
  const r = ends[reciprocal(id)];
  if (r) { const p = destination(r[0], r[1], r[2], lenNm); return { id, lat: p.lat, lon: p.lon, hdg: norm360(r[2] + 180), lenNm, approx: false }; }
  const suf = sufOf(id);
  const sep = PAR_SEP[apt.icao] ?? 0.12;
  if (suf === 'L' || suf === 'R') {
    const sib = String(numOf(id)).padStart(2, '0') + (suf === 'L' ? 'R' : 'L');
    if (ends[sib] || ends[reciprocal(sib)]) {
      const g = runwayGeo(apt, sib)!;
      // keep the sibling's threshold line, shift sideways: R is right of L for the same landing direction
      const p = destination(g.lat, g.lon, norm360(g.hdg + (suf === 'R' ? 90 : -90)), sep);
      return { id, lat: p.lat, lon: p.lon, hdg: g.hdg, lenNm, approx: true };
    }
  }
  if (apt.lat === null || apt.lon === null) return null;
  const hdg = norm360(numOf(id) * 10 + apt.magVar);
  const side = suf === 'R' ? sep / 2 : suf === 'L' ? -sep / 2 : 0;
  const c = side ? destination(apt.lat, apt.lon, norm360(hdg + 90), side) : { lat: apt.lat, lon: apt.lon };
  const p = destination(c.lat, c.lon, norm360(hdg + 180), lenNm / 2);
  return { id, lat: p.lat, lon: p.lon, hdg, lenNm, approx: true };
}

/** Position in the runway's frame, NM: x along the landing direction from the threshold, y to the right of the centerline. */
export function toRunway(g: RwyGeo, lat: number, lon: number): { x: number; y: number } {
  const dn = (lat - g.lat) * 60, de = (lon - g.lon) * 60 * Math.cos((g.lat * Math.PI) / 180);
  const h = (g.hdg * Math.PI) / 180;
  return { x: de * Math.sin(h) + dn * Math.cos(h), y: de * Math.cos(h) - dn * Math.sin(h) };
}
/** Back from the runway frame to lat/lon (for drawing). */
export function fromRunway(g: RwyGeo, x: number, y: number): { lat: number; lon: number } {
  const h = (g.hdg * Math.PI) / 180;
  const de = x * Math.sin(h) + y * Math.cos(h), dn = x * Math.cos(h) - y * Math.sin(h);
  return { lat: g.lat + dn / 60, lon: g.lon + de / 60 / Math.cos((g.lat * Math.PI) / 180) };
}

export type Leg = 'ground' | 'upwind' | 'crosswind' | 'downwind' | 'base' | 'final' | 'none';
export const LEG_LABEL: Record<Leg, string> = { ground: 'On the ground', upwind: 'Upwind', crosswind: 'Crosswind', downwind: 'Downwind', base: 'Base', final: 'Final', none: '' };
export const NEXT_LEG: Partial<Record<Leg, Leg>> = { upwind: 'crosswind', crosswind: 'downwind', downwind: 'base', base: 'final', final: 'ground' };

export interface LegFix { lat: number; lon: number; trackTrue: number | null; gsKt: number | null; agl: number | null }
export interface LegResult { leg: Leg; x: number; y: number; side: number }

/**
 * Which leg of the traffic pattern the airplane is on for this runway end and pattern side.
 * side: +1 means the pattern is on the right of the landing direction.
 */
export function classifyLeg(g: RwyGeo, pattern: Side, f: LegFix): LegResult {
  const { x, y } = toRunway(g, f.lat, f.lon);
  const side = pattern === 'R' ? 1 : -1;
  const ys = y * side; // distance out toward the pattern side
  const L = g.lenNm;
  const base = { x, y, side };
  if (f.gsKt !== null && f.gsKt < 35 && (f.agl === null || f.agl < 300)) return { ...base, leg: 'ground' };
  if (f.agl !== null && f.agl > 3000) return { ...base, leg: 'none' };
  if (f.trackTrue === null) return { ...base, leg: 'none' };
  const d = norm180(f.trackTrue - g.hdg);
  const vys = Math.sin((d * Math.PI) / 180) * side; // >0 moving away from the runway toward the pattern side
  const ad = Math.abs(d);
  if (ad <= 35 && Math.abs(y) < 0.5 && x < 0.3 && x > -4) return { ...base, leg: 'final' };
  if (ad <= 35 && Math.abs(y) < 0.6 && x >= 0.3 && x < L + 3) return { ...base, leg: 'upwind' };
  if (ad >= 140 && ys > 0.25 && ys < 2.5 && x > -2.5 && x < L + 2) return { ...base, leg: 'downwind' };
  if (vys < -0.55 && ys > 0.05 && ys < 2.5 && x < 0.6 && x > -3) return { ...base, leg: 'base' };
  if (vys > 0.55 && ys > -0.3 && ys < 2 && x > L - 0.4 && x < L + 3) return { ...base, leg: 'crosswind' };
  return { ...base, leg: 'none' };
}

/** The runway end a fast-moving airplane is lined up on (takeoff roll or final), if any. */
export function alignedRunway(apt: KbAirport, f: LegFix, maxNm = 3): string | null {
  if (f.trackTrue === null) return null;
  let best: { id: string; score: number } | null = null;
  for (const r of apt.runways) {
    const g = runwayGeo(apt, r.id); if (!g) continue;
    const { x, y } = toRunway(g, f.lat, f.lon);
    const d = Math.abs(norm180(f.trackTrue - g.hdg));
    if (d > 25 || Math.abs(y) > 0.25 || x < -maxNm || x > g.lenNm + 0.2) continue;
    const score = Math.abs(y) * 4 + d / 25;
    if (!best || score < best.score) best = { id: r.id, score };
  }
  return best?.id ?? null;
}

/** Ground vs air with hysteresis so a gust or a slow taxi doesn't flip the screen. */
export function flightMode(prev: 'ground' | 'air' | null, gsKt: number | null, agl: number | null): 'ground' | 'air' {
  const gs = gsKt ?? 0;
  if (prev === 'air') return gs < 30 && (agl === null || agl < 300) ? 'ground' : 'air';
  return gs >= 45 || (agl !== null && agl > 500 && gs >= 25) ? 'air' : 'ground';
}

/** Where to draw/know about: the runway in use for an airport, with its pattern side. */
export interface PatternCtx { apt: KbAirport; rwy: KbRunway; geo: RwyGeo }
export function patternCtx(apt: KbAirport, rwy: KbRunway): PatternCtx | null {
  const geo = runwayGeo(apt, rwy.id);
  return geo ? { apt, rwy, geo } : null;
}

/** Smooths leg changes: a new leg counts once seen on `need` fixes in a row. */
export function stableLeg(history: Leg[], need = 2): Leg {
  const last = history[history.length - 1] ?? 'none';
  if (history.length < need) return last;
  const tail = history.slice(-need);
  if (tail.every((l) => l === last)) return last;
  // otherwise keep the most recent leg that did hold for `need` fixes
  for (let i = history.length - need; i >= 0; i--) {
    const w = history.slice(i, i + need);
    if (w.every((l) => l === w[0])) return w[0];
  }
  return last;
}
