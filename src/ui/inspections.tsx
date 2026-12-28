import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useApp, useAction } from './context';
import { Banner, Button, Empty, Field, GatedButton, Icon, Pill, Section } from './components';
import { dueInfo, fmtDay, intervalLabel, inspectionViews, statusLabel, currentTach, isAnnual, hundredHourFor, type InspectionStatus, type InspectionView } from '../domain/inspections';
import { fmtHundredths, parseHundredths } from '../domain/decimal';
import { toLocalParts } from '../domain/time';
import type { Inspection, InspectionKind } from '../domain/types';
import { pilotName } from './bookingViews';
import { lastReadings } from '../domain/rules';

const tone = (s: InspectionStatus) => (s === 'overdue' ? 'danger' : s === 'soon' ? 'warn' : s === 'ok' ? 'ok' : 'muted') as 'danger' | 'warn' | 'ok' | 'muted';

export function useInspectionViews(): InspectionView[] {
  const { db, now, tz } = useApp();
  const today = toLocalParts(now, tz).date;
  return useMemo(() => inspectionViews(db, today), [db, today]);
}

const RANK: Record<InspectionStatus, number> = { overdue: 0, soon: 1, ok: 2, 'no-meter': 3, unset: 4 } as Record<InspectionStatus, number>;
/** Share of the interval still left (0 = due now). Lets date- and hour-based items sort together. */
function shareLeft(v: InspectionView): number {
  const { insp, due } = v;
  if (due.tachLeft !== null) return due.tachLeft / Math.max(1, insp.interval * 100);
  if (due.daysLeft !== null) { const d = insp.kind === 'months' ? insp.interval * 30.4 : insp.kind === 'days' ? insp.interval : 365; return due.daysLeft / Math.max(1, d); }
  return 9;
}
/** Overdue first, then due soon, then the rest by how much of the interval is left. */
export function sortViews(v: InspectionView[]): InspectionView[] {
  return [...v].sort((a, b) => (RANK[a.due.status] ?? 5) - (RANK[b.due.status] ?? 5) || shareLeft(a) - shareLeft(b));
}
export function leftText(v: InspectionView): string {
  const { due } = v;
  if (due.status === 'unset') return 'Not set up';
  if (due.status === 'no-meter') return 'No tach yet';
  if (due.tachLeft !== null) return due.tachLeft <= 0 ? `${fmtHundredths(-due.tachLeft)} h overdue` : `${fmtHundredths(due.tachLeft)} h left`;
  if (due.daysLeft !== null) {
    if (due.daysLeft < 0) return `${-due.daysLeft} day${due.daysLeft === -1 ? '' : 's'} overdue`;
    if (due.daysLeft <= 60) return `${due.daysLeft} day${due.daysLeft === 1 ? '' : 's'} left`;
    return due.nextDate ? fmtDay(due.nextDate) : '';
  }
  return '';
}

/** Compact list for Home: anything overdue, due soon, or not set yet. */
export function InspectionsSummary() {
  const { setTab, setMore, me } = useApp();
  const isAdmin = me.role === 'admin';
  const views = useInspectionViews();
  const attention = views.filter((v) => v.due.status === 'overdue' || v.due.status === 'soon');
  const unset = views.filter((v) => v.due.status === 'unset').length;
  const open = () => { setTab('more'); setMore('inspections'); };
  // Pilots don't see setup prompts; with nothing entered yet there's nothing useful to show them.
  if (!isAdmin && attention.length === 0 && unset === views.length) return null;
  return (
    <Section title="Inspections" action={<button className="link" onClick={open}>All inspections</button>}>
      {attention.length === 0 && unset === 0 && <p className="insp-allgood"><Icon name="check" size={18} /> All inspections current.</p>}
      {attention.length === 0 && unset > 0 && !isAdmin && <p className="insp-allgood"><Icon name="check" size={18} /> Nothing due soon.</p>}
      {attention.length > 0 && (
        <ul className="list">
          {attention.map(({ insp, due }) => (
            <li key={insp.id}><button className="row-btn" onClick={open}>
              <span><strong>{insp.name}</strong><span className="fine block">{due.summary}</span></span>
              <Pill tone={tone(due.status)}>{statusLabel(due.status)}</Pill>
            </button></li>
          ))}
        </ul>
      )}
      {unset > 0 && isAdmin && <p className="fine">{unset} inspection{unset > 1 ? 's' : ''} not set up yet. <button className="link" onClick={open}>Enter last dates</button></p>}
    </Section>
  );
}

export function InspectionsScreen() {
  const { me } = useApp();
  const views = useInspectionViews();
  const isAdmin = me.role === 'admin';
  const [adding, setAdding] = useState(false);
  const counts = { overdue: views.filter((v) => v.due.status === 'overdue').length, soon: views.filter((v) => v.due.status === 'soon').length };
  return (
    <>
      {counts.overdue > 0 && <Banner tone="danger" title={`${counts.overdue} inspection${counts.overdue > 1 ? 's' : ''} overdue`}>Check with an admin before flying.</Banner>}
      {counts.overdue === 0 && counts.soon > 0 && <Banner tone="warn" title={`${counts.soon} inspection${counts.soon > 1 ? 's' : ''} due soon`} />}
      <div className="insp-list">{sortViews(views).map((v) => <InspectionCard key={v.insp.id} v={v} />)}</div>
      {views.length === 0 && <Empty title="No inspections turned on" />}
      {isAdmin && (adding ? <AddInspection done={() => setAdding(false)} /> : <Button icon="plus" onClick={() => setAdding(true)}>Add inspection</Button>)}
      {isAdmin && <TurnedOff />}
      <p className="footnote">Tracking only. The aircraft logbooks are the official record, and the pilot in command decides airworthiness.</p>
    </>
  );
}

function InspectionCard({ v }: { v: InspectionView }) {
  const { db, me, tz, offline } = useApp();
  const { insp, due } = v;
  const [settings, setSettings] = useState(false);
  const [completing, setCompleting] = useState(false);
  const isAdmin = me.role === 'admin';
  const canRecord = (isAdmin || insp.pilotsCanRecord) && !offline;
  const last = insp.lastDate ? `${fmtDay(insp.lastDate)}${insp.kind === 'tach' && insp.lastTach !== null ? ` · tach ${fmtHundredths(insp.lastTach)}` : ''}` : canRecord ? 'Tap to enter' : 'Not entered';
  const next = due.status === 'unset' ? '—' : due.status === 'no-meter' ? due.summary : due.nextDate ? fmtDay(due.nextDate) : due.nextTach !== null ? `Tach ${fmtHundredths(due.nextTach)}` : '—';
  const left = due.daysLeft !== null ? (due.daysLeft < 0 ? `${-due.daysLeft} day${due.daysLeft === -1 ? '' : 's'} overdue` : `${due.daysLeft} day${due.daysLeft === 1 ? '' : 's'} left`)
    : due.tachLeft !== null ? (due.tachLeft <= 0 ? `${fmtHundredths(-due.tachLeft)} h overdue` : `${fmtHundredths(due.tachLeft)} h left`) : '';
  const overridden = insp.nextDate != null || insp.nextTach != null;
  const [open, setOpen] = useState(false);
  const resetBy = insp.kind === 'tach' && /\b100\b/.test(insp.name) && db.inspections.some((i) => i.active && isAnnual(i)) ? 'The annual also resets this.' : '';
  if (!open) return (
    <button className={`insp-row st-${due.status}`} onClick={() => setOpen(true)} aria-expanded="false">
      <i className="insp-dot" aria-hidden="true" />
      <span className="insp-row-name">{insp.name.replace(' Inspection', '')}</span>
      <span className="insp-row-left">{due.status === 'unset' && canRecord ? 'Tap to set up' : leftText(v)}</span>
      <Icon name="chevron" size={18} />
    </button>
  );
  return (
    <div className={`insp-card st-${due.status}`}>
      <div className="insp-head insp-head-tap" onClick={(e) => { if ((e.target as HTMLElement).closest('button')) return; setOpen(false); }}>
        <div><p className="insp-name">{insp.name}</p><p className="fine">{intervalLabel(insp.kind, insp.interval)}{resetBy ? ` · ${resetBy}` : ''}</p></div>
        <div className="insp-head-right">
          <Pill tone={tone(due.status)}>{statusLabel(due.status)}</Pill>
          {isAdmin && <button type="button" className="icon-btn" aria-label={`Settings for ${insp.name}`} aria-expanded={settings} onClick={() => setSettings((x) => !x)}>⋯</button>}
          <button type="button" className="icon-btn" aria-label="Close" onClick={() => setOpen(false)}>✕</button>
        </div>
      </div>
      <dl className="insp-kv">
        <InlineBox label="Last" canEdit={canRecord} display={last} empty={!insp.lastDate} editor={(close) => <LastEditor insp={insp} close={close} />} />
        <InlineBox label="Next" canEdit={isAdmin && !offline && due.status !== 'no-meter'} display={<>{next}{left && <span className={`insp-left ${due.status}`}>{left}</span>}{overridden && <span className="insp-set fine">Set by admin</span>}</>}
          editor={(close) => <NextEditor insp={insp} due={due} close={close} />} />
      </dl>
      {completing
        ? <CompleteForm insp={insp} done={() => setCompleting(false)} />
        : canRecord && <Button variant={due.status === 'overdue' || due.status === 'soon' ? 'primary' : 'secondary'} icon="check" onClick={() => setCompleting(true)}>Complete</Button>}
      {settings && <EditForm insp={insp} done={() => setSettings(false)} />}
      {insp.history.length > 0 && (
        <details className="history">
          <summary>History ({insp.history.length})</summary>
          <ul>{insp.history.map((h, i) => <li key={i}><strong>{fmtDay(h.date)}</strong>{h.tach !== null ? ` · tach ${fmtHundredths(h.tach)}` : ''}{h.hobbs != null ? ` · Hobbs ${fmtHundredths(h.hobbs)}` : ''} · {pilotName(db, h.by)}{h.notes ? ` — ${h.notes}` : ''}<span className="fine"> (recorded {new Date(h.at).toLocaleDateString('en-US', { timeZone: tz, month: 'short', day: 'numeric' })})</span></li>)}</ul>
        </details>
      )}
    </div>
  );
}

/**
 * A Last/Next box that turns into inputs when tapped and saves when you tap anywhere outside it.
 * The editor gets `close`, and registers its save via the returned ref so tapping away can call it.
 */
type Saver = { save: () => Promise<boolean>; cancel: () => void };
function InlineBox({ label, display, canEdit, empty, editor }: { label: string; display: React.ReactNode; canEdit: boolean; empty?: boolean; editor: (close: () => void, reg: (s: Saver) => void) => React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const saver = useRef<Saver | null>(null);
  const busy = useRef(false);
  const close = () => { saver.current = null; setOpen(false); };
  useEffect(() => {
    if (!open) return;
    const away = async (e: Event) => {
      if (box.current && box.current.contains(e.target as Node)) return;
      if (busy.current || !saver.current) return;
      busy.current = true;
      try { if (await saver.current.save()) close(); } finally { busy.current = false; }
    };
    document.addEventListener('pointerdown', away, true);
    return () => document.removeEventListener('pointerdown', away, true);
  }, [open]);
  const onKey = async (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') { saver.current?.cancel(); close(); }
    if (e.key === 'Enter' && saver.current && !busy.current) { e.preventDefault(); busy.current = true; try { if (await saver.current.save()) close(); } finally { busy.current = false; } }
  };
  if (!canEdit) return <div><dt>{label}</dt><dd>{display}</dd></div>;
  return (
    <div ref={box} className={`insp-box ${open ? 'editing' : 'tappable'} ${empty && !open ? 'is-empty' : ''}`}
      role={open ? undefined : 'button'} tabIndex={open ? undefined : 0} aria-label={open ? undefined : `Change ${label.toLowerCase()}`}
      onClick={() => { if (!open) setOpen(true); }} onKeyDown={(e) => { if (!open && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); setOpen(true); } else if (open) void onKey(e); }}>
      <dt>{label}{!open && <span className="insp-pencil" aria-hidden="true">✎</span>}</dt>
      <dd>{open ? <EditorHost render={editor} close={close} reg={(sv) => { saver.current = sv; }} /> : display}</dd>
    </div>
  );
}
function EditorHost({ render, close, reg }: { render: (close: () => void, reg: (s: Saver) => void) => React.ReactNode; close: () => void; reg: (s: Saver) => void }) {
  return <RegContext.Provider value={reg}>{render(close, reg)}</RegContext.Provider>;
}

// The editors register their save function with the box through this context-free hook.
const RegContext = React.createContext<(s: Saver) => void>(() => {});

function LastEditor({ insp, close }: { insp: Inspection; close: () => void }) {
  const { api, db, me, tz, now, toast } = useApp();
  const reg = React.useContext(RegContext);
  const today = toLocalParts(now, tz).date;
  const cur = currentTach(db);
  const h100 = isAnnual(insp) ? hundredHourFor(db) : null;
  const tachKind = insp.kind === 'tach' || !!h100;
  const [date, setDate] = useState(insp.lastDate ?? today);
  const [tach, setTach] = useState(insp.lastTach !== null ? fmtHundredths(insp.lastTach) : tachKind && cur !== null ? fmtHundredths(cur) : '');
  const [err, setErr] = useState('');
  const state = useRef({ date, tach }); state.current = { date, tach };
  useEffect(() => {
    reg({
      cancel: () => {},
      save: async () => {
        const { date: d, tach: t } = state.current;
        let tv: number | null = null;
        if (t.trim()) { const r = parseHundredths(t, 'Tach'); if (!r.ok) { setErr(r.error); return false; } tv = r.value; }
        if (!d) { setErr('Enter the date it was done.'); return false; }
        if (tachKind && tv === null) { setErr('Enter the tach reading when it was done.'); return false; }
        const same = d === insp.lastDate && (!tachKind || tv === insp.lastTach);
        if (same) return true; // nothing changed
        // later than what's on file = a new one done (kept in history); earlier = an admin correcting a mistake
        const forward = !insp.lastDate || (d >= insp.lastDate && (!tachKind || insp.lastTach === null || (tv ?? 0) >= insp.lastTach));
        try {
          if (forward) await api.recordInspection(me.id, insp.id, { date: d, tach: tv, notes: '' });
          else if (me.role === 'admin') await api.updateInspection(me.id, insp.id, { lastDate: d, lastTach: tachKind ? tv : insp.lastTach });
          else { setErr(`That's earlier than the last one recorded. Ask an admin to correct it.`); return false; }
          toast(`${insp.name} saved`);
          return true;
        } catch (e) { setErr((e as Error).message); return false; }
      },
    });
  }); // re-register each render so save sees fresh props
  return (
    <div className="insp-edit">
      <input type="date" aria-label="Date done" value={date} max={today} onChange={(e) => { setDate(e.target.value); setErr(''); }} autoFocus={!tachKind} />
      {tachKind && <input className="mono" inputMode="decimal" aria-label="Tach at inspection" placeholder="Tach" value={tach} onChange={(e) => { setTach(e.target.value); setErr(''); }} autoFocus />}
      {tachKind && cur !== null && <span className="fine">Flight log tach: {fmtHundredths(cur)}</span>}
      {err ? <span className="field-error">{err} <button type="button" className="link small" onClick={(e) => { e.stopPropagation(); close(); }}>Undo</button></span> : <span className="fine">Tap outside to save</span>}
    </div>
  );
}

function NextEditor({ insp, due, close }: { insp: Inspection; due: InspectionView['due']; close: () => void }) {
  const { api, me, toast } = useApp();
  const reg = React.useContext(RegContext);
  const tachKind = insp.kind === 'tach';
  const [val, setVal] = useState(tachKind ? (due.nextTach !== null ? fmtHundredths(due.nextTach) : '') : (due.nextDate ?? ''));
  const [err, setErr] = useState('');
  const state = useRef(val); state.current = val;
  const overridden = insp.nextDate != null || insp.nextTach != null;
  useEffect(() => {
    reg({
      cancel: () => {},
      save: async () => {
        const v = state.current.trim();
        try {
          if (tachKind) {
            let tv: number | null = null;
            if (v) { const r = parseHundredths(v, 'Next tach'); if (!r.ok) { setErr(r.error); return false; } tv = r.value; }
            if (tv === due.nextTach || (tv === null && !overridden)) return true;
            await api.updateInspection(me.id, insp.id, { nextTach: tv });
          } else {
            if ((v || null) === due.nextDate || (!v && !overridden)) return true;
            await api.updateInspection(me.id, insp.id, { nextDate: v || null });
          }
          toast(v ? `${insp.name}: next due updated` : `${insp.name}: back to the normal interval`);
          return true;
        } catch (e) { setErr((e as Error).message); return false; }
      },
    });
  });
  return (
    <div className="insp-edit">
      {tachKind
        ? <input className="mono" inputMode="decimal" aria-label="Next due tach" placeholder="Tach" value={val} onChange={(e) => { setVal(e.target.value); setErr(''); }} autoFocus />
        : <input type="date" aria-label="Next due date" value={val} onChange={(e) => { setVal(e.target.value); setErr(''); }} />}
      {overridden && <button type="button" className="link small" onClick={(e) => { e.stopPropagation(); setVal(''); }}>Use normal interval</button>}
      {err ? <span className="field-error">{err} <button type="button" className="link small" onClick={(e) => { e.stopPropagation(); close(); }}>Undo</button></span> : <span className="fine">Tap outside to save</span>}
    </div>
  );
}

/** "Complete": done today (or another date), asks for the Hobbs/tach reading, and moves it to the next due point. */
function CompleteForm({ insp, done }: { insp: Inspection; done: () => void }) {
  const { api, db, me, tz, now, toast } = useApp();
  const s = db.settings;
  const today = toLocalParts(now, tz).date;
  const last = lastReadings(db.flights);
  const h100 = isAnnual(insp) ? hundredHourFor(db) : null;
  const tachKind = insp.kind === 'tach' || !!h100;
  const [date, setDate] = useState(today);
  const [hobbs, setHobbs] = useState(s.hobbsEnabled && last.hobbs !== null ? fmtHundredths(last.hobbs) : '');
  const [tach, setTach] = useState(s.tachEnabled && last.tach !== null ? fmtHundredths(last.tach) : '');
  const [err, setErr] = useState('');
  const parse = (v: string, label: string) => { if (!v.trim()) return { ok: true as const, value: null }; const r = parseHundredths(v, label); return r.ok ? { ok: true as const, value: r.value } : { ok: false as const, error: r.error }; };
  const h = parse(hobbs, 'Hobbs'), t = parse(tach, 'Tach');
  // what "next due" becomes after this
  const preview = (() => {
    if (!date || !t.ok) return null;
    const d = dueInfo({ ...insp, lastDate: date, lastTach: tachKind ? t.value : insp.lastTach, nextDate: null, nextTach: null }, null, today, s.tachEnabled);
    return d.nextDate ? fmtDay(d.nextDate) : d.nextTach !== null ? `tach ${fmtHundredths(d.nextTach)}` : null;
  })();
  const act = useAction(async () => {
    if (!h.ok) throw new Error(h.error);
    if (!t.ok) throw new Error(t.error);
    if (tachKind && t.value === null) throw new Error(h100 ? 'Enter the tach reading — the annual also resets the 100-hour.' : 'Enter the tach reading when it was done.');
    if (h.value === null && t.value === null) throw new Error(`Enter the ${s.hobbsEnabled && s.tachEnabled ? 'Hobbs or tach' : s.tachEnabled ? 'tach' : 'Hobbs'} reading when it was done.`);
    return api.recordInspection(me.id, insp.id, { date, tach: t.value, hobbs: h.value, notes: '' });
  });
  return (
    <form className="form confirm-box" onSubmit={async (e) => { e.preventDefault(); setErr(''); const r = await act.run(); if (r) { toast(`${insp.name} completed${preview ? ` · next due ${preview}` : ''}`); done(); } }}>
      <p className="confirm-title">Complete {insp.name}</p>
      <Field id={`co-d-${insp.id}`} label="Date done"><input type="date" value={date} max={today} onChange={(e) => setDate(e.target.value)} /></Field>
      <div className="grid2">
        {s.hobbsEnabled && <Field id={`co-h-${insp.id}`} label="Hobbs" hint={last.hobbs !== null ? `Flight log: ${fmtHundredths(last.hobbs)}` : undefined}><input className="mono" inputMode="decimal" value={hobbs} onChange={(e) => setHobbs(e.target.value)} /></Field>}
        {s.tachEnabled && <Field id={`co-t-${insp.id}`} label={tachKind ? 'Tach (required)' : 'Tach'} hint={[h100 ? `Also resets the ${h100.name}` : '', last.tach !== null ? `Flight log: ${fmtHundredths(last.tach)}` : ''].filter(Boolean).join(' · ') || undefined}><input className="mono" inputMode="decimal" value={tach} onChange={(e) => setTach(e.target.value)} /></Field>}
      </div>
      {preview && <p className="fine">Next due: <strong>{preview}</strong></p>}
      {(act.error || err) && <Banner tone="danger" title={act.error?.message ?? err} />}
      <div className="btn-row"><Button type="button" variant="ghost" onClick={done}>Cancel</Button><Button type="submit" variant="primary" icon="check" pending={act.pending}>Mark complete</Button></div>
    </form>
  );
}

const KIND_LABEL: Record<InspectionKind, string> = { tach: 'Tach hours', months: 'Calendar months', days: 'Days', yearEnd: 'Dec 31 each year' };

function EditForm({ insp, done }: { insp: Inspection; done: () => void }) {
  const { api, me, toast } = useApp();
  const [name, setName] = useState(insp.name);
  const [kind, setKind] = useState<InspectionKind>(insp.kind);
  const [interval, setInterval] = useState(String(insp.interval));
  const [pilots, setPilots] = useState(insp.pilotsCanRecord);
  const [off, setOff] = useState(false);
  const act = useAction(() => api.updateInspection(me.id, insp.id, { name, kind, interval: Number(interval), pilotsCanRecord: pilots }));
  const turnOff = useAction(() => api.updateInspection(me.id, insp.id, { active: false }));
  const fe = act.error?.details.fieldErrors ?? {};
  return (
    <form className="form confirm-box" onSubmit={async (e) => { e.preventDefault(); const r = await act.run(); if (r) { toast('Inspection updated'); done(); } }}>
      <p className="confirm-title">{insp.name} settings</p>
      <Field id={`ei-n-${insp.id}`} label="Name" error={fe.name}><input value={name} onChange={(e) => setName(e.target.value)} /></Field>
      <div className="grid2">
        <Field id={`ei-k-${insp.id}`} label="Based on"><select value={kind} onChange={(e) => setKind(e.target.value as InspectionKind)}>{(Object.keys(KIND_LABEL) as InspectionKind[]).map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}</select></Field>
        {kind !== 'yearEnd' && <Field id={`ei-i-${insp.id}`} label="Every" error={fe.interval}><input type="number" min={1} value={interval} onChange={(e) => setInterval(e.target.value)} /></Field>}
      </div>
      <label className="check-row"><input type="checkbox" checked={pilots} onChange={(e) => setPilots(e.target.checked)} /><span><strong>Pilots can record this</strong><br /><span className="fine">For checks a pilot does, like the VOR check.</span></span></label>
      {act.error && !act.error.details.fieldErrors && <Banner tone="danger" title={act.error.message} />}
      <div className="btn-row"><Button type="button" variant="ghost" onClick={done}>Cancel</Button><Button type="submit" variant="primary" pending={act.pending}>Save</Button></div>
      {!off ? <button type="button" className="link small" onClick={() => setOff(true)}>Turn this inspection off…</button> : (
        <div className="btn-row"><span className="fine">Stop tracking {insp.name}? History is kept.</span><Button type="button" variant="danger" pending={turnOff.pending} onClick={async () => { const r = await turnOff.run(); if (r) { toast(`${insp.name} turned off`); done(); } }}>Turn off</Button></div>
      )}
    </form>
  );
}

function AddInspection({ done }: { done: () => void }) {
  const { api, me, toast } = useApp();
  const [name, setName] = useState('');
  const [kind, setKind] = useState<InspectionKind>('months');
  const [interval, setInterval] = useState('12');
  const [pilots, setPilots] = useState(false);
  const act = useAction(() => api.addInspection(me.id, { name, kind, interval: Number(interval), pilotsCanRecord: pilots }));
  const fe = act.error?.details.fieldErrors ?? {};
  return (
    <form className="form confirm-box" onSubmit={async (e) => { e.preventDefault(); const r = await act.run(); if (r) { toast(`${r.name} added`); done(); } }}>
      <p className="confirm-title">Add inspection</p>
      <Field id="ai-n" label="Name" error={fe.name}><input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Oil change" /></Field>
      <div className="grid2">
        <Field id="ai-k" label="Based on"><select value={kind} onChange={(e) => setKind(e.target.value as InspectionKind)}>{(Object.keys(KIND_LABEL) as InspectionKind[]).map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}</select></Field>
        {kind !== 'yearEnd' && <Field id="ai-i" label="Every" error={fe.interval}><input type="number" min={1} value={interval} onChange={(e) => setInterval(e.target.value)} /></Field>}
      </div>
      <label className="check-row"><input type="checkbox" checked={pilots} onChange={(e) => setPilots(e.target.checked)} /><span><strong>Pilots can record this</strong></span></label>
      {act.error && !act.error.details.fieldErrors && <Banner tone="danger" title={act.error.message} />}
      <div className="btn-row"><Button type="button" variant="ghost" onClick={done}>Cancel</Button><Button type="submit" variant="primary" pending={act.pending}>Add</Button></div>
    </form>
  );
}

function TurnedOff() {
  const { api, db, me, toast } = useApp();
  const off = (db.inspections ?? []).filter((i) => !i.active);
  const on = useAction((id: string) => api.updateInspection(me.id, id, { active: true }));
  if (!off.length) return null;
  return (
    <details className="history">
      <summary>Turned off ({off.length})</summary>
      <ul className="plain">{off.map((i) => <li key={i.id} className="btn-row"><span>{i.name}</span><Button pending={on.pending} onClick={async () => { const r = await on.run(i.id); if (r) toast(`${i.name} turned back on`); }}>Turn on</Button></li>)}</ul>
    </details>
  );
}

/** Overdue inspections, for warnings at check-out. */
export function OverdueInspectionsNote() {
  const views = useInspectionViews();
  const over = views.filter((v) => v.due.status === 'overdue');
  if (!over.length) return null;
  return <Banner tone="danger" title={`Overdue: ${over.map((v) => v.insp.name).join(', ')}`}>Check with an admin before flying. 733XZ doesn't decide airworthiness.</Banner>;
}
