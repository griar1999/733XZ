import { useState } from 'react';
import type { KbAirport, KbRunway } from '../domain/kneeboard';
import { densityAltitude } from '../domain/kneeboard';
import { ageMin, flightCategory, windComponents, bestRunway } from '../domain/wx';
import type { WxEntry } from './wxUi';

const norm = (d: number) => ((d % 360) + 360) % 360;

function Tile({ big, small, tone }: { big: React.ReactNode; small: React.ReactNode; tone?: string }) {
  return (
    <div className={`wx-tile ${tone ?? ''}`}>
      <div className="wx-tile-big">{big}</div>
      <div className="wx-tile-small">{small}</div>
    </div>
  );
}

function WindDial({ apt, rwy, dir, spd, gust }: { apt: KbAirport; rwy: KbRunway; dir: number | null; spd: number; gust: number | null }) {
  const n = parseInt(rwy.id, 10);
  const rot = norm(n * 10 + apt.magVar); // true heading of the selected runway
  const suf = rwy.id.replace(/^\d+/, ''); const opp = String(((n + 17) % 36) + 1).padStart(2, '0') + (suf === 'L' ? 'R' : suf === 'R' ? 'L' : suf);
  const max = 40, s = Math.min(spd, max), g = gust ? Math.min(gust, max) : null;
  const needle = (v: number) => -135 + (v / max) * 270;
  const ticks = Array.from({ length: 36 }, (_, i) => i * 10);
  return (
    <div className="wx-dials">
      <svg viewBox="0 0 220 220" className="wx-rose" role="img" aria-label={`Wind ${dir === null ? (spd === 0 ? 'calm' : 'variable') : `from ${dir}°`} ${spd} knots, runway ${rwy.id}`}>
        <circle cx="110" cy="110" r="104" className="wx-ring" />
        {ticks.map((t) => (
          <line key={t} x1="110" y1={t % 30 === 0 ? 10 : 14} x2="110" y2="20" transform={`rotate(${t} 110 110)`} className="wx-tick" />
        ))}
        {[['N', 0], ['3', 30], ['6', 60], ['E', 90], ['12', 120], ['15', 150], ['S', 180], ['21', 210], ['24', 240], ['W', 270], ['30', 300], ['33', 330]].map(([l, a]) => {
          const r = ((a as number) - 90) * Math.PI / 180;
          return <text key={l} x={110 + 80 * Math.cos(r)} y={110 + 80 * Math.sin(r) + 5} className={`wx-lbl ${typeof l === 'string' && /[NESW]/.test(l) ? 'card' : ''}`} textAnchor="middle">{l}</text>;
        })}
        <g transform={`rotate(${rot} 110 110)`}>
          <rect x="101" y="38" width="18" height="144" rx="2" className="wx-rwy" />
          <line x1="110" y1="56" x2="110" y2="164" className="wx-cl" />
          {[0, 1, 2, 3].map((i) => <rect key={i} x={103 + i * 4} y="170" width="2" height="9" className="wx-thr" />)}
          {[0, 1, 2, 3].map((i) => <rect key={'b' + i} x={103 + i * 4} y="41" width="2" height="9" className="wx-thr" />)}
        </g>
        {[[rwy.id, rot + 180], [opp, rot]].map(([id, deg]) => {
          const r = (((deg as number) - 90) * Math.PI) / 180, x = 110 + 52 * Math.cos(r), y = 110 + 52 * Math.sin(r);
          return <g key={id as string}><rect x={x - 17} y={y - 10} width="34" height="20" rx="5" className="wx-rwytag" /><text x={x} y={y + 4.5} textAnchor="middle" className="wx-rwyid">{id}</text></g>;
        })}
        {dir !== null && spd > 0 && (
          <g transform={`rotate(${norm(dir)} 110 110)`}>
            <line x1="110" y1="2" x2="110" y2="34" className="wx-arrow" />
            <polygon points="100,26 120,26 110,44" className="wx-arrow-head" />
          </g>
        )}
      </svg>
      <svg viewBox="0 0 140 140" className="wx-speed" role="img" aria-label={`Wind speed ${spd} knots${gust ? `, gusting ${gust}` : ''}`}>
        <path d="M 30.5 109.5 A 56 56 0 1 1 109.5 109.5" className="wx-arc" />
        {[0, 10, 20, 30, 40].map((v) => { const a = (needle(v) - 90) * Math.PI / 180; return <text key={v} x={70 + 42 * Math.cos(a)} y={70 + 42 * Math.sin(a) + 4} textAnchor="middle" className="wx-lbl small">{v}</text>; })}
        {g !== null && <line x1="70" y1="70" x2="70" y2="20" transform={`rotate(${needle(g)} 70 70)`} className="wx-needle gust" />}
        <line x1="70" y1="70" x2="70" y2="18" transform={`rotate(${needle(s)} 70 70)`} className="wx-needle" />
        <circle cx="70" cy="70" r="5" className="wx-hub" />
        <text x="70" y="104" textAnchor="middle" className="wx-spd">{spd}{gust ? `G${gust}` : ''}</text>
        <text x="70" y="122" textAnchor="middle" className="wx-lbl small">kt</text>
      </svg>
    </div>
  );
}

export function WeatherView({ from, to, data, loading, err, onRefresh, rwyId, onRwy }: {
  from: KbAirport; to: KbAirport; data: Record<string, WxEntry>; loading: boolean; err: string; onRefresh: () => void;
  rwyId: (icao: string) => string; onRwy: (icao: string, id: string) => void;
}) {
  const [tab, setTab] = useState<'dep' | 'arr'>('dep');
  const [raw, setRaw] = useState(false);
  const apt = tab === 'dep' ? from : to;
  const e = data[apt.icao];
  const m = e?.metar ?? null;
  const age = ageMin(m?.time ?? null);
  const rwy = apt.runways.find((r) => r.id === rwyId(apt.icao)) ?? apt.runways[0];
  const best = m ? bestRunway(apt, m.wind) : null;
  const w = m?.wind ?? null;
  const da = m && m.tempC !== null && m.altim !== null ? densityAltitude(apt.elev, m.tempC, m.altim).da : null;
  const local = m?.time ? new Date(m.time).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false }) : null;
  const visCat = m ? flightCategory(null, m.visSm) : null;
  const ceilCat = m ? flightCategory(m.ceiling, null) : null;
  const windTone = !w ? '' : (w.spd >= 15 || (w.gust ?? 0) >= 15) ? 'warn' : 'good';
  const toneOf = (c: string | null) => (c ? `cat-${c}` : '');
  return (
    <section className="wx-view">
      <div className="kb-apttabs" role="tablist" aria-label="Airport">
        <button role="tab" aria-selected={tab === 'dep'} className={tab === 'dep' ? 'on' : ''} onClick={() => setTab('dep')}><span>Departure</span><strong className="mono">{from.icao}</strong><em>{from.name}</em></button>
        <button role="tab" aria-selected={tab === 'arr'} className={tab === 'arr' ? 'on' : ''} onClick={() => setTab('arr')}><span>Arrival</span><strong className="mono">{to.icao}</strong><em>{to.name}</em></button>
      </div>

      <div className="wx-head">
        <span>{local ? `METAR ${local} local` : 'METAR'}</span>
        {age !== null && <span className={`wx-age ${age > 75 ? 'old' : ''}`}>{age < 60 ? `${age} min ago` : `${Math.floor(age / 60)} h ${age % 60} min ago`}</span>}
        <button className="link small" onClick={onRefresh} disabled={loading}>{loading ? 'Updating…' : 'Refresh'}</button>
      </div>

      {!m ? (
        <p className="fine">{loading ? 'Getting weather…' : err || 'No METAR from this field right now — listen to the AWOS/ATIS.'}</p>
      ) : (<>
        <div className="wx-tiles">
          <Tile tone={toneOf(m.cat)} big={m.cat ?? '—'} small={m.wx ? m.wx : (m.clouds || 'Clear')} />
          <Tile big={m.tempC !== null ? <>{m.tempC}°C <small>/ {m.dewC ?? '—'}°</small></> : '—'} small="Temp / dew" />
          <Tile tone={windTone} big={!w ? '—' : w.spd === 0 ? 'Calm' : <>{w.spd}{w.gust ? `G${w.gust}` : ''} <small>kt</small></>} small={!w || w.spd === 0 ? 'Wind' : w.vrb || w.dir === null ? 'Wind variable' : `Wind ${String(w.dir).padStart(3, '0')}°`} />
          <Tile tone={toneOf(visCat)} big={m.visText || '—'} small="Visibility" />
          <Tile tone={toneOf(ceilCat ?? 'VFR')} big={m.ceiling !== null ? <>{m.ceiling.toLocaleString()}<small>′</small></> : 'None'} small="Ceiling" />
          <Tile big={<span className="mono">{m.altim?.toFixed(2) ?? '—'}</span>} small={da !== null ? <>Altimeter<br />DA {da.toLocaleString()}′</> : 'Altimeter'} />
        </div>

        <WindDial apt={apt} rwy={rwy} dir={w?.dir ?? null} spd={w?.spd ?? 0} gust={w?.gust ?? null} />

        <div className="wx-rwys" role="radiogroup" aria-label="Runway">
          {apt.runways.map((r) => {
            const c = windComponents(m.wind, r, apt.magVar);
            const on = r.id === rwy.id;
            return (
              <button key={r.id} role="radio" aria-checked={on} className={`wx-rwybtn ${on ? 'on' : ''}`} onClick={() => onRwy(apt.icao, r.id)}>
                <strong>{r.id}{best === r.id && <span className="wx-star" aria-label="best for wind"> ★</span>}</strong>
                {c && <span className="mono">{c.head < 0 ? <b className="wx-t">T{-c.head}</b> : <b className="wx-h">H{c.head}</b>} · X{Math.abs(c.cross)}{c.gustCross ? ` (G X${c.gustCross})` : ''}</span>}
              </button>
            );
          })}
        </div>

        <div className="wx-taf">
          <h4>TAF</h4>
          {e.taf.length > 0 ? e.taf.map((l, i) => <p key={i} className="mono">{l}</p>) : <p className="fine">No TAF for this field — check the nearest one (KBFL covers the area).</p>}
        </div>

        <button className="link small" onClick={() => setRaw(!raw)}>{raw ? 'Hide raw METAR' : 'Show raw METAR'}</button>
        {raw && <p className="kb-wx-raw mono">{m.raw}</p>}
      </>)}
      {m && err && <p className="fine">{err}</p>}
    </section>
  );
}
