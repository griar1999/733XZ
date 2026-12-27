// Per-device storage for the kneeboard (never synced to the server).
import { useCallback, useEffect, useState } from 'react';

export const KB_PREFIX = 'planeshare.kb.';
const EVT = 'kb-store';
export function kbLoad<T>(key: string, fallback: T): T { try { const v = localStorage.getItem(KB_PREFIX + key); return v ? (JSON.parse(v) as T) : fallback; } catch { return fallback; } }
export function kbSave(key: string, v: unknown) { try { localStorage.setItem(KB_PREFIX + key, JSON.stringify(v)); window.dispatchEvent(new CustomEvent(EVT, { detail: key })); } catch { /* private mode */ } }
export function useStored<T>(key: string, fallback: T): [T, (v: T) => void] {
  const [v, setV] = useState<T>(() => kbLoad(key, fallback));
  useEffect(() => { // stay in step when another part of the page (or an import) changes it
    const f = (e: Event) => { const k = (e as CustomEvent).detail; if (k === key || k === '*') setV(kbLoad(key, fallback)); };
    window.addEventListener(EVT, f); return () => window.removeEventListener(EVT, f);
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  return [v, useCallback((n: T) => { setV(n); kbSave(key, n); }, [key])];
}

/** Everything the kneeboard keeps on this device, for backup. */
export function kbExport(): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  try { for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i)!; if (k.startsWith(KB_PREFIX)) out[k.slice(KB_PREFIX.length)] = JSON.parse(localStorage.getItem(k)!); } } catch { /* ignore */ }
  return out;
}
export function kbImport(data: unknown): number {
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('That file is not a kneeboard backup.');
  const d = (data as { kneeboard?: unknown }).kneeboard ?? data;
  if (!d || typeof d !== 'object') throw new Error('That file is not a kneeboard backup.');
  let n = 0;
  for (const [k, v] of Object.entries(d as Record<string, unknown>)) { if (/^[\w.:-]{1,40}$/.test(k)) { localStorage.setItem(KB_PREFIX + k, JSON.stringify(v)); n++; } }
  window.dispatchEvent(new CustomEvent(EVT, { detail: '*' }));
  return n;
}
