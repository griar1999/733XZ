// Kneeboard: live GPS position relative to the selected airport, frequencies, and radio calls
// that fill in distance, direction, runway and pattern side automatically. Works offline once loaded.
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useApp } from './context';
import { Button, Icon } from './components';
import {
  AIRPORTS, ATIS_LETTERS, bearing, blankCustom, buildCalls, cardinal, destination, distanceNm, msToKt, mToFt,
  PHASE_LABEL, phaseFor, type Call, type KbAirport, type KbFreq, type Phase,
} from '../domain/kneeboard';

// ---------- small storage helpers (per device) ----------
const K = 'planeshare.kb.';
function load<T>(key: string, fallback: T): T { try { const v = localStorage.getItem(K + key); return v ? (JSON.parse(v) as T) : fallback; } catch { return fallback; } }
function save(key: string, v: unknown) { try { localStorage.setItem(K + key, JSON.stringify(v)); } catch { /* private mode */ } }
function useStored<T>(key: string, fallback: T): [T, (v: T) => void] {
  const [v, setV] = useState<T>(() => load(key, fallback));
  return [v, useCallback((n: T) => { setV(n); save(key, n); }, [key])];
}

interface Fix { lat: number; lon: number; altFt: number | null; gsKt: number | null; trackTrue: number | null; accM: number | null; t: number }

// ---------- GPS ----------
function useGps(on: boolean) {
  const [fix, setFix] = useState<Fix | null>(null);
  const [err, setErr] = useState('');
  const prev = useRef<Fix | null>(null);
  useEffect(() => {
    if (!on) { setFix(null); return; }
    if (!('geolocation' in navigator)) { setErr('This device has no GPS access in the browser.'); return; }
    setErr('');
    const id = navigator.geolocation.watchPosition((p) => {
      const c = p.coords;
      let gs = c.speed !== null && Number.isFinite(c.speed) ? msToKt(c.speed) : null;
      let trk = c.heading !== null && Number.isFinite(c.heading) && (c.speed ?? 0) > 1 ? c.heading : null;
      const pv = prev.current;
      if (pv && (gs === null || trk === null)) { // work it out from the last fix
        const dt = (p.timestamp - pv.t) / 3600e3;
        const d = distanceNm(pv.lat, pv.lon, c.latitude, c.longitude);
        if (dt > 0 && d > 0.005) { gs = gs ?? d / dt; trk = trk ?? bearing(pv.lat, pv.lon, c.latitude, c.longitude); }
      }
      const f: Fix = { lat: c.latitude, lon: c.longitude, altFt: c.altitude !== null ? mToFt(c.altitude) : null, gsKt: gs, trackTrue: trk, accM: c.accuracy ?? null, t: p.timestamp };
      prev.current = f; setFix(f);
    }, (e) => setErr(e.code === 1 ? 'Location permission is off. Allow it for this app in Settings → Privacy → Location.' : 'Waiting for a GPS fix…'),
    { enableHighAccuracy: true, maximumAge: 1000, timeout: 20000 });
    return () => navigator.geolocation.clearWatch(id);
  }, [on]);
  return { fix, err };
}

// ---------- demo sim: 18 NM NW inbound at 112 kt down to 0.5 NM ----------
function useSim(on: boolean, apt: KbAirport, speedX: number) {
  const [fix, setFix] = useState<Fix | null>(null);
  const nmRef = useRef(18);
  useEffect(() => { nmRef.current = 18; }, [on, apt.icao]);
  useEffect(() => {
    if (!on || apt.lat === null || apt.lon === null) { setFix(null); return; }
    const step = () => {
      const nm = nmRef.current;
      const p = destination(apt.lat!, apt.lon!, 315, nm);
      const alt = nm > 1.2 ? apt.tpa + Math.min(1, (nm - 1.2) / 16.8) * 2500 : apt.tpa - (1.2 - nm) / 0.7 * (apt.tpa - apt.elev) * 0.6;
      setFix({ lat: p.lat, lon: p.lon, altFt: alt, gsKt: 112, trackTrue: 135, accM: 5, t: Date.now() });
      nmRef.current = Math.max(0.5, nm - (112 / 3600) * speedX);
    };
    step();
    const id = setInterval(step, 1000);
    return () => clearInterval(id);
  }, [on, apt, speedX]);
  return fix;
}

// Keep the screen on while tracking (iPad/iPhone Safari 16.4+).
function useWakeLock(on: boolean) {
  useEffect(() => {
    if (!on || !('wakeLock' in navigator)) return;
    let lock: { release: () => Promise<void> } | null = null, gone = false;
    const get = async () => { try { lock = await (navigator as unknown as { wakeLock: { request: (t: string) => Promise<{ release: () => Promise<void> }> } }).wakeLock.request('screen'); if (gone) void lock.release(); } catch { /* ignored */ } };
    void get();
    const vis = () => { if (document.visibilityState === 'visible') void get(); };
    document.addEventListener('visibilitychange', vis);
    return () => { gone = true; document.removeEventListener('visibilitychange', vis); void lock?.release().catch(() => undefined); };
  }, [on]);
}

// ---------- page ----------
interface Com { c1a: string; c1s: string; c2a: string; c2s: string }
const blankCom: Com = { c1a: '', c1s: '', c2a: '', c2s: '' };

export function Kneeboard() {
  const { toast, db } = useApp();
  const tail = (db.settings.tailNumber || 'N733XZ').replace(/^N/i, '');
  const [aptId, setAptId] = useStored<string>('airport', 'KBFL');
  const [custom, setCustom] = useStored<KbAirport>('custom', blankCustom());
  const [rwys, setRwys] = useStored<Record<string, string>>('runways', {});
  const [flips, setFlips] = useStored<Record<string, 'L' | 'R'>>('patterns', {});
  const [atis, setAtis] = useStored<string | null>('atis', null);
  const [callType, setCallType] = useStored<string>('callsign', 'Skyhawk');
  const [com, setCom] = useStored<Com>('com', blankCom);
  const [dest, setDest] = useStored<string>('ffDest', '');
  const [gpsOn, setGpsOn] = useStored<boolean>('gps', false);
  const [simOn, setSimOn] = useState(false);
  const [simX, setSimX] = useState(1);
  const [showDepart, setShowDepart] = useState(false);

  const apt: KbAirport = aptId === 'CUSTOM' ? { ...custom, spoken: custom.spoken || custom.name || custom.icao || 'Custom', custom: true } : (AIRPORTS.find((a) => a.icao === aptId) ?? AIRPORTS[0]);
  const rwBase = apt.runways.find((r) => r.id === rwys[apt.icao || 'CUSTOM']) ?? apt.runways[0];
  const runway = { ...rwBase, pattern: flips[`${apt.icao}:${rwBase.id}`] ?? rwBase.pattern };

  const gps = useGps(gpsOn && !simOn);
  const sim = useSim(simOn, apt, simX);
  const fix = simOn ? sim : gps.fix;
  useWakeLock(gpsOn || simOn);

  const nav = useMemo(() => {
    if (!fix || apt.lat === null || apt.lon === null) return null;
    const nm = distanceNm(apt.lat, apt.lon, fix.lat, fix.lon);
    const fromBrg = bearing(apt.lat, apt.lon, fix.lat, fix.lon);
    return { nm, fromBrg, toBrg: (fromBrg + 180) % 360 };
  }, [fix, apt.lat, apt.lon]);
  const phase: Phase | null = phaseFor(nav?.nm ?? null);

  const calls = useMemo(() => buildCalls(apt, {
    callsign: `${callType} ${tail}`, runway, nm: nav?.nm ?? null, fromBrg: nav?.fromBrg ?? null, altFt: fix?.altFt ?? null, atis, destination: dest,
  }), [apt, callType, tail, runway, nav, fix?.altFt, atis, dest]);

  const copy = async (text: string, what = 'Copied') => {
    try { await navigator.clipboard.writeText(text); toast(what); } catch { toast('Could not copy on this device', 'error'); }
  };
  const tune = (mhz: string, radio: 1 | 2) => {
    if (!mhz) return;
    setCom(radio === 1 ? { ...com, c1s: mhz } : { ...com, c2s: mhz });
    toast(`${mhz} set as COM ${radio} standby`);
  };
  const swap = (radio: 1 | 2) => setCom(radio === 1 ? { ...com, c1a: com.c1s, c1s: com.c1a } : { ...com, c2a: com.c2s, c2s: com.c2a });
  const resetAll = () => {
    setSimOn(false); setAtis(null); setCom(blankCom); setDest(''); setFlips({}); setRwys({});
    toast('Kneeboard reset');
  };

  const freqs: KbFreq[] = [
    apt.wx.mhz ? apt.wx : null,
    apt.towered && apt.tower ? { label: 'Tower', mhz: apt.tower } : null,
    apt.towered && apt.ground ? { label: 'Ground', mhz: apt.ground } : null,
    !apt.towered && apt.ctaf ? { label: 'CTAF', mhz: apt.ctaf } : null,
    ...(apt.approach ?? []).filter((f) => f.mhz),
    ...(apt.freqs ?? []),
  ].filter(Boolean) as KbFreq[];

  const arrival = calls.filter((c) => c.phase === 'enroute' || c.phase === 'inbound' || c.phase === 'pattern' || c.phase === 'ground');
  const depart = calls.filter((c) => c.phase === 'depart');
  const ff = calls.filter((c) => c.phase === 'ff');

  return (
    <div className="kb">
      {/* status bar */}
      <div className="kb-status" role="region" aria-label="Status">
        <div className="kb-status-top">
          <span className="kb-tail">N{tail}</span>
          <ComPill n={1} a={com.c1a} s={com.c1s} onSwap={() => swap(1)} />
          <ComPill n={2} a={com.c2a} s={com.c2s} onSwap={() => swap(2)} />
        </div>
        <div className={`kb-gps ${fix ? 'live' : ''}`}>
          {fix && nav ? (
            <>
              <span className="kb-big"><strong>{nav.nm.toFixed(1)}</strong> NM {cardinal(nav.fromBrg)}</span>
              <span>of {apt.icao || 'field'}</span>
              <span>To field <strong>{Math.round((nav.toBrg - apt.magVar + 360) % 360).toString().padStart(3, '0')}°M</strong></span>
              <span>GS <strong>{fix.gsKt !== null ? Math.round(fix.gsKt) : '—'}</strong> kt</span>
              <span>TRK <strong>{fix.trackTrue !== null ? Math.round((fix.trackTrue - apt.magVar + 360) % 360).toString().padStart(3, '0') : '—'}°M</strong></span>
              {fix.altFt !== null && <span>ALT <strong>{(Math.round(fix.altFt / 10) * 10).toLocaleString()}</strong>′ GPS</span>}
              {phase && <span className="kb-phase">{PHASE_LABEL[phase]}</span>}
            </>
          ) : fix && !nav ? <span>GPS live · enter the airport's position on the Custom tab for distance</span>
            : <span>{gpsOn && !simOn ? (gps.err || 'Waiting for a GPS fix…') : 'GPS off'}</span>}
          {fix?.accM != null && fix.accM > 100 && !simOn && <span className="kb-warn"><Icon name="alert" size={16} /> GPS accuracy ±{Math.round(fix.accM)} m</span>}
        </div>
        <div className="kb-gps-btns">
          <Button size="md" variant={gpsOn && !simOn ? 'primary' : 'secondary'} onClick={() => { setSimOn(false); setGpsOn(!gpsOn || simOn); }}>{gpsOn && !simOn ? 'GPS on' : 'Start GPS'}</Button>
          <Button size="md" variant={simOn ? 'primary' : 'secondary'} disabled={apt.lat === null} onClick={() => setSimOn(!simOn)}>{simOn ? 'Stop demo' : 'Demo sim'}</Button>
          {simOn && <div className="segmented small" role="group" aria-label="Sim speed">{[1, 5, 20].map((x) => <button key={x} className={simX === x ? 'on' : ''} onClick={() => setSimX(x)}>{x}×</button>)}</div>}
          <Button size="md" variant="ghost" onClick={resetAll}>Reset</Button>
        </div>
      </div>

      {/* airport picker */}
      <div className="kb-apts" role="tablist" aria-label="Airport">
        {AIRPORTS.map((a) => <button key={a.icao} role="tab" aria-selected={aptId === a.icao} className={aptId === a.icao ? 'on' : ''} onClick={() => setAptId(a.icao)}>{a.icao}</button>)}
        <button role="tab" aria-selected={aptId === 'CUSTOM'} className={aptId === 'CUSTOM' ? 'on' : ''} onClick={() => setAptId('CUSTOM')}>{custom.icao || 'Custom'}</button>
      </div>

      {aptId === 'CUSTOM' && <CustomForm value={custom} onChange={setCustom} />}

      <section className="kb-card">
        <div className="kb-apt-head">
          <div>
            <h2>{apt.icao} <span>{apt.name}</span></h2>
            <p className="fine">Elev {apt.elev.toLocaleString()}′ · TPA {apt.tpa.toLocaleString()}′ MSL · {apt.towered ? 'Towered' : 'Non-towered'}{apt.towerHours ? ` · ${apt.towerHours}` : ''}</p>
          </div>
        </div>
        <div className="kb-row">
          <span className="kb-lbl">Runway</span>
          <div className="segmented" role="group" aria-label="Runway">
            {apt.runways.filter((r) => r.id).map((r) => <button key={r.id} className={runway.id === r.id ? 'on' : ''} onClick={() => setRwys({ ...rwys, [apt.icao || 'CUSTOM']: r.id })}>{r.id}</button>)}
          </div>
          <button className={`kb-side ${runway.pattern === 'R' ? 'right' : ''}`} onClick={() => setFlips({ ...flips, [`${apt.icao}:${runway.id}`]: runway.pattern === 'L' ? 'R' : 'L' })} aria-label="Switch traffic pattern side">
            {runway.pattern === 'L' ? 'Left traffic' : 'Right traffic'}
          </button>
        </div>
        {runway.note && <p className="fine">{runway.note}</p>}
        <div className="kb-row">
          <span className="kb-lbl">ATIS</span>
          <select aria-label="ATIS letter" value={atis ?? ''} onChange={(e) => setAtis(e.target.value || null)}>
            <option value="">— none —</option>
            {ATIS_LETTERS.map((l) => <option key={l} value={l}>{l}</option>)}
          </select>
          <span className="kb-lbl">Call sign</span>
          <div className="segmented" role="group" aria-label="Call sign">
            {['Skyhawk', 'Cessna'].map((c) => <button key={c} className={callType === c ? 'on' : ''} onClick={() => setCallType(c)}>{c} {tail}</button>)}
          </div>
        </div>
      </section>

      {/* frequencies */}
      <section className="kb-card">
        <h3>Frequencies</h3>
        <ul className="kb-freqs">
          {freqs.map((f, i) => (
            <li key={i}>
              <span className="kb-flabel">{f.label}{f.note && <span className="fine"> · {f.note}</span>}</span>
              <span className="kb-mhz mono">{f.mhz}</span>
              <span className="kb-fbtns">
                <button onClick={() => tune(f.mhz, 1)} aria-label={`Set ${f.mhz} as COM 1 standby`}>C1</button>
                <button onClick={() => tune(f.mhz, 2)} aria-label={`Set ${f.mhz} as COM 2 standby`}>C2</button>
                <button onClick={() => copy(f.mhz, `${f.mhz} copied`)} aria-label={`Copy ${f.mhz}`}><Icon name="copy" size={18} /></button>
              </span>
            </li>
          ))}
        </ul>
      </section>

      {apt.hazards.length > 0 && (
        <section className="kb-card">
          <h3>Hazards and notes</h3>
          <ul className="kb-haz">{apt.hazards.map((h, i) => <li key={i} className={h.level}><Icon name="alert" size={18} /> {h.text}</li>)}</ul>
        </section>
      )}

      {/* calls */}
      <div className="segmented kb-mode" role="group" aria-label="Calls">
        <button className={!showDepart ? 'on' : ''} onClick={() => setShowDepart(false)}>Arrival</button>
        <button className={showDepart ? 'on' : ''} onClick={() => setShowDepart(true)}>Departure</button>
      </div>
      <div className="kb-calls">
        {(showDepart ? depart : arrival).map((c) => <CallCard key={c.id} c={c} active={!showDepart && isActive(c, phase)} onCopy={() => copy(c.text, 'Call copied')} />)}
      </div>
      {ff.length > 0 && (
        <section className="kb-card">
          <h3>Flight following</h3>
          <div className="kb-row"><span className="kb-lbl">To</span><input aria-label="Flight following destination" placeholder="e.g. Tehachapi" value={dest} onChange={(e) => setDest(e.target.value)} /></div>
          <div className="kb-calls">{ff.map((c) => <CallCard key={c.id} c={c} onCopy={() => copy(c.text, 'Call copied')} />)}</div>
        </section>
      )}

      <p className="fine kb-disclaimer">Reference only — not for navigation. Frequencies and runway data are from the FAA Chart Supplement as of Nov 2026 and change every 56 days. Confirm with current charts and ATIS/AWOS. GPS altitude is not pressure altitude.</p>
    </div>
  );
}

function isActive(c: Call, phase: Phase | null) {
  if (!phase) return false;
  if (phase === 'enroute') return c.id === 'wx';
  if (phase === 'inbound') return c.id === 'inbound';
  if (phase === 'pattern') return c.id === 'pattern' || c.id === 'base' || c.id === 'final';
  return c.id === 'clear';
}

function ComPill({ n, a, s, onSwap }: { n: 1 | 2; a: string; s: string; onSwap: () => void }) {
  return (
    <button className="kb-com" onClick={onSwap} aria-label={`COM ${n}: active ${a || 'none'}, standby ${s || 'none'}. Tap to swap.`}>
      <span className="kb-com-n">COM{n} <span aria-hidden="true">⇄</span></span>
      <span className="kb-com-a mono">{a || '–––.–––'}</span>
      <span className="kb-com-s mono">{s || '–––.–––'}</span>
    </button>
  );
}

function CallCard({ c, active, onCopy }: { c: Call; active?: boolean; onCopy: () => void }) {
  return (
    <article className={`kb-call ${active ? 'active' : ''}`} aria-current={active ? 'step' : undefined}>
      <div className="kb-call-head">
        <h4>{active && <span className="kb-now">Now</span>}{c.title}</h4>
        <span className="kb-call-to">{c.to}{c.freq ? <> · <span className="mono">{c.freq}</span></> : null}</span>
      </div>
      <p className="kb-script">{c.text}</p>
      {c.tip && <p className="fine">{c.tip}</p>}
      <button className="link small" onClick={onCopy}>Copy</button>
    </article>
  );
}

function CustomForm({ value, onChange }: { value: KbAirport; onChange: (a: KbAirport) => void }) {
  const set = (patch: Partial<KbAirport>) => onChange({ ...value, ...patch });
  const num = (s: string) => (s.trim() === '' || !Number.isFinite(Number(s)) ? null : Number(s));
  const rw = value.runways[0] ?? { id: '', pattern: 'L' as const };
  return (
    <section className="kb-card kb-custom">
      <h3>Custom airport</h3>
      <div className="kb-grid">
        <label>ICAO<input value={value.icao} maxLength={5} autoCapitalize="characters" onChange={(e) => set({ icao: e.target.value.toUpperCase() })} /></label>
        <label>Name on the radio<input value={value.spoken} placeholder="e.g. Delano" onChange={(e) => set({ spoken: e.target.value, name: e.target.value || 'Custom airport' })} /></label>
        <label>Field elev (ft)<input inputMode="numeric" value={value.elev || ''} onChange={(e) => { const el = num(e.target.value) ?? 0; set({ elev: el, tpa: el + 1000 }); }} /></label>
        <label>Runway<input value={rw.id} maxLength={4} onChange={(e) => set({ runways: [{ ...rw, id: e.target.value.toUpperCase() }] })} /></label>
        <label>Traffic<select value={rw.pattern} onChange={(e) => set({ runways: [{ ...rw, pattern: e.target.value as 'L' | 'R' }] })}><option value="L">Left</option><option value="R">Right</option></select></label>
        <label className="kb-check"><input type="checkbox" checked={value.towered} onChange={(e) => set({ towered: e.target.checked })} /> Towered</label>
        <label>ATIS / AWOS<input className="mono" inputMode="decimal" value={value.wx.mhz} onChange={(e) => set({ wx: { label: value.towered ? 'ATIS' : 'AWOS', mhz: e.target.value } })} /></label>
        {value.towered
          ? <label>Tower<input className="mono" inputMode="decimal" value={value.tower ?? ''} onChange={(e) => set({ tower: e.target.value })} /></label>
          : <label>CTAF<input className="mono" inputMode="decimal" value={value.ctaf ?? ''} onChange={(e) => set({ ctaf: e.target.value })} /></label>}
        {value.towered && <label>Ground<input className="mono" inputMode="decimal" value={value.ground ?? ''} onChange={(e) => set({ ground: e.target.value })} /></label>}
        <label>Approach<input className="mono" inputMode="decimal" value={value.approach?.[0]?.mhz ?? ''} onChange={(e) => set({ approach: [{ label: 'Approach', mhz: e.target.value }] })} /></label>
        <label>Approach name<input value={value.approachName ?? ''} placeholder="e.g. Bakersfield Approach" onChange={(e) => set({ approachName: e.target.value })} /></label>
        <label>Latitude<input inputMode="decimal" placeholder="35.4336" value={value.lat ?? ''} onChange={(e) => set({ lat: num(e.target.value) })} /></label>
        <label>Longitude<input inputMode="decimal" placeholder="-119.0568" value={value.lon ?? ''} onChange={(e) => set({ lon: num(e.target.value) })} /></label>
      </div>
      <p className="fine">Latitude and longitude are optional. Without them, calls show [__] for distance and direction.</p>
    </section>
  );
}
