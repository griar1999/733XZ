// The in-flight screen: one page that changes by itself between the ground, the air and the pattern,
// so nothing has to be set up mid-flight.
import { useMemo, useRef } from 'react';
import { Button } from './components';
import { canSpeak } from './kneeboardTools';
import type { WxEntry } from './wxUi';
import { bestRunway, windComponents } from '../domain/wx';
import type { KbAirport, KbFreq, KbRunway, LegCall } from '../domain/kneeboard';
import {
  alignedRunway, classifyLeg, flightMode, LEG_LABEL, NEXT_LEG, norm180, patternCtx, stableLeg,
  type Leg, type PatternCtx,
} from '../domain/flight';
import type { Fix } from './kneeboard';

// ---------- detection ----------
export interface Near { nm: number; fromBrg: number; toBrg: number }
export interface FlightState {
  mode: 'ground' | 'air' | null;
  agl: number | null;
  /** The airport whose pattern we're in (or that we're parked at). */
  atApt: KbAirport | null;
  pat: { ctx: PatternCtx; leg: Leg; x: number; y: number } | null;
  /** A runway end we're lined up on at speed (takeoff roll or short final). */
  aligned: { icao: string; id: string } | null;
}

export function useFlightState(fix: Fix | null, from: KbAirport, to: KbAirport, rFrom: KbRunway, rTo: KbRunway, nFrom: Near | null, nTo: Near | null): FlightState {
  const modeRef = useRef<'ground' | 'air' | null>(null);
  const legHist = useRef<{ key: string; legs: Leg[] }>({ key: '', legs: [] });
  return useMemo(() => {
    if (!fix) { modeRef.current = null; return { mode: null, agl: null, atApt: null, pat: null, aligned: null }; }
    const nearTo = nTo !== null && (nFrom === null || nTo.nm <= nFrom.nm);
    const ref = nearTo ? to : from;
    const agl = fix.altFt !== null ? Math.round(fix.altFt - ref.elev) : null;
    const mode = flightMode(modeRef.current, fix.gsKt, agl);
    modeRef.current = mode;
    const atApt = nTo && nTo.nm <= 3.5 ? to : nFrom && nFrom.nm <= 3.5 ? from : null;
    const lf = { lat: fix.lat, lon: fix.lon, trackTrue: fix.trackTrue, gsKt: fix.gsKt, agl };
    // pattern: the destination when close, or the departure field right after takeoff
    let ctx: PatternCtx | null = null;
    if (mode === 'air' && nTo && nTo.nm <= 3.5) ctx = patternCtx(to, rTo);
    else if (mode === 'air' && nFrom && nFrom.nm <= 2.5 && (!nTo || nTo.nm > 3.5)) ctx = patternCtx(from, rFrom);
    let pat: FlightState['pat'] = null;
    if (ctx) {
      const key = `${ctx.apt.icao}:${ctx.rwy.id}:${ctx.rwy.pattern}`;
      if (legHist.current.key !== key) legHist.current = { key, legs: [] };
      const r = classifyLeg(ctx.geo, ctx.rwy.pattern, lf);
      legHist.current.legs = [...legHist.current.legs.slice(-5), r.leg];
      pat = { ctx, leg: stableLeg(legHist.current.legs), x: r.x, y: r.y };
    } else legHist.current = { key: '', legs: [] };
    let aligned: FlightState['aligned'] = null;
    if ((fix.gsKt ?? 0) >= 40 && atApt && (agl === null || agl < 800)) {
      const id = alignedRunway(atApt, lf, atApt === to ? 2.5 : 0.5);
      if (id) aligned = { icao: atApt.icao, id };
    }
    return { mode, agl, atApt, pat, aligned };
  }, [fix?.t, from.icao, to.icao, rFrom.id, rFrom.pattern, rTo.id, rTo.pattern]); // eslint-disable-line react-hooks/exhaustive-deps
}

// ---------- shared bits ----------
/** ATIS | Ground | Clearance | Tower | Departure | Approach, then the rest (CTAF/UNICOM sit where the tower would). */
export function freqRank(label: string): number {
  const l = label.toLowerCase();
  if (/atis|awos|asos/.test(l)) return 0;
  if (/ground|gnd/.test(l)) return 1;
  if (/clearance|clnc|delivery/.test(l) && !/approach/.test(l)) return 2;
  if (/tower|twr|ctaf/.test(l)) return 3;
  if (/unicom/.test(l)) return 3.5;
  if (/departure|dep\b/.test(l)) return 4;
  if (/approach|app\b/.test(l)) return 5;
  return 6;
}
export function airportFreqs(apt: KbAirport): KbFreq[] {
  const f = [
    apt.wx.mhz ? apt.wx : null,
    apt.towered && apt.tower ? { label: 'Tower', mhz: apt.tower } : null,
    apt.towered && apt.ground ? { label: 'Ground', mhz: apt.ground } : null,
    !apt.towered && apt.ctaf ? { label: 'CTAF', mhz: apt.ctaf } : null,
    ...(apt.approach ?? []).filter((x) => x.mhz),
    ...(apt.freqs ?? []),
  ].filter(Boolean) as KbFreq[];
  return f.sort((a, b) => freqRank(a.label) - freqRank(b.label));
}

/** When each call pops up by itself. */
export const CALL_HINT: Record<string, string> = {
  dwx: 'before taxi', taxi: 'when parked', takeoff: 'at the hold line', handoff: 'end of upwind', leave: '2.5 NM out',
  dff1: '6 NM out', dff2: 'after "go ahead"', awx: '20 NM out', inbound: '10 NM out', pattern: '4 NM out',
  base: 'midfield downwind', final: 'on base', clear: 'after landing',
};

export function RunwayBanner({ apt, rwy, wx, label }: { apt: KbAirport; rwy: KbRunway; wx?: WxEntry; label?: string }) {
  const wind = wx?.metar?.wind ?? null;
  const c = windComponents(wind, rwy, apt.magVar);
  const best = bestRunway(apt, wind);
  const isBest = !best || best === rwy.id;
  return (
    <div className={`fly-rwy ${isBest ? '' : 'warn'}`} role="status">
      <div className="fly-rwy-main">
        <span className="fly-rwy-lbl">{label ?? apt.icao} · runway</span>
        <strong className="mono">{rwy.id}</strong>
        <span className="fly-rwy-side">{rwy.pattern === 'L' ? 'Left' : 'Right'} traffic</span>
      </div>
      <div className="fly-rwy-wind">
        {c ? (wind && wind.spd === 0 ? <span>Calm</span> : <span className="mono">{c.head < 0 ? `T${-c.head}` : `H${c.head}`} · X{Math.abs(c.cross)}{c.gustCross ? ` G${c.gustCross}` : ''}</span>) : <span>No wind report</span>}
        <span className="fly-rwy-best">{isBest ? (best ? '★ best for the wind' : wind?.spd === 0 ? 'calm-wind runway' : '') : `Wind favors ${best}`}</span>
      </div>
    </div>
  );
}

export function FreqGrid({ apt, active, onTune }: { apt: KbAirport; active: string; onTune: (mhz: string, label: string) => void }) {
  const list = airportFreqs(apt);
  return (
    <div className="fly-freqs" role="group" aria-label={`${apt.icao} frequencies`}>
      {list.map((f, i) => {
        const on = f.mhz === active;
        return (
          <button key={f.label + i} className={`fly-freq ${on ? 'on' : ''}`} aria-pressed={on} onClick={() => onTune(f.mhz, `${apt.icao} ${f.label}`)}>
            <span>{f.label}</span><strong className="mono">{f.mhz}</strong>{on && <em>on COM1</em>}
          </button>
        );
      })}
    </div>
  );
}

export function HeroCall({ call, live, ago, from, to, onTune, onHear, onCopy }: {
  call: LegCall; live: boolean; ago: number | null; from: string; to: string;
  onTune: () => void; onHear: () => void; onCopy: () => void;
}) {
  return (
    <section className={`kb-hero ${live ? 'live' : ''}`} aria-label="Next call">
      <div className="kb-hero-top">
        <span className="kb-hero-leg mono">{from} → {to}</span>
        <span className="kb-now">{live ? 'Call now' : 'Next'}</span>
        <span className="kb-hero-title">{call.title}</span>
      </div>
      <p className="fly-callstatus">{live ? `Popped up ${ago !== null && ago < 60 ? `${ago}s` : ago !== null ? `${Math.floor(ago / 60)} min` : ''} ago` : CALL_HINT[call.id] ? `Pops up ${CALL_HINT[call.id]}` : 'Tap to use'}</p>
      <div className="kb-prompt-freq">
        <span className="kb-prompt-to">{call.to}</span>
        {call.freq && <span className="kb-prompt-mhz mono">{call.freq}</span>}
      </div>
      <p className="kb-script kb-hero-script">{call.text}</p>
      <div className="btn-row">
        {call.freq && <Button variant="primary" onClick={onTune}>Tune COM1</Button>}
        {canSpeak() && <Button icon="speaker" onClick={onHear}>Hear it</Button>}
        <Button variant="ghost" onClick={onCopy}>Copy</Button>
      </div>
    </section>
  );
}

export function NowNext({ a, s, la, ls, onSwap }: { a: string; s: string; la?: string; ls?: string; onSwap: () => void }) {
  return (
    <div className="fly-nownext">
      <div className="fly-nn on"><span>Now · COM1</span><strong className="mono">{a || '—'}</strong><em>{la || ''}</em></div>
      <button className="fly-swap" onClick={onSwap} aria-label="Swap COM1 active and standby">⇄</button>
      <div className="fly-nn"><span>Next · standby</span><strong className="mono">{s || '—'}</strong><em>{ls || ''}</em></div>
    </div>
  );
}

// ---------- pattern map ----------
export function PatternMap({ ctx, leg, x, y, agl, trackTrue }: { ctx: PatternCtx; leg: Leg; x: number; y: number; agl: number | null; trackTrue: number | null }) {
  const { geo, rwy, apt } = ctx;
  const L = geo.lenNm, s = rwy.pattern === 'R' ? 1 : -1;
  const off = 0.75, ext = 0.55, bx = -0.75;
  // runway-up view: landing direction points up; right of centerline is right on screen
  const minX = bx - 0.55, maxX = L + ext + 0.45;
  const yLo = Math.min(0, off * s) - 0.55, yHi = Math.max(0, off * s) + 0.55, half = (yHi - yLo) / 2, yMid = (yHi + yLo) / 2;
  const W = 300, H = Math.min(W * 1.05, W * ((maxX - minX) / (yHi - yLo)));
  const sc = Math.min(W / (yHi - yLo), H / (maxX - minX));
  const P = (px: number, py: number) => [W / 2 + (py - yMid) * sc, H - (px - minX) * sc - (H - (maxX - minX) * sc) / 2] as const;
  const seg = (a: [number, number], b: [number, number]) => { const [x1, y1] = P(...a), [x2, y2] = P(...b); return `M${x1.toFixed(1)} ${y1.toFixed(1)} L${x2.toFixed(1)} ${y2.toFixed(1)}`; };
  const legs: Record<'upwind' | 'crosswind' | 'downwind' | 'base' | 'final', string> = {
    upwind: seg([L, 0], [L + ext, 0]),
    crosswind: seg([L + ext, 0], [L + ext, off * s]),
    downwind: seg([L + ext, off * s], [bx, off * s]),
    base: seg([bx, off * s], [bx, 0]),
    final: seg([bx, 0], [0, 0]),
  };
  const next = NEXT_LEG[leg];
  const [r0x, r0y] = P(0, -0.05), [r1x, r1y] = P(L, 0.05);
  const cx = Math.max(yMid - half + 0.05, Math.min(yMid + half - 0.05, y)), cxx = Math.max(minX + 0.05, Math.min(maxX - 0.05, x));
  const [px, py] = P(cxx, cx);
  const rel = trackTrue !== null ? norm180(trackTrue - geo.hdg) : 0;
  const tpaAgl = Math.round((apt.tpa - apt.elev) / 10) * 10;
  const lblPos = (l: keyof typeof legs): [number, number] => ({
    upwind: [L + ext + 0.2, -0.25 * s] as [number, number], crosswind: [L + ext + 0.2, off * s * 0.5] as [number, number],
    downwind: [L / 2, (off + 0.28) * s] as [number, number], base: [bx - 0.3, off * s * 0.5] as [number, number], final: [bx * 0.5, -0.3 * s] as [number, number],
  })[l];
  return (
    <section className="fly-pat" aria-label={`Pattern at ${apt.icao}`}>
      <div className="fly-pat-head">
        <strong>{apt.icao} · {rwy.pattern === 'L' ? 'left' : 'right'} traffic {rwy.id}</strong>
        <span className={`fly-leg ${leg === 'none' ? 'dim' : ''}`}>{leg === 'none' ? 'Joining' : LEG_LABEL[leg]}{next && next !== 'ground' && leg !== 'none' ? ` → ${LEG_LABEL[next].toLowerCase()}` : ''}</span>
      </div>
      <svg viewBox={`0 0 ${W} ${H.toFixed(0)}`} className="fly-pat-svg" role="img" aria-label={`You are ${leg === 'none' ? 'near the pattern' : `on ${LEG_LABEL[leg].toLowerCase()}`}${agl !== null ? `, ${agl} feet above the field` : ''}`}>
        <rect x={Math.min(r0x, r1x)} y={Math.min(r0y, r1y)} width={Math.abs(r1x - r0x)} height={Math.abs(r1y - r0y)} rx="2" className="fly-pat-rwy" />
        <text x={P(-0.12, 0)[0]} y={P(-0.12, 0)[1] + 4} textAnchor="middle" className="fly-pat-id">{rwy.id}</text>
        {(Object.keys(legs) as (keyof typeof legs)[]).map((k) => (
          <path key={k} d={legs[k]} className={`fly-pat-leg ${k === leg ? 'cur' : k === next ? 'next' : ''}`} />
        ))}
        {(Object.keys(legs) as (keyof typeof legs)[]).filter((k) => k !== 'upwind' && k !== 'final').map((k) => { const [lx, ly] = P(...lblPos(k)); return <text key={'t' + k} x={lx} y={ly} textAnchor="middle" className={`fly-pat-lbl ${k === leg ? 'cur' : k === next ? 'next' : ''}`}>{LEG_LABEL[k].toLowerCase()}</text>; })}
        <g transform={`translate(${px.toFixed(1)} ${py.toFixed(1)}) rotate(${rel.toFixed(0)})`}>
          <path d="M0 -11 L7 8 L0 4 L-7 8 Z" className="fly-pat-me" />
        </g>
      </svg>
      <div className="fly-pat-foot">
        <span>{agl !== null ? <><strong className="mono">{Math.max(0, Math.round(agl / 10) * 10).toLocaleString()}′</strong> above field (GPS)</> : 'No GPS altitude'}</span>
        <span>Pattern {tpaAgl.toLocaleString()}′ AGL · {apt.tpa.toLocaleString()}′ MSL</span>
        {geo.approx && <span className="fine">Runway position estimated</span>}
      </div>
    </section>
  );
}
