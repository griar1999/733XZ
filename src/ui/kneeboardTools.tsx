// Kneeboard cockpit tools: engine flow notes + descent timer, top of descent, density altitude,
// squawk pad, nearest-airport / Mayday strip, data-age banner, read-aloud, and backup.
import React, { useEffect, useRef, useState } from 'react';
import { useApp } from './context';
import { Button, Icon } from './components';
import { kbExport, kbImport, useStored } from './kbStore';
import type { Fix } from './kneeboard';
import {
  AIRPORTS, N733XZ, glideNm, DATA_EFFECTIVE, dataAgeDays, densityAltitude, fToC, maydayText, nearestAirport, spokenPosition, topOfDescent, validSquawk, type KbAirport,
} from '../domain/kneeboard';

const pad3 = (n: number) => Math.round((n + 360) % 360).toString().padStart(3, '0');
const num = (s: string) => (s.trim() === '' || !Number.isFinite(Number(s)) ? null : Number(s));

// ---------- read aloud ----------
export const canSpeak = () => typeof window !== 'undefined' && 'speechSynthesis' in window;
const DIGITS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'];
const LETTER: Record<string, string> = { A: 'Alpha', B: 'Bravo', C: 'Charlie', D: 'Delta', E: 'Echo', F: 'Foxtrot', G: 'Golf', H: 'Hotel', I: 'India', J: 'Juliett', K: 'Kilo', L: 'Lima', M: 'Mike', N: 'November', O: 'Oscar', P: 'Papa', Q: 'Quebec', R: 'Romeo', S: 'Sierra', T: 'Tango', U: 'Uniform', V: 'Victor', W: 'Whiskey', X: 'X-ray', Y: 'Yankee', Z: 'Zulu' };
/** Make a call sound like it would on the radio: tail and runways digit by digit, frequencies with "point". */
export function radioSpeech(text: string): string {
  return text
    .replace(/\[[^\]]*\]/g, 'blank')
    .replace(/\b(\d{3})\.(\d{1,3})\b/g, (_, a: string, b: string) => `${[...a].map((d) => DIGITS[+d]).join(' ')} point ${[...b.replace(/0+$/, '') || '0'].map((d) => DIGITS[+d]).join(' ')}`)
    .replace(/runway (\d{1,2})([LRC]?)\b/gi, (_, d: string, s: string) => `runway ${[...d].map((x) => DIGITS[+x]).join(' ')}${s ? ' ' + ({ L: 'left', R: 'right', C: 'center' } as Record<string, string>)[s.toUpperCase()] : ''}`)
    .replace(/\b(\d{2,4})([A-Z]{1,2})\b/g, (_, d: string, l: string) => `${[...d].map((x) => DIGITS[+x]).join(' ')} ${[...l].map((x) => LETTER[x] ?? x).join(' ')}`);
}
export function speak(text: string) {
  if (!canSpeak()) return;
  window.speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(radioSpeech(text));
  u.rate = 1; u.lang = 'en-US';
  window.speechSynthesis.speak(u);
}

// ---------- data age ----------
export function DataAgeBanner() {
  const age = dataAgeDays(new Date());
  if (age <= 56) return null;
  return (
    <div className="banner banner-warn" role="status"><Icon name="alert" size={20} />
      <div><p><strong>Airport data is {age} days old</strong> (effective {DATA_EFFECTIVE}, past the 56-day chart cycle).</p>
        <p className="fine">Reference only — verify against the current Chart Supplement in ForeFlight and live AWOS/ATIS.</p></div>
    </div>
  );
}

// ---------- squawk pad ----------
export function Squawk() {
  const [code, setCode] = useStored<string>('squawk', '');
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState('');
  const press = (d: string) => setDraft((x) => (x.length >= 4 ? d : x + d));
  return (
    <>
      <button className="kb-sq" onClick={() => { setDraft(''); setOpen(true); }} aria-label={`Squawk ${code || 'not set'}. Tap to change.`}>
        <span className="kb-com-n">SQWK</span>
        <span className="kb-sq-code mono">{code || '----'}</span>
      </button>
      {open && (
        <div className="kb-pad-back" onClick={() => setOpen(false)}>
          <div className="kb-pad" role="dialog" aria-label="Squawk code" onClick={(e) => e.stopPropagation()}>
            <p className="kb-pad-show mono" aria-live="polite">{(draft + '____').slice(0, 4)}</p>
            <div className="kb-pad-keys">
              {['1', '2', '3', '4', '5', '6', '7', '0'].map((d) => <button key={d} onClick={() => press(d)}>{d}</button>)}
              <button onClick={() => setDraft((x) => x.slice(0, -1))} aria-label="Delete">⌫</button>
              <button onClick={() => setDraft('1200')}>1200</button>
            </div>
            <div className="btn-row">
              <Button variant="ghost" onClick={() => { setCode(''); setOpen(false); }}>Clear</Button>
              <Button variant="primary" disabled={!validSquawk(draft)} onClick={() => { setCode(draft); setOpen(false); }}>Set {validSquawk(draft) ? draft : ''}</Button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

// ---------- nearest + Mayday ----------
export function DivertBar({ fix, custom, callsign, onSelect }: { fix: Fix | null; custom: KbAirport | null; callsign: string; onSelect: (icao: string) => void }) {
  const [open, setOpen] = useState(false);
  const [souls, setSouls] = useStored<string>('souls', '');
  const [fuel, setFuel] = useStored<string>('fuelHrs', '');
  const { toast } = useApp();
  const list = custom && custom.lat !== null ? [...AIRPORTS, custom] : AIRPORTS;
  const near = fix ? nearestAirport(list, fix.lat, fix.lon) : null;
  const mv = near?.apt.magVar ?? 13;
  const facility = near?.apt.approachName || (near?.apt.towered ? `${near.apt.spoken} Tower` : '');
  const text = maydayText({ facility, callsign, position: near ? `${spokenPosition(near.nm, near.fromBrg)} of ${near.apt.spoken}` : '[position]', altFt: fix?.altFt ?? null, souls, fuel });
  return (
    <section className="kb-divert">
      <div className="kb-divert-row">
        {near
          ? <button className="kb-near" onClick={() => onSelect(near.apt.custom ? 'CUSTOM' : near.apt.icao)}>
              <span className="kb-lbl">Nearest saved</span>
              <strong className="mono">{near.apt.icao || 'Custom'}</strong>
              <span><strong className="mono">{near.nm.toFixed(1)}</strong> NM · <strong className="mono">{pad3(near.toBrg - mv)}°M</strong></span>
            </button>
          : <span className="fine">Start GPS to see the nearest saved airport.</span>}
        <button className={`kb-mayday ${open ? 'on' : ''}`} onClick={() => setOpen(!open)} aria-expanded={open}>MAYDAY · 121.5</button>
      </div>
      {near && fix?.altFt != null && fix.altFt - near.apt.elev > 300 && (() => {
        const g = glideNm(fix.altFt - near.apt.elev);
        return <p className={`kb-glide ${g >= near.nm ? 'ok' : 'no'}`}>Glide about <strong className="mono">{g.toFixed(1)}</strong> NM at {N733XZ.bestGlideKias} KIAS ({N733XZ.glideRatio}:1, no wind) — {g >= near.nm ? `${near.apt.icao} is within reach` : `${near.apt.icao} is beyond glide`}</p>;
      })()}
      {near && <p className="fine">Only the airports loaded here — use the GNS 530W NRST page for the true nearest airport.</p>}
      {open && (
        <div className="kb-mayday-card">
          <div className="kb-row">
            <label className="kb-mini">Souls<input inputMode="numeric" value={souls} onChange={(e) => setSouls(e.target.value.replace(/\D/g, '').slice(0, 2))} /></label>
            <label className="kb-mini">Fuel (hrs)<input inputMode="decimal" value={fuel} onChange={(e) => setFuel(e.target.value.slice(0, 4))} /></label>
            <span className="fine">Squawk 7700. Best glide {N733XZ.bestGlideKias} KIAS. Guard 121.5 or the frequency you're on.</span>
          </div>
          <p className="kb-script">{text}</p>
          <div className="kb-call-btns">
            <button className="link small" onClick={async () => { try { await navigator.clipboard.writeText(text); toast('Copied'); } catch { /* ignore */ } }}>Copy</button>
            {canSpeak() && <button className="kb-speak" onClick={() => speak(text)}><Icon name="speaker" size={18} /> Hear it</button>}
          </div>
        </div>
      )}
    </section>
  );
}

// ---------- engine flow (EDM-900, GFC 500) ----------
interface EngineNotes { climb: string; cruise: string; descent: string; usable: string; burn: string }
const ENGINE_DEFAULTS: EngineNotes = {
  climb: 'Max rate 73 KIAS; cruise climb 85–90 KIAS (GFC 500 IAS mode). About 600 fpm at 13 gph (83 KTAS). Keep CHTs below 380°F.',
  cruise: '120 KTAS at 10 gph, planned at 6,500′. Cross-check the EDM-900 fuel totalizer against the gauges.',
  descent: '112 KIAS at −500 FPM (GFC 500 VS mode), about 7.5 gph. CARB HEAT ON below 2,500′ AGL and before reducing power. Keep power up — about 18–20" MP, or the matching RPM with a fixed-pitch prop — to stay clear of the EDM-900 CLD shock-cooling alarm (−40°F/min).',
  usable: String(N733XZ.fuel.usable), burn: String(N733XZ.cruise.gph),
};
export function EngineFlow() {
  const [notes, setNotes] = useStored<EngineNotes>('engine', ENGINE_DEFAULTS);
  const [todStart, setTodStart] = useStored<number | null>('todStart', null);
  const [used, setUsed] = useStored<string>('fuelUsed', '');
  const [editing, setEditing] = useState(false);
  const [, tick] = useState(0);
  useEffect(() => { if (!todStart) return; const id = setInterval(() => tick((x) => x + 1), 1000); return () => clearInterval(id); }, [todStart]);
  const n = { ...ENGINE_DEFAULTS, ...notes };
  const set = (k: keyof EngineNotes, v: string) => setNotes({ ...n, [k]: v });
  const el = todStart ? Math.max(0, Math.floor((Date.now() - todStart) / 1000)) : 0;
  const usable = num(n.usable), burn = num(n.burn), u = num(used);
  const left = usable !== null && u !== null ? usable - u : null;
  const aboveRes = left !== null ? left - N733XZ.fuel.reserve : null;
  const endur = aboveRes !== null && burn ? Math.max(0, aboveRes) / burn : null;
  return (
    <details className="kb-card kb-drawer">
      <summary><Icon name="fuel" size={20} /> Engine flow <span className="fine">EDM-900 · GFC 500</span></summary>
      <div className="kb-flow">
        {(['climb', 'cruise', 'descent'] as const).map((k) => (
          <div key={k} className="kb-flow-step">
            <h4>{k === 'climb' ? 'Climb' : k === 'cruise' ? 'Cruise' : 'Descent'}</h4>
            {editing ? <textarea rows={3} value={n[k]} onChange={(e) => set(k, e.target.value)} /> : <p>{n[k]}</p>}
            {k === 'cruise' && (
              <div className="kb-row">
                <label className="kb-mini">Usable gal{editing ? <input inputMode="decimal" value={n.usable} onChange={(e) => set('usable', e.target.value)} /> : <span className="mono">{n.usable}</span>}</label>
                <label className="kb-mini">Burn gph{editing ? <input inputMode="decimal" value={n.burn} onChange={(e) => set('burn', e.target.value)} /> : <span className="mono">{n.burn}</span>}</label>
                <label className="kb-mini">Totalizer used<input inputMode="decimal" placeholder="gal" value={used} onChange={(e) => setUsed(e.target.value)} /></label>
                {left !== null && <span className={`kb-fuel-left ${endur !== null && endur < 1 ? 'low' : ''}`}><strong className="mono">{left.toFixed(1)}</strong> gal left{endur !== null ? <> · <strong className="mono">{Math.floor(endur)}:{String(Math.round((endur % 1) * 60)).padStart(2, '0')}</strong> to the {N733XZ.fuel.reserve} gal reserve at {n.burn} gph</> : null}</span>}
              </div>
            )}
            {k === 'descent' && (
              <div className="kb-row">
                {todStart
                  ? <><span className="kb-timer mono" aria-live="off">{Math.floor(el / 60)}:{String(el % 60).padStart(2, '0')}</span><span className="fine">since top of descent</span><Button onClick={() => setTodStart(null)}>Stop</Button></>
                  : <Button variant="primary" icon="timer" onClick={() => setTodStart(Date.now())}>Start TOD</Button>}
              </div>
            )}
          </div>
        ))}
        <button className="link small" onClick={() => setEditing(!editing)}>{editing ? 'Done' : 'Edit my numbers'}</button>
        <p className="fine">Your own reminders. Use the POH/STC and your JPI alarm settings as the limits.</p>
      </div>
    </details>
  );
}

// ---------- top of descent ----------
export function TodTool({ apt, fix, nm }: { apt: KbAirport; fix: Fix | null; nm: number | null }) {
  const [altIn, setAltIn] = useStored<string>('todAlt', '');
  const [gsIn, setGsIn] = useStored<string>('todGs', '');
  const [rateIn, setRateIn] = useStored<string>('todRate', String(N733XZ.descent.fpm));
  const alt = num(altIn) ?? (fix?.altFt != null ? Math.round(fix.altFt / 100) * 100 : N733XZ.cruise.defaultAlt);
  const gs = num(gsIn) ?? (fix?.gsKt != null && fix.gsKt > 30 ? Math.round(fix.gsKt) : N733XZ.descent.tas);
  const rate = num(rateIn) || 500;
  const t = alt !== null ? topOfDescent(alt, apt.tpa, gs, rate) : null;
  const todNm = t ? (t.nmAtRate ?? t.nm3to1) : null;
  const startIn = nm !== null && todNm !== null ? nm - todNm : null;
  return (
    <details className="kb-card kb-drawer">
      <summary><Icon name="timer" size={20} /> Top of descent <span className="fine">to {apt.icao || 'field'} pattern {apt.tpa.toLocaleString()}′</span></summary>
      <div className="kb-row">
        <label className="kb-mini">Cruise alt<input inputMode="numeric" placeholder={fix?.altFt != null ? `GPS ${Math.round(fix.altFt / 100) * 100}` : String(N733XZ.cruise.defaultAlt)} value={altIn} onChange={(e) => setAltIn(e.target.value)} /></label>
        <label className="kb-mini">GS kt<input inputMode="numeric" placeholder={fix?.gsKt != null ? `GPS ${Math.round(fix.gsKt)}` : String(N733XZ.descent.tas)} value={gsIn} onChange={(e) => setGsIn(e.target.value)} /></label>
        <label className="kb-mini">FPM<input inputMode="numeric" value={rateIn} onChange={(e) => setRateIn(e.target.value)} /></label>
      </div>
      {t ? (
        <div className="kb-out">
          <span>Lose <strong className="mono">{t.lose.toLocaleString()}</strong> ft</span>
          <span>3:1 rule <strong className="mono">{t.nm3to1}</strong> NM</span>
          <span>At {rate} fpm <strong className="mono">{t.minutes}</strong> min{t.nmAtRate !== null ? <> · <strong className="mono">{t.nmAtRate}</strong> NM</> : null}</span>
          {startIn !== null && t.lose > 0 && <span className={`kb-todnow ${startIn < 0.1 ? 'now' : ''}`}>{startIn < 0.1 ? 'Start down now' : <>Start down in <strong className="mono">{startIn.toFixed(1)}</strong> NM{gs ? <> (<strong className="mono">{Math.round((startIn / gs) * 60)}</strong> min)</> : null}</>}</span>}
        </div>
      ) : <p className="fine">Enter a cruise altitude or start GPS.</p>}
      <p className="fine">Blank boxes use GPS, or your planned {N733XZ.cruise.defaultAlt.toLocaleString()}′ and {N733XZ.descent.tas} KTAS descent. GPS altitude is geometric, not indicated.</p>
    </details>
  );
}

// ---------- density altitude ----------
export function DensityAltitudeTool({ apt, metar }: { apt: KbAirport; metar?: import('../domain/wx').Metar | null }) {
  const [elevIn, setElevIn] = useState('');
  const [oat, setOat] = useStored<string>('daOat', '');
  const [unit, setUnit] = useStored<'C' | 'F'>('daUnit', 'C');
  const [altim, setAltim] = useStored<string>('daAltimIn', '');
  useEffect(() => { setElevIn(''); }, [apt.icao]);
  const elev = num(elevIn) ?? apt.elev;
  // blank boxes use the departure METAR (temperature °C, altimeter)
  const fromMetar = metar && metar.station === apt.icao;
  const o = num(oat) ?? (fromMetar && metar!.tempC !== null ? (unit === 'F' ? metar!.tempC * 9 / 5 + 32 : metar!.tempC) : null);
  const a = num(altim) ?? (fromMetar && metar!.altim !== null ? metar!.altim : 29.92);
  const r = o !== null && a !== null && a > 27 && a < 32 ? densityAltitude(elev, unit === 'F' ? fToC(o) : o, a) : null;
  const high = r && r.da - elev > 2000;
  return (
    <details className="kb-card kb-drawer">
      <summary><Icon name="alert" size={20} /> Density altitude <span className="fine">{apt.icao || 'field'} elev {apt.elev.toLocaleString()}′</span></summary>
      <div className="kb-row">
        <label className="kb-mini">Field elev<input inputMode="numeric" placeholder={String(apt.elev)} value={elevIn} onChange={(e) => setElevIn(e.target.value)} /></label>
        <label className="kb-mini">OAT °{unit}<input inputMode="decimal" placeholder={o !== null && !oat ? `${Math.round(o)} METAR` : ''} value={oat} onChange={(e) => setOat(e.target.value)} /></label>
        <div className="segmented small" role="group" aria-label="Temperature unit">{(['C', 'F'] as const).map((x) => <button key={x} className={unit === x ? 'on' : ''} onClick={() => setUnit(x)}>°{x}</button>)}</div>
        <label className="kb-mini">Altimeter<input inputMode="decimal" placeholder={!altim ? `${(a ?? 29.92).toFixed(2)}${fromMetar && metar!.altim !== null ? ' METAR' : ''}` : ''} value={altim} onChange={(e) => setAltim(e.target.value)} /></label>
      </div>
      {r ? (
        <div className={`kb-out ${high ? 'warn' : ''}`}>
          <span>Pressure alt <strong className="mono">{r.pa.toLocaleString()}</strong> ft</span>
          <span>ISA <strong className="mono">{r.isaC}</strong> °C</span>
          <span className="kb-da">Density alt <strong className="mono">{r.da.toLocaleString()}</strong> ft</span>
          {high && <span className="kb-warn"><Icon name="alert" size={16} /> {(r.da - elev).toLocaleString()} ft above the field — check takeoff distance and climb in the POH.</span>}
        </div>
      ) : <p className="fine">Enter OAT and altimeter from the AWOS/ATIS.</p>}
      {r && fromMetar && !oat && !altim && <p className="fine">From the {apt.icao} METAR. Type in the boxes to use your own numbers.</p>}
    </details>
  );
}

// ---------- backup ----------
export function BackupCard() {
  const { toast } = useApp();
  const file = useRef<HTMLInputElement>(null);
  const exportNow = () => {
    const blob = new Blob([JSON.stringify({ app: '733XZ kneeboard', version: 1, exported: new Date().toISOString(), kneeboard: kbExport() }, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a'); a.href = url; a.download = `733xz-kneeboard-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 2000);
  };
  const importNow = async (f: File) => {
    try { const n = kbImport(JSON.parse(await f.text())); toast(`Restored ${n} kneeboard settings`); }
    catch (e) { toast((e as Error).message || 'Could not read that file', 'error'); }
  };
  return (
    <details className="kb-card kb-drawer">
      <summary><Icon name="download" size={20} /> Backup <span className="fine">custom airport, COM, squawk, notes</span></summary>
      <p className="fine">Kneeboard settings are saved on this device only. Export a file to keep a copy or move them to another iPad or phone.</p>
      <div className="btn-row">
        <Button icon="download" onClick={exportNow}>Export</Button>
        <Button onClick={() => file.current?.click()}>Import…</Button>
        <input ref={file} type="file" accept="application/json,.json" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) void importNow(f); e.target.value = ''; }} />
      </div>
    </details>
  );
}

// ---------- N733XZ numbers ----------
export function AircraftNumbers() {
  const a = N733XZ;
  const rows: [string, string][] = [
    ['Best glide', `${a.bestGlideKias} KIAS · ${a.glideRatio}:1`],
    ['Climb', `${a.climb.maxRateKias} KIAS max rate · ${a.climb.fpm} fpm · ${a.climb.gph} gph`],
    ['Cruise', `${a.cruise.tas} KTAS · ${a.cruise.gph} gph · plan ${a.cruise.defaultAlt.toLocaleString()}′`],
    ['Descent', `${a.descent.kias} KIAS · ${a.descent.fpm} fpm · ${a.descent.gph} gph`],
    ['Ceiling', `${a.ceiling.toLocaleString()}′`],
    ['Fuel', `${a.fuel.usable} gal usable ${a.fuel.type} · taxi ${a.fuel.taxi} · reserve ${a.fuel.reserve}`],
    ['Empty', `${a.weights.empty.toLocaleString()} lb · CG ${a.weights.emptyCg} in`],
    ['Max weights', `Ramp ${a.weights.maxRamp.toLocaleString()} · Takeoff/landing ${a.weights.maxTakeoff.toLocaleString()} lb`],
    ['Useful load', `${(a.weights.maxTakeoff - a.weights.empty).toLocaleString()} lb · full fuel leaves ${(a.weights.maxTakeoff - a.weights.empty - a.fuel.usable * 6).toLocaleString()} lb`],
    ['Filing', `C172${a.equipment} · ${a.type}`],
  ];
  return (
    <details className="kb-card kb-drawer">
      <summary><Icon name="plane" size={20} /> N733XZ numbers <span className="fine">speeds, fuel, weights</span></summary>
      <dl className="kb-numbers">{rows.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
      <p className="fine">From the N733XZ ForeFlight profile. The POH/STC and current weight-and-balance are the limits.</p>
    </details>
  );
}
