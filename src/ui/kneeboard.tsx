// Kneeboard: live GPS position relative to the selected airport, frequencies, and radio calls
// that fill in distance, direction, runway and pattern side automatically. Works offline once loaded.
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useApp } from './context';
import { Button, Icon } from './components';
import { useStored } from './kbStore';
import { isDark, setThemePref } from './theme';
import { WeatherView } from './wxTab';
import { useFlightState, FreqGrid, HeroCall, NowNext, PatternMap, RunwayBanner, airportFreqs } from './flyScreen';
import { faaToAirport } from '../domain/faaAirport';
import { useWx, WxBlock, metarSummary, type WxEntry } from './wxUi';
import { bestRunway, windComponents } from '../domain/wx';
import { AircraftNumbers, DataAgeBanner, DivertBar, EngineFlow, DensityAltitudeTool, TodTool, Squawk, BackupCard, speak, canSpeak } from './kneeboardTools';
import {
  AIRPORTS, ATIS_LETTERS, bearing, buildLegCalls, carbHeatDue, cardinal, comPresets, distanceNm, legStage, legTriggers, msToKt, mToFt, nextTrigger,
  TAB_LABEL, type KbAirport, type KbFreq, type KbRunway, type LegCall, type Stage, type Tab,
} from '../domain/kneeboard';

export interface Fix { lat: number; lon: number; altFt: number | null; gsKt: number | null; trackTrue: number | null; accM: number | null; t: number }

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
        if (gs !== null && gs > 300) { gs = null; trk = c.heading !== null && Number.isFinite(c.heading) ? c.heading : null; } // a jumpy fix, not real speed
      }
      const f: Fix = { lat: c.latitude, lon: c.longitude, altFt: c.altitude !== null ? mToFt(c.altitude) : null, gsKt: gs, trackTrue: trk, accM: c.accuracy ?? null, t: p.timestamp };
      prev.current = f; setFix(f);
    }, (e) => setErr(e.code === 1 ? 'Location permission is off. Allow it for this app in Settings → Privacy → Location.' : 'Waiting for a GPS fix…'),
    { enableHighAccuracy: true, maximumAge: 1000, timeout: 20000 });
    return () => navigator.geolocation.clearWatch(id);
  }, [on]);
  return { fix, err };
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
interface Com { c1a: string; c1s: string; c2a: string; c2s: string; l1a?: string; l1s?: string; l2a?: string; l2s?: string }
const blankCom: Com = { c1a: '', c1s: '', c2a: '', c2s: '' };
const pad3 = (n: number) => Math.round((n + 360) % 360).toString().padStart(3, '0');
const STAGE_LABEL: Record<Stage, string> = { depart: 'Departure', enroute: 'En route', arrival: 'Arrival', pattern: 'Pattern', landed: 'On the ground' };
const STAGE_TAB: Record<Stage, Tab> = { depart: 'depart', enroute: 'enroute', arrival: 'arrival', pattern: 'pattern', landed: 'pattern' };

function chime() {
  try {
    const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ac = new Ctx(); const o = ac.createOscillator(); const g = ac.createGain();
    o.type = 'sine'; o.frequency.value = 880; g.gain.setValueAtTime(0.0001, ac.currentTime);
    g.gain.exponentialRampToValueAtTime(0.25, ac.currentTime + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, ac.currentTime + 0.5);
    o.connect(g).connect(ac.destination); o.start(); o.stop(ac.currentTime + 0.55);
  } catch { /* no audio */ }
  try { navigator.vibrate?.([120, 60, 120]); } catch { /* ignore */ }
}

async function systemNotice(title: string, body: string) {
  try {
    if (!('Notification' in window) || Notification.permission !== 'granted') return;
    const reg = await navigator.serviceWorker?.getRegistration();
    if (reg) await reg.showNotification(title, { body, tag: 'kb-call', icon: '/icon-192.png', badge: '/icon-192.png', data: { url: '/#kneeboard' } } as NotificationOptions);
    else new Notification(title, { body, tag: 'kb-call' });
  } catch { /* ignore */ }
}

export function Kneeboard() {
  const { toast, db, me } = useApp();
  const isAdmin = me.role === 'admin';
  const tail = (db.settings.tailNumber || 'N733XZ').replace(/^N/i, '');
  const [fromId, setFromId] = useStored<string>('legFrom', 'KBFL');
  const [toId, setToId] = useStored<string>('legTo', 'KTSP');
  const [added, setAdded] = useStored<KbAirport[]>('addedAirports', []);
  const allApts = [...AIRPORTS, ...added];
  const [rwys, setRwys] = useStored<Record<string, string>>('runways', {});
  const [flips, setFlips] = useStored<Record<string, 'L' | 'R'>>('patterns2', {});
  const flipSide = (a: KbAirport, r: KbRunway) => { const k = `${a.icao}:${r.id}`; const pub = a.runways.find((x) => x.id === r.id)?.pattern; const next = r.pattern === 'L' ? 'R' : 'L'; const n = { ...flips }; if (next === pub) delete n[k]; else n[k] = next; setFlips(n); };
  const [atis, setAtis] = useStored<Record<string, string>>('atisBy', {});
  const [callType, setCallType] = useStored<string>('callsign', 'Skyhawk');
  const [com, setCom] = useStored<Com>('com', blankCom);
  const [autoCom, setAutoCom] = useStored<boolean>('autoCom', true);
  const [gpsOn, setGpsOn] = useStored<boolean>('gps', false);
  const [keepAwake, setKeepAwake] = useStored<boolean>('awake', true);
  const [popups, setPopups] = useStored<boolean>('popups', true);
  const [fired, setFired] = useStored<string[]>('fired', []);
  const [tab, setTab] = useState<Tab | 'all'>('all');
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [prompt, setPrompt] = useState<{ call: LegCall; where: string; big: boolean; at: number } | null>(null);
  const [flip, setFlip] = useState(0);
  const [showCustom, setShowCustom] = useState(false);
  const [view, setView] = useStored<'fly' | 'calls' | 'airports' | 'weather' | 'tools'>('view', 'fly');
  const [aptTab, setAptTab] = useStored<'dep' | 'arr'>('aptTab', 'dep');
  const [legOpen, setLegOpen] = useStored<boolean>('legOpen', true);
  const [dark, setDark] = useState(isDark());
  useEffect(() => { const f = () => setDark(isDark()); window.addEventListener('theme-change', f); return () => window.removeEventListener('theme-change', f); }, []);

  const resolve = (id: string): KbAirport => allApts.find((a) => a.icao === id) ?? AIRPORTS[0];
  const from = resolve(fromId), to = resolve(toId);
  const wx = useWx([from.icao, to.icao]);
  // Runway: the one picked (or detected), otherwise the best for the reported wind, otherwise the calm-wind runway.
  const rwyOf = (a: KbAirport) => {
    const pick = rwys[a.icao] ?? bestRunway(a, wx.data[a.icao]?.metar?.wind ?? null);
    const r = a.runways.find((x) => x.id === pick) ?? a.runways[0];
    return { ...r, pattern: flips[`${a.icao}:${r.id}`] ?? r.pattern };
  };
  const rFrom = rwyOf(from), rTo = rwyOf(to);

  const gps = useGps(gpsOn);
  const fix = gps.fix;
  useWakeLock(keepAwake);

  const rel = (a: KbAirport) => (fix && a.lat !== null && a.lon !== null
    ? { nm: distanceNm(a.lat, a.lon, fix.lat, fix.lon), fromBrg: bearing(a.lat, a.lon, fix.lat, fix.lon), toBrg: bearing(fix.lat, fix.lon, a.lat, a.lon) } : null);
  const nFrom = useMemo(() => rel(from), [fix, from.lat, from.lon]); // eslint-disable-line react-hooks/exhaustive-deps
  const nTo = useMemo(() => rel(to), [fix, to.lat, to.lon]); // eslint-disable-line react-hooks/exhaustive-deps
  const stage = legStage(nFrom?.nm ?? null, nTo?.nm ?? null, fix?.gsKt ?? null);
  const fs = useFlightState(fix, from, to, rFrom, rTo, nFrom, nTo);

  const callsign = `${callType} ${tail}`;
  const calls = useMemo(() => buildLegCalls(from, to,
    { callsign, runway: rFrom, nm: nFrom?.nm ?? null, fromBrg: nFrom?.fromBrg ?? null, altFt: fix?.altFt ?? null, atis: atis[from.icao] ?? null },
    { callsign, runway: rTo, nm: nTo?.nm ?? null, fromBrg: nTo?.fromBrg ?? null, altFt: fix?.altFt ?? null, atis: atis[to.icao] ?? null }),
  [from, to, callsign, rFrom, rTo, nFrom, nTo, fix?.altFt, atis]).map((c) => {
    const w = c.id === 'dwx' ? wx.data[from.icao] : c.id === 'awx' ? wx.data[to.icao] : undefined;
    return w?.metar ? { ...c, tip: `Latest METAR: ${metarSummary(w.metar)}${w.metar.cat ? ` (${w.metar.cat})` : ''}. ${c.tip ?? ''}`.trim() } : c;
  });

  // New leg: start the prompts over and load departure frequencies.
  const legKey = `${from.icao}>${to.icao}`;
  const lastLeg = useRef(legKey);
  useEffect(() => { if (lastLeg.current !== legKey) { lastLeg.current = legKey; setFired([]); setPrompt(null); } }, [legKey]); // eslint-disable-line react-hooks/exhaustive-deps

  // Auto COM presets as the stage changes.
  const lastStage = useRef<Stage | null | 'init'>('init');
  useEffect(() => {
    const key = `${legKey}:${stage}`;
    if (!autoCom || lastStage.current === key) return;
    lastStage.current = key as never;
    setCom(comPresets(stage, from, to));
  }, [stage, legKey, autoCom]); // eslint-disable-line react-hooks/exhaustive-deps

  // A call pops up big for about 6 seconds, then shrinks to a bar that stays until the next call.
  const pop = (call: LegCall, where: string) => {
    setPrompt({ call, where, big: true, at: Date.now() });
    setOpen((o) => ({ ...o, [call.id]: true }));
    chime();
    if (document.visibilityState !== 'visible') void systemNotice(`${call.title} · ${where}`, call.text);
  };
  useEffect(() => {
    if (!prompt?.big) return;
    const t = setTimeout(() => setPrompt((p) => (p && p.at === prompt.at ? { ...p, big: false } : p)), 6500);
    return () => clearTimeout(t);
  }, [prompt?.at, prompt?.big]);
  const [, setTick] = useState(0);
  useEffect(() => { if (!prompt) return; const i = setInterval(() => setTick((n) => n + 1), 5000); return () => clearInterval(i); }, [prompt?.at]); // eslint-disable-line react-hooks/exhaustive-deps

  // Distance-triggered call prompts (admins only).
  useEffect(() => {
    if (!isAdmin || !popups || !nFrom || !nTo) return;
    const r = nextTrigger(legTriggers(from), fired, nFrom.nm, nTo.nm, fix?.gsKt ?? null);
    if (r.done.length !== fired.length) setFired(r.done);
    if (!r.show) return;
    const call = calls.find((c) => c.id === r.show!.callId);
    if (!call) return;
    const rr = r.show.side === 'from' ? nFrom : nTo, ap = r.show.side === 'from' ? from : to;
    const where = `${rr.nm.toFixed(1)} NM ${cardinal(rr.fromBrg)} of ${ap.icao} (${r.show.side === 'from' ? 'from' : 'to'})`;
    setTab('all');
    pop(call, where);
  }, [nFrom?.nm, nTo?.nm, fix?.gsKt != null && fix.gsKt < 25, popups]); // eslint-disable-line react-hooks/exhaustive-deps

  // Carb heat: once per leg, when arriving at 2,500 ft above the field or lower. Stays up until acknowledged.
  const carbDue = carbHeatDue(stage, fix?.altFt ?? null, to.elev);
  const carbShow = carbDue && !fired.includes('carb-ack');
  useEffect(() => {
    if (!carbShow || fired.includes('carb')) return;
    setFired([...fired, 'carb']);
    chime();
    if (document.visibilityState !== 'visible') void systemNotice('CARB HEAT — pull', `${to.icao}: below 2,500′ above the field. Carb heat ON for the descent.`);
  }, [carbShow]); // eslint-disable-line react-hooks/exhaustive-deps

  // Pattern legs at the destination: base call from midfield downwind, final call on base. Resets each circuit.
  const legKeyP = fs.pat ? `${fs.pat.ctx.apt.icao}:${fs.pat.leg}:${fs.pat.leg === 'downwind' && fs.pat.x <= fs.pat.ctx.geo.lenNm * 0.55 ? 'mid' : ''}` : '';
  useEffect(() => {
    const p = fs.pat;
    if (!p || p.ctx.apt.icao !== to.icao) return;
    if (p.leg === 'upwind' && (fired.includes('lg-base') || fired.includes('lg-final'))) { setFired(fired.filter((f) => f !== 'lg-base' && f !== 'lg-final')); return; }
    if (!isAdmin || !popups) return;
    const where = `${p.leg} · ${to.icao} ${p.ctx.rwy.id}`;
    if (p.leg === 'downwind' && p.x <= p.ctx.geo.lenNm * 0.55 && !fired.includes('lg-base')) {
      const c = calls.find((x) => x.id === 'base'); setFired([...fired, 'lg-base']); if (c) pop(c, `Midfield ${where}`);
    } else if (p.leg === 'base' && !fired.includes('lg-final')) {
      const c = calls.find((x) => x.id === 'final'); setFired([...fired, 'lg-base', 'lg-final']); if (c) pop(c, `On ${where}`);
    }
  }, [legKeyP]); // eslint-disable-line react-hooks/exhaustive-deps

  // Lined up at speed: that's the runway in use — pick it so every call names it.
  useEffect(() => {
    const a = fs.aligned; if (!a) return;
    if (rwys[a.icao] === a.id) return;
    const cur = a.icao === from.icao ? rFrom.id : rTo.id;
    setRwys({ ...rwys, [a.icao]: a.id });
    if (cur !== a.id) toast(`Runway ${a.id} at ${a.icao}`);
  }, [fs.aligned?.icao, fs.aligned?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // Show the Fly screen when GPS starts and whenever the airplane goes from ground to air or back.
  useEffect(() => {
    if (!fs.mode) return;
    setView('fly');
    // a ground call (taxi, ATIS) means nothing once airborne, and the reverse
    setPrompt((p) => (p && ((fs.mode === 'air' && ['taxi', 'dwx', 'takeoff'].includes(p.call.id)) || (fs.mode === 'ground' && !['clear', 'taxi', 'dwx'].includes(p.call.id))) ? null : p));
  }, [fs.mode]); // eslint-disable-line react-hooks/exhaustive-deps
  // Entering a pattern (or taking off/landing): bring the Fly screen to the top so nothing needs scrolling.
  const patKey = fs.pat ? fs.pat.ctx.apt.icao : fs.mode ?? '';
  useEffect(() => {
    if (!patKey) return;
    requestAnimationFrame(() => document.querySelector('.fly')?.scrollIntoView({ block: 'start', behavior: 'smooth' }));
  }, [patKey]);

  const copy = async (text: string, what = 'Copied') => { try { await navigator.clipboard.writeText(text); toast(what); } catch { toast('Could not copy on this device', 'error'); } };
  const tune = (mhz: string, radio: 1 | 2, label = '') => {
    if (!mhz) return;
    setCom(radio === 1 ? { ...com, c1s: mhz, l1s: label } : { ...com, c2s: mhz, l2s: label });
    toast(`${mhz} set as COM ${radio} standby`);
  };
  const tuneActive = (mhz: string, label = '') => {
    if (!mhz) return;
    setCom({ ...com, c1a: mhz, l1a: label, c1s: com.c1a === mhz ? com.c1s : com.c1a, l1s: com.c1a === mhz ? com.l1s : com.l1a });
    toast(`COM1 → ${mhz}`);
  };
  const swap = (radio: 1 | 2) => {
    setFlip(0); requestAnimationFrame(() => setFlip(radio)); setTimeout(() => setFlip(0), 450);
    setCom(radio === 1 ? { ...com, c1a: com.c1s, c1s: com.c1a, l1a: com.l1s, l1s: com.l1a } : { ...com, c2a: com.c2s, c2s: com.c2a, l2a: com.l2s, l2s: com.l2a });
  };
  const resetAll = () => { setFired([]); setPrompt(null); setAtis({}); setCom(comPresets(stage, from, to)); toast('Kneeboard reset'); };
  const askNotify = async () => {
    try { const p = await Notification.requestPermission(); toast(p === 'granted' ? 'Call notifications are on' : 'Notifications are blocked in Settings', p === 'granted' ? 'success' : 'error'); } catch { toast('Notifications are not available here', 'error'); }
  };

  const statusRef = useRef<HTMLDivElement>(null);
  const [stickTop, setStickTop] = useState(0);
  useEffect(() => {
    // Let the COM/squawk row scroll away; keep only the GPS bar pinned.
    const el = statusRef.current; if (!el) return;
    const measure = () => { const top = el.querySelector<HTMLElement>('.kb-status-top'); setStickTop(top ? -(top.offsetHeight + 12) : 0); };
    measure();
    const ro = new ResizeObserver(measure); ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const shown = tab === 'all' ? calls : calls.filter((c) => c.tab === tab);
  // The call to show next, from what the airplane is doing right now.
  const heroId = ((): string | null => {
    const leg = fs.pat && fs.pat.ctx.apt.icao === to.icao ? fs.pat.leg : null;
    if (leg === 'downwind') return 'base';
    if (leg === 'base' || leg === 'final') return 'final';
    if (fs.mode === 'air' && stage === 'depart') return from.towered ? 'handoff' : 'leave';
    if (fs.mode === 'ground' && stage === 'depart') return fired.includes('taxi') ? 'takeoff' : 'taxi';
    return null;
  })();
  const nextCall = prompt?.call ?? (heroId ? calls.find((c) => c.id === heroId) : undefined) ?? calls.find((c) => isActive(c, stage) && !(fs.mode === 'air' && ['dwx', 'taxi', 'takeoff', 'clear'].includes(c.id))) ?? null;
  const activeTab = stage ? STAGE_TAB[stage] : null;
  const focusDist = stage === 'depart' ? nFrom : nTo;
  const focusApt = stage === 'depart' ? from : to;

  return (
    <div className="kb">
      {/* status bar */}
      <div className="kb-status" role="region" aria-label="Status" ref={statusRef} style={{ top: stickTop }}>
        <div className="kb-status-top">
          <span className="kb-tail">N{tail}</span>
          <ComPill n={1} a={com.c1a} s={com.c1s} la={com.l1a} ls={com.l1s} onSwap={() => swap(1)} flip={flip === 1} />
          <div className="kb-com2wrap">
            <ComPill n={2} a={com.c2a} s={com.c2s} la={com.l2a} ls={com.l2s} onSwap={() => swap(2)} flip={flip === 2} />
            <span className="kb-lights">
              <button className={gpsOn ? 'on' : ''} aria-pressed={gpsOn} aria-label={gpsOn ? 'GPS on. Tap to turn off.' : 'GPS off. Tap to start.'} onClick={() => setGpsOn(!gpsOn)}><i /><small>GPS</small></button>
              <button className={keepAwake ? 'on' : ''} aria-pressed={keepAwake} aria-label={keepAwake ? 'Screen stays on. Tap to let it sleep.' : 'Screen can sleep. Tap to keep it on.'} onClick={() => setKeepAwake(!keepAwake)}><i /><small>SCRN</small></button>
            </span>
          </div>
          <Squawk />
        </div>
        <div className={`kb-gps ${fix ? 'live' : ''}`}>
          {fix && focusDist ? (
            <>
              <span className="kb-big"><strong>{focusDist.nm.toFixed(1)}</strong> NM {cardinal(focusDist.fromBrg)}</span>
              <span>{stage === 'depart' ? 'from' : 'to'} {focusApt.icao}</span>
              {stage !== 'depart' && nFrom && <span className="kb-dim">{nFrom.nm.toFixed(1)} NM from {from.icao}</span>}
              {stage !== 'depart' && <span>Course <strong>{pad3(focusDist.toBrg - focusApt.magVar)}°M</strong></span>}
              <span>GS <strong>{fix.gsKt !== null ? Math.round(fix.gsKt) : '—'}</strong> kt</span>
              <span>TRK <strong>{fix.trackTrue !== null ? pad3(fix.trackTrue - focusApt.magVar) : '—'}°M</strong></span>
              {fix.altFt !== null && <span>ALT <strong>{(Math.round(fix.altFt / 10) * 10).toLocaleString()}</strong>′ GPS</span>}
              {stage && <span className="kb-phase">{STAGE_LABEL[stage]}</span>}
            </>
          ) : fix ? <span>GPS live · this airport has no position on file</span>
            : <span>{gpsOn ? (gps.err || 'Waiting for a GPS fix…') : 'GPS off'}</span>}
          {fix?.accM != null && fix.accM > 100 && <span className="kb-warn"><Icon name="alert" size={16} /> GPS accuracy ±{Math.round(fix.accM)} m</span>}
          <div className="kb-gps-btns">
            <button className={`kb-chip kb-chip-tog ${gpsOn ? 'on' : ''}`} aria-pressed={gpsOn} aria-label={gpsOn ? 'Turn GPS off' : 'Start GPS'} onClick={() => setGpsOn(!gpsOn)}>GPS</button>
            <button className={`kb-chip kb-chip-tog ${keepAwake ? 'on' : ''}`} aria-pressed={keepAwake} aria-label={keepAwake ? 'Let the screen sleep' : 'Keep the screen on'} onClick={() => setKeepAwake(!keepAwake)}>Screen on</button>
            <button className="kb-chip kb-chip-icon" aria-label={dark ? 'Switch to light mode' : 'Switch to dark mode'} aria-pressed={dark} onClick={() => setThemePref(dark ? 'light' : 'dark')}>{dark ? '☀︎' : '☾'}</button>
          </div>
        </div>
      </div>

      {carbShow && view !== 'fly' && (
        <div className="kb-carb" role="alert">
          <span className="kb-carb-icon" aria-hidden="true">⚠</span>
          <div className="kb-carb-txt"><strong>CARB HEAT — PULL</strong><span>Below 2,500′ above {to.icao}. On for the descent and before reducing power.</span></div>
          <button onClick={() => setFired([...fired, 'carb', 'carb-ack'])}>Done</button>
        </div>
      )}

      <div className="kb-views" role="tablist" aria-label="Kneeboard view">
        {([['fly', 'Fly'], ['calls', 'Calls'], ['airports', 'Airports'], ['weather', 'Weather'], ['tools', 'Tools']] as const).map(([v, l]) => (
          <button key={v} role="tab" aria-selected={view === v} className={view === v ? 'on' : ''} onClick={() => setView(v)}>{l}</button>
        ))}
      </div>

      {prompt && !prompt.big && view !== 'fly' && (
        <div className="kb-callbar" role="status">
          <button className="kb-callbar-main" onClick={() => setPrompt({ ...prompt, big: true, at: prompt.at + 1 })} aria-label="Show the call">
            <span className="kb-now">Call</span><strong>{prompt.call.title}</strong>{prompt.call.freq && <span className="mono">{prompt.call.freq}</span>}
          </button>
          {canSpeak() && <button className="kb-callbar-btn" onClick={() => speak(prompt.call.text)} aria-label="Hear it">🔊</button>}
          <button className="kb-callbar-btn" onClick={() => setPrompt(null)} aria-label="Dismiss">×</button>
        </div>
      )}
      {prompt?.big && (
        <div className="kb-prompt" role="alertdialog" aria-label="Radio call">
          <div className="kb-prompt-head">
            <span className="kb-now">Call now</span>
            <strong>{prompt.call.title}</strong>
            <button className="kb-x" aria-label="Shrink" onClick={() => setPrompt({ ...prompt, big: false })}>×</button>
          </div>
          <div className="kb-prompt-freq">
            <span className="kb-prompt-to">{prompt.call.to}</span>
            {prompt.call.freq && <span className="kb-prompt-mhz mono">{prompt.call.freq}</span>}
          </div>
          <p className="kb-prompt-where mono">{prompt.where}</p>
          <p className="kb-script">{prompt.call.text}</p>
          <div className="btn-row">
            {prompt.call.freq && <Button variant="primary" onClick={() => { setCom({ ...com, c1a: prompt.call.freq!, l1a: prompt.call.to, c1s: com.c1a, l1s: com.l1a }); toast(`COM1 → ${prompt.call.freq}`); }}>Tune COM1</Button>}
            {canSpeak() && <Button icon="speaker" onClick={() => speak(prompt.call.text)}>Hear it</Button>}
            <Button onClick={() => { void navigator.clipboard?.writeText(prompt.call.text).then(() => toast('Copied'), () => toast('Could not copy', 'error')); }}>Copy</Button>
            <Button variant="ghost" onClick={() => setPrompt({ ...prompt, big: false })}>Done</Button>
          </div>
        </div>
      )}

      <DataAgeBanner />
      {view === 'fly' && (() => {
        const air = fs.mode === 'air';
        const gApt = !air && nTo && nTo.nm <= 1.5 ? to : from;
        const gRwy = gApt === to ? rTo : rFrom;
        const live = !!prompt && nextCall?.id === prompt.call.id;
        const hero = nextCall && (
          <HeroCall call={nextCall} live={live} ago={live ? Math.round((Date.now() - prompt!.at) / 1000) : null} from={from.icao} to={to.icao}
            onTune={() => nextCall.freq && tuneActive(nextCall.freq, nextCall.to)} onHear={() => speak(nextCall.text)} onCopy={() => copy(nextCall.text, 'Call copied')} />
        );
        return (
          <div className="fly">
            {carbShow && (
              <div className="kb-carb fly-carb" role="alert">
                <span className="kb-carb-icon" aria-hidden="true">⚠</span>
                <div className="kb-carb-txt"><strong>CARB HEAT — PULL</strong></div>
                <button onClick={() => setFired([...fired, 'carb', 'carb-ack'])}>Done</button>
              </div>
            )}
            {!fix && <p className="fly-note">{gpsOn ? (gps.err || 'Waiting for a GPS fix…') : 'Start GPS (the GPS light in COM2, or the GPS button above). Until then this shows the departure field.'}</p>}
            {air ? (<>
              {fs.pat && <PatternMap ctx={fs.pat.ctx} leg={fs.pat.leg} x={fs.pat.x} y={fs.pat.y} agl={fs.agl} trackTrue={fix?.trackTrue ?? null} />}
              {fs.pat && hero}
              <RunwayBanner apt={fs.pat?.ctx.apt ?? to} rwy={fs.pat?.ctx.rwy ?? rTo} wx={wx.data[(fs.pat?.ctx.apt ?? to).icao]} />
              {!fs.pat && hero}
              <NowNext a={com.c1a} s={com.c1s} la={com.l1a} ls={com.l1s} onSwap={() => swap(1)} />
              <details className="kb-card kb-drawer fly-more"><summary><strong>{(fs.pat?.ctx.apt ?? to).icao} frequencies</strong></summary>
                <FreqGrid apt={fs.pat?.ctx.apt ?? to} active={com.c1a} onTune={tuneActive} /></details>
            </>) : (<>
              <RunwayBanner apt={gApt} rwy={gRwy} wx={wx.data[gApt.icao]} />
              <FreqGrid apt={gApt} active={com.c1a} onTune={tuneActive} />
              {hero}
            </>)}
            <DivertBar fix={fix} extra={added} callsign={callsign} onSelect={(icao) => setToId(icao)} />
          </div>
        );
      })()}
      {view === 'calls' && (<>
      {nextCall && (
        <section className="kb-hero" aria-label="Next call">
          <div className="kb-hero-top"><span className="kb-hero-leg mono">{from.icao} → {to.icao}</span><span className="kb-now">{prompt ? 'Call now' : 'Next'}</span><span className="kb-hero-title">{nextCall.title}</span></div>
          <p className="kb-hero-to">{nextCall.to}{nextCall.freq ? <> · <span className="mono kb-hero-freq">{nextCall.freq}</span></> : null}</p>
          <p className="kb-script kb-hero-script">{nextCall.text}</p>
          <div className="btn-row">
            {nextCall.freq && <Button variant="primary" onClick={() => { setCom({ ...com, c1a: nextCall.freq!, l1a: nextCall.to, c1s: com.c1a, l1s: com.l1a }); toast(`COM1 → ${nextCall.freq}`); }}>Tune COM1</Button>}
            {canSpeak() && <Button icon="speaker" onClick={() => speak(nextCall.text)}>Hear it</Button>}
            <Button variant="ghost" onClick={() => copy(nextCall.text, 'Call copied')}>Copy</Button>
          </div>
        </section>
      )}
      <DivertBar fix={fix} extra={added} callsign={callsign} onSelect={(icao) => setToId(icao)} />

      {/* calls */}
      <div className="kb-tabs" role="tablist" aria-label="Phase">
        <button role="tab" aria-selected={tab === 'all'} className={tab === 'all' ? 'on' : ''} onClick={() => setTab('all')}>All phases</button>
        {(Object.keys(TAB_LABEL) as Tab[]).map((t) => <button key={t} role="tab" aria-selected={tab === t} className={`${tab === t ? 'on' : ''} ${activeTab === t ? 'live' : ''}`} onClick={() => setTab(t)}>{TAB_LABEL[t]}</button>)}
      </div>
      <div className="kb-calls">
        {shown.filter((c) => c.id !== nextCall?.id).map((c) => {
          const active = isActive(c, stage, prompt?.call.id);
          return <CallCard key={c.id} c={c} active={active} open={open[c.id] ?? active} onToggle={() => setOpen({ ...open, [c.id]: !(open[c.id] ?? active) })}
            onCopy={() => copy(c.text, 'Call copied')} onTune={() => c.freq && tune(c.freq, 1, c.to)} />;
        })}
      </div>

      </>)}
      {view === 'airports' && (<>
      {/* leg */}
      <details className="kb-card kb-drawer kb-legcard" open={legOpen} onToggle={(e) => setLegOpen((e.currentTarget as HTMLDetailsElement).open)}>
        <summary><strong>Flight leg</strong> <span className="fine mono">{from.icao} → {to.icao} · {callType} {tail}</span></summary>
        <div className="kb-leg">
          <label className="kb-legsel">From<select value={fromId} onChange={(e) => setFromId(e.target.value)}>
            {allApts.map((a) => <option key={a.icao} value={a.icao}>{a.icao} — {a.name}{a.custom ? ' (added)' : ''}</option>)}</select></label>
          <button className="kb-legswap" aria-label="Swap from and to" onClick={() => { setFromId(toId); setToId(fromId); }}>⇄</button>
          <label className="kb-legsel">To<select value={toId} onChange={(e) => setToId(e.target.value)}>
            {allApts.map((a) => <option key={a.icao} value={a.icao}>{a.icao} — {a.name}{a.custom ? ' (added)' : ''}</option>)}</select></label>
        </div>
        <div className="kb-row">
          <span className="kb-lbl">Call sign</span>
          <div className="segmented" role="group" aria-label="Call sign">{['Skyhawk', 'Cessna'].map((c) => <button key={c} className={callType === c ? 'on' : ''} onClick={() => setCallType(c)}>{c} {tail}</button>)}</div>
          <button className="link small" onClick={() => setShowCustom(!showCustom)}>{showCustom ? 'Close' : '+ Add airport'}</button>
        </div>
        {isAdmin && (
          <div className="kb-row">
            <label className="switch small"><input type="checkbox" checked={popups} onChange={(e) => setPopups(e.target.checked)} /> Pop up calls by distance</label>
            <label className="switch small"><input type="checkbox" checked={autoCom} onChange={(e) => setAutoCom(e.target.checked)} /> Auto-set COM by stage</label>
            {'Notification' in window && Notification.permission !== 'granted' && <button className="link small" onClick={askNotify}>Allow notifications</button>}
          </div>
        )}
      </details>
      {showCustom && <AddAirport added={added} builtIn={AIRPORTS.map((a) => a.icao)} onSave={(a) => { setAdded([...added.filter((x) => x.icao !== a.icao), a]); setToId(a.icao); }}
        onRemove={(icao) => { setAdded(added.filter((x) => x.icao !== icao)); if (toId === icao) setToId(AIRPORTS[1].icao); if (fromId === icao) setFromId(AIRPORTS[0].icao); }} />}

      <div className="kb-apttabs" role="tablist" aria-label="Airport">
        <button role="tab" aria-selected={aptTab === 'dep'} className={aptTab === 'dep' ? 'on' : ''} onClick={() => setAptTab('dep')}><span>Departure</span><strong className="mono">{from.icao}</strong><em>{from.name}</em></button>
        <button role="tab" aria-selected={aptTab === 'arr'} className={aptTab === 'arr' ? 'on' : ''} onClick={() => setAptTab('arr')}><span>Arrival</span><strong className="mono">{to.icao}</strong><em>{to.name}</em></button>
      </div>
      {aptTab === 'dep' ? (<>
      <AirportCard label="Departure" apt={from} rwy={rFrom} atis={atis[from.icao] ?? null} wx={wx.data[from.icao]} wxLoading={wx.loading} wxErr={wx.err} onWx={wx.refresh}
        onRwy={(id) => setRwys({ ...rwys, [from.icao]: id })} onFlip={() => flipSide(from, rFrom)}
        onAtis={(l) => setAtis({ ...atis, [from.icao]: l ?? '' })} onTune={tune} onCopy={copy} />
      </>) : (<>
      <AirportCard label="Arrival" apt={to} rwy={rTo} atis={atis[to.icao] ?? null} wx={wx.data[to.icao]} wxLoading={wx.loading} wxErr={wx.err} onWx={wx.refresh}
        onRwy={(id) => setRwys({ ...rwys, [to.icao]: id })} onFlip={() => flipSide(to, rTo)}
        onAtis={(l) => setAtis({ ...atis, [to.icao]: l ?? '' })} onTune={tune} onCopy={copy} />

      </>)}
      </>)}
      {view === 'weather' && (
        <WeatherView from={from} to={to} data={wx.data} loading={wx.loading} err={wx.err} onRefresh={wx.refresh}
          rwyId={(icao) => (icao === from.icao ? rFrom.id : rTo.id)} onRwy={(icao, id) => setRwys({ ...rwys, [icao]: id })} />
      )}
      {view === 'tools' && (<>
      <div className="kb-card kb-row"><span className="fine" style={{ flex: 1 }}>Start the leg over: clears call prompts and ATIS letters, reloads COM presets.</span><Button onClick={resetAll}>Reset leg</Button></div>
      <AircraftNumbers />
      <EngineFlow />
      <TodTool apt={to} fix={fix} nm={nTo?.nm ?? null} />
      <DensityAltitudeTool apt={from} metar={wx.data[from.icao]?.metar ?? null} />
      <BackupCard />

      </>)}
      <p className="fine kb-disclaimer">Reference only — not for navigation. Frequencies and runway data are from the FAA Chart Supplement effective Nov 26, 2026 and change every 56 days. Confirm with current charts and ATIS/AWOS. GPS altitude is not pressure altitude.</p>
    </div>
  );
}

/** The Kneeboard as its own tab (admins). */
export function KneeboardScreen() {
  return (
    <div className="screen kb-screen">
      <h1 className="sr-only">Kneeboard</h1>
      <Kneeboard />
    </div>
  );
}

function AirportCard({ label, apt, rwy, atis, wx, wxLoading, wxErr, onWx, onRwy, onFlip, onAtis, onTune, onCopy }: {
  label: string; apt: KbAirport; rwy: KbRunway; atis: string | null; wx?: WxEntry; wxLoading: boolean; wxErr: string; onWx: () => void;
  onRwy: (id: string) => void; onFlip: () => void; onAtis: (l: string | null) => void;
  onTune: (mhz: string, r: 1 | 2, label?: string) => void; onCopy: (t: string, what?: string) => void;
}) {
  const freqs: KbFreq[] = airportFreqs(apt);
  const [fsel, setFsel] = useStored<Record<string, number>>('freqTab', {});
  const fi = Math.min(fsel[apt.icao] ?? 0, Math.max(freqs.length - 1, 0));
  const f = freqs[fi];
  return (
    <details className="kb-card kb-drawer kb-apt" open>
      <summary>
        <strong>{apt.icao}</strong> <span className="fine">{apt.name} · {apt.elev.toLocaleString()}′ · TPA {apt.tpa.toLocaleString()}′ · {apt.towered ? 'Towered' : 'Non-towered'}</span>
      </summary>
      <RunwayBanner apt={apt} rwy={rwy} wx={wx} label={label} />
      {apt.towerHours && <p className="fine">{apt.towerHours}</p>}
      {f && (<div className="kb-ftabs-wrap">
        <div className="kb-ftabs" role="tablist" aria-label="Frequencies">
          {freqs.map((x, i) => (
            <button key={i} role="tab" aria-selected={i === fi} className={i === fi ? 'on' : ''} onClick={() => setFsel({ ...fsel, [apt.icao]: i })}>
              {x.label}
            </button>
          ))}
        </div>
        <div className="kb-fpanel">
          <div>
            <div className="kb-flabel">{f.label}{f.note && <span className="fine"> · {f.note}</span>}</div>
            <div className="kb-mhz mono">{f.mhz}</div>
          </div>
          <span className="kb-fbtns">
            <button onClick={() => onTune(f.mhz, 1, `${apt.icao} ${f.label}`)} aria-label={`Set ${f.mhz} as COM 1 standby`}>C1</button>
            <button onClick={() => onTune(f.mhz, 2, `${apt.icao} ${f.label}`)} aria-label={`Set ${f.mhz} as COM 2 standby`}>C2</button>
            <button onClick={() => onCopy(f.mhz, `${f.mhz} copied`)} aria-label={`Copy ${f.mhz}`}><Icon name="copy" size={18} /></button>
          </span>
        </div>
      </div>)}
      <div className="kb-row kb-rwyrow">
        <span className="kb-lbl">Runway</span>
        <div className="segmented kb-rwys" role="group" aria-label={`${label} runway`}>
          {apt.runways.filter((r) => r.id).map((r) => {
            const c = windComponents(wx?.metar?.wind ?? null, r, apt.magVar);
            const best = bestRunway(apt, wx?.metar?.wind ?? null) === r.id;
            return (
              <button key={r.id} className={rwy.id === r.id ? 'on' : ''} onClick={() => onRwy(r.id)} aria-label={`Runway ${r.id}${c ? `, headwind ${c.head}, crosswind ${Math.abs(c.cross)}` : ''}${best ? ', best for the wind' : ''}`}>
                <span>{r.id}{best && <span className="kb-best" aria-hidden="true">★</span>}</span>
                {c && (c.head !== 0 || c.cross !== 0) && <small className={c.head < 0 ? 'tail' : ''}>{c.head < 0 ? `T${-c.head}` : `H${c.head}`} X{Math.abs(c.cross)}</small>}
              </button>
            );
          })}
        </div>
        <button className={`kb-side ${rwy.pattern === 'R' ? 'right' : ''}`} onClick={onFlip} aria-label="Switch traffic pattern side">{rwy.pattern === 'L' ? 'Left traffic' : 'Right traffic'}</button>
        {apt.runways.find((x) => x.id === rwy.id)?.pattern !== rwy.pattern && <span className="kb-side-chg">Changed from published <button className="link small" onClick={onFlip}>Reset</button></span>}
        {rwy.note && <span className="kb-rwynote">{rwy.note}</span>}
      </div>
      <WxBlock entry={wx} loading={wxLoading} err={wxErr} onRefresh={onWx} aside={apt.towered ? (
        <select className="kb-atis-sel" aria-label={`${label} ATIS letter`} value={atis ?? ''} onChange={(e) => onAtis(e.target.value || null)}>
          <option value="">ATIS —</option>
          {ATIS_LETTERS.map((l) => <option key={l} value={l}>Info {l}</option>)}
        </select>) : undefined} />
      {apt.hazards.length > 0 && <ul className="kb-haz">{apt.hazards.map((h, i) => <li key={i} className={h.level}><Icon name="alert" size={18} /> {h.text}</li>)}</ul>}
    </details>
  );
}

function isActive(c: LegCall, stage: Stage | null, promptId?: string) {
  if (promptId) return c.id === promptId;
  if (!stage) return false;
  if (stage === 'depart') return c.id === 'takeoff';
  if (stage === 'enroute') return c.id === 'dff1';
  if (stage === 'arrival') return c.id === 'inbound';
  if (stage === 'pattern') return c.id === 'pattern' || c.id === 'base' || c.id === 'final';
  return c.id === 'clear';
}

function ComPill({ n, a, s, la, ls, onSwap, flip }: { n: 1 | 2; a: string; s: string; la?: string; ls?: string; onSwap: () => void; flip?: boolean }) {
  return (
    <button className={`kb-com ${flip ? 'flip' : ''}`} onClick={onSwap} aria-label={`COM ${n}: active ${a || 'none'} ${la ?? ''}, standby ${s || 'none'} ${ls ?? ''}. Tap to swap.`}>
      <span className="kb-com-n">COM{n} <span aria-hidden="true">⇄</span></span>
      <span className="kb-com-a mono">{a || '–––.–––'}{la && <small>{la}</small>}</span>
      <span className="kb-com-s mono">{s || '–––.–––'}{ls && <small>{ls}</small>}</span>
    </button>
  );
}

function CallCard({ c, active, open, onToggle, onCopy, onTune }: { c: LegCall; active?: boolean; open: boolean; onToggle: () => void; onCopy: () => void; onTune: () => void }) {
  return (
    <article className={`kb-call ${active ? 'active' : ''} ${open ? 'open' : ''}`} aria-current={active ? 'step' : undefined}>
      <button className="kb-call-head" onClick={onToggle} aria-expanded={open}>
        <h4>{active && <span className="kb-now">Now</span>}{c.title}</h4>
        <span className="kb-call-to">{c.airport} · {c.to}{c.freq ? <> · <span className="mono">{c.freq}</span></> : null}</span>
        <span className="kb-chev" aria-hidden="true">{open ? '▾' : '▸'}</span>
      </button>
      {open && (
        <>
          <p className="kb-script">{c.text}</p>
          {c.tip && <p className="fine">{c.tip}</p>}
          <div className="kb-call-btns">
            <button className="link small" onClick={onCopy}>Copy</button>
            {c.freq && <button className="link small" onClick={onTune}>{c.freq} → COM1 stby</button>}
            {canSpeak() && <button className="kb-speak" onClick={() => speak(c.text)} aria-label="Read this call aloud"><Icon name="speaker" size={18} /> Hear it</button>}
          </div>
        </>
      )}
    </article>
  );
}

function AddAirport({ added, builtIn, onSave, onRemove }: { added: KbAirport[]; builtIn: string[]; onSave: (a: KbAirport) => void; onRemove: (icao: string) => void }) {
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [apt, setApt] = useState<KbAirport | null>(null);
  const look = async () => {
    const id = code.trim().toUpperCase();
    if (!/^[A-Z0-9]{3,4}$/.test(id)) { setErr('Enter a 3- or 4-letter airport code, like KVIS.'); return; }
    if (builtIn.includes(id) || builtIn.includes('K' + id)) { setErr(`${id} is already in the list.`); return; }
    setBusy(true); setErr(''); setApt(null);
    try {
      const r = await fetch(`/api/airport?id=${encodeURIComponent(id)}`, { credentials: 'same-origin' });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || 'Could not get FAA data.');
      const a = faaToAirport(d.airport);
      if (!a) throw new Error('The FAA record could not be read.');
      setApt(a);
    } catch (e) { setErr(navigator.onLine ? (e as Error).message : 'You are offline. Try again with a connection.'); }
    finally { setBusy(false); }
  };
  const setRw = (i: number, pattern: 'L' | 'R') => apt && setApt({ ...apt, runways: apt.runways.map((r, j) => (j === i ? { ...r, pattern } : r)) });
  return (
    <section className="kb-card kb-addapt">
      <h3>Add airport</h3>
      <div className="kb-addapt-row">
        <input aria-label="Airport code" placeholder="e.g. KVIS" value={code} maxLength={4} autoCapitalize="characters" className="mono"
          onChange={(e) => { setCode(e.target.value.toUpperCase()); setErr(''); }} onKeyDown={(e) => { if (e.key === 'Enter') void look(); }} aria-describedby="addapt-err" />
        <Button size="md" onClick={() => void look()} disabled={busy}>{busy ? 'Looking up…' : 'Get FAA data'}</Button>
      </div>
      <p id="addapt-err" className="fine" aria-live="polite">{err}</p>
      {apt && (
        <div className="kb-addapt-prev">
          <p><strong className="mono">{apt.icao}</strong> {apt.name} · {apt.elev.toLocaleString()}′ · {apt.towered ? 'Towered' : 'Non-towered'} · var {apt.magVar}°{apt.magVar >= 0 ? 'E' : 'W'}</p>
          <label className="kb-addapt-tpa">Pattern altitude (ft MSL)<input inputMode="numeric" className="mono" value={apt.tpa} onChange={(e) => setApt({ ...apt, tpa: Number(e.target.value.replace(/\D/g, '')) || 0 })} /></label>
          <div className="kb-addapt-rwys">
            {apt.runways.map((r, i) => (
              <div key={r.id + i} className="kb-addapt-rwy">
                <strong>{r.id || '—'}</strong>{r.note && <span className="fine">{r.note}</span>}
                <div className="segmented" role="group" aria-label={`Runway ${r.id} traffic`}>
                  <button className={r.pattern === 'L' ? 'on' : ''} onClick={() => setRw(i, 'L')}>Left</button>
                  <button className={r.pattern === 'R' ? 'on' : ''} onClick={() => setRw(i, 'R')}>Right</button>
                </div>
              </div>
            ))}
          </div>
          <ul className="kb-addapt-freqs">
            {apt.wx.mhz && <li>{apt.wx.label} <span className="mono">{apt.wx.mhz}</span></li>}
            {apt.tower && <li>Tower <span className="mono">{apt.tower}</span></li>}
            {apt.ground && <li>Ground <span className="mono">{apt.ground}</span></li>}
            {apt.ctaf && <li>CTAF <span className="mono">{apt.ctaf}</span></li>}
            {apt.approach?.map((f, i) => <li key={'a' + i}>{f.label} <span className="mono">{f.mhz}</span></li>)}
            {apt.freqs?.map((f, i) => <li key={'f' + i}>{f.label} <span className="mono">{f.mhz}</span></li>)}
          </ul>
          <p className="fine">The FAA data has no traffic sides. Every runway starts as Left — check the Chart Supplement and switch any right-traffic runway before saving.</p>
          <Button size="md" variant="primary" onClick={() => { onSave(apt); setApt(null); setCode(''); }}>Save {apt.icao}</Button>
        </div>
      )}
      {added.length > 0 && (
        <div className="kb-addapt-list">
          <span className="kb-lbl">Added on this device</span>
          {added.map((a) => <span key={a.icao} className="kb-addapt-chip"><span className="mono">{a.icao}</span> {a.name} <button className="link small" onClick={() => onRemove(a.icao)} aria-label={`Remove ${a.icao}`}>Remove</button></span>)}
        </div>
      )}
    </section>
  );
}
