// Live METAR/TAF for the kneeboard, refreshed every 10 minutes and kept on the device for offline use.
import React, { useCallback, useEffect, useState } from 'react';
import { kbLoad, kbSave } from './kbStore';
import { ageMin, parseMetar, splitReports, tafLines, windText, type Metar } from '../domain/wx';

export interface WxEntry { metar: Metar | null; taf: string[]; fetchedAt: string }
type Store = Record<string, { metar: string; taf: string; fetchedAt: string }>;
const REFRESH_MS = 10 * 60e3;

export function useWx(ids: string[]) {
  const key = ids.filter((i) => /^[A-Z0-9]{4}$/.test(i)).sort().join(',');
  const [store, setStore] = useState<Store>(() => kbLoad<Store>('wx', {}));
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState('');
  const refresh = useCallback(async () => {
    if (!key) return;
    setLoading(true); setErr('');
    try {
      const r = await fetch(`/api/wx?ids=${key}`, { credentials: 'same-origin' });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || 'Weather is not available right now.');
      const m = splitReports(d.metar || '', 'metar'), t = splitReports(d.taf || '', 'taf');
      const next = { ...kbLoad<Store>('wx', {}) };
      for (const id of key.split(',')) next[id] = { metar: m[id] ?? '', taf: t[id] ?? '', fetchedAt: d.fetchedAt };
      kbSave('wx', next); setStore(next);
    } catch (e) { setErr(navigator.onLine ? (e as Error).message : 'Offline — showing the last weather saved on this device.'); }
    finally { setLoading(false); }
  }, [key]);
  useEffect(() => {
    void refresh();
    const id = setInterval(() => { if (document.visibilityState === 'visible') void refresh(); }, REFRESH_MS);
    const vis = () => { if (document.visibilityState === 'visible') { const f = Math.min(...key.split(',').map((k) => Date.parse(kbLoad<Store>('wx', {})[k]?.fetchedAt ?? '0'))); if (Date.now() - f > REFRESH_MS) void refresh(); } };
    document.addEventListener('visibilitychange', vis);
    return () => { clearInterval(id); document.removeEventListener('visibilitychange', vis); };
  }, [refresh, key]);
  const data: Record<string, WxEntry> = {};
  for (const [id, v] of Object.entries(store)) data[id] = { metar: v.metar ? parseMetar(v.metar) : null, taf: v.taf ? tafLines(v.taf) : [], fetchedAt: v.fetchedAt };
  return { data, loading, err, refresh };
}

export function metarSummary(m: Metar): string {
  return [
    `Wind ${windText(m.wind)}`,
    m.visText ? `Vis ${m.visText}` : '',
    m.wx || '',
    m.clouds || '',
    m.tempC !== null ? `${m.tempC}°/${m.dewC ?? '–'}°C` : '',
    m.altim !== null ? `A${m.altim.toFixed(2)}` : '',
  ].filter(Boolean).join(' · ');
}

export function WxBlock({ entry, loading, err, onRefresh, aside }: { entry: WxEntry | undefined; loading: boolean; err: string; onRefresh: () => void; aside?: React.ReactNode }) {
  const [raw, setRaw] = useState(false);
  const m = entry?.metar ?? null;
  const age = ageMin(m?.time ?? null);
  return (
    <div className="kb-wx">
      <div className="kb-wx-head">
        {m?.cat && <span className={`kb-cat cat-${m.cat}`}>{m.cat}</span>}
        <strong>METAR</strong>
        {age !== null && <span className={`kb-wx-age ${age > 75 ? 'old' : ''}`}>{age < 60 ? `${age} min ago` : `${Math.floor(age / 60)} h ${age % 60} min ago`}</span>}
        {aside && !m && <span className="kb-wx-aside">{aside}</span>}
        <button className="link small" onClick={onRefresh} disabled={loading}>{loading ? 'Updating…' : 'Refresh'}</button>
      </div>
      {m ? (
        <>
          <div className="kb-wx-sumrow kb-wx-sum">{metarSummary(m).split(' · ').map((t, i, a) => <span key={i}>{t}{i < a.length - 1 ? ' ·' : ''}</span>)}{aside && <span className="kb-wx-atis">{aside}</span>}</div>
          {raw && <p className="kb-wx-raw mono">{m.raw}</p>}
          {entry!.taf.length > 0 && (
            <details className="kb-taf">
              <summary>TAF</summary>
              {entry!.taf.map((l, i) => <p key={i} className="mono">{l}</p>)}
            </details>
          )}
          <button className="link small" onClick={() => setRaw(!raw)}>{raw ? 'Hide raw' : 'Show raw METAR'}</button>
        </>
      ) : <p className="fine">{loading ? 'Getting weather…' : err || 'No METAR from this field right now — listen to the AWOS/ATIS.'}</p>}
      {m && err && <p className="fine">{err}</p>}
    </div>
  );
}
