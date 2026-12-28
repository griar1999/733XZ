import React, { useEffect, useMemo, useState } from 'react';
import { useApp } from './context';
import { Button, Icon, Segmented } from './components';
import { addDays, dayOfWeek, fmtDate, fmtTime, localDayBounds, localToUtc, toLocalParts, tzAbbrev } from '../domain/time';
import { BLOCKING } from '../domain/rules';
import { pilotName } from './bookingViews';
import { statusLabel } from '../domain/rules';

type View = 'agenda' | 'week' | 'month';
export interface Ev { id: string; kind: 'booking' | 'mine' | 'maintenance' | 'canceled'; startUtc: string; endUtc: string; title: string; sub: string; bookingId?: string }

const DAY_START = 6, DAY_END = 22, PX = 0.8; // px per minute in week view

export function useEvents(showCanceled: boolean): Ev[] {
  const { db, me } = useApp();
  return useMemo(() => {
    const ev: Ev[] = [];
    for (const b of db.bookings) {
      const canceled = b.status === 'canceled' || b.status === 'no_show';
      if (canceled && !showCanceled) continue;
      ev.push({ id: b.id, bookingId: b.id, kind: canceled ? 'canceled' : b.pilotId === me.id ? 'mine' : 'booking', startUtc: b.startUtc, endUtc: b.endUtc,
        title: pilotName(db, b.pilotId) + (b.pilotId === me.id ? ' (you)' : ''), sub: `${statusLabel(b.status)}${b.destination ? ' · ' + b.destination : ''}` });
    }
    for (const m of db.maintenance) if (m.status !== 'canceled') ev.push({ id: m.id, kind: 'maintenance', startUtc: m.startUtc, endUtc: m.endUtc, title: m.title, sub: m.status === 'ended' ? 'Maintenance (ended)' : 'Maintenance' });
    return ev.sort((a, b) => Date.parse(a.startUtc) - Date.parse(b.startUtc));
  }, [db, me, showCanceled]);
}

export function eventsOnDay(ev: Ev[], date: string, tz: string) {
  const { start, end } = localDayBounds(date, tz);
  return ev.filter((e) => Date.parse(e.startUtc) < Date.parse(end) && Date.parse(e.endUtc) > Date.parse(start));
}

export function CalendarScreen() {
  const { db, tz, now, openModal } = useApp();
  const narrow = typeof window !== 'undefined' && window.matchMedia?.('(max-width: 720px)').matches;
  const [view, setView] = useState<View>(narrow ? 'agenda' : 'week');
  const [anchor, setAnchor] = useState(() => toLocalParts(now, tz).date);
  const [showCanceled, setShowCanceled] = useState(false);
  const [selDay, setSelDay] = useState<string | null>(null);
  const ev = useEvents(showCanceled);
  const today = toLocalParts(now, tz).date;
  const step = view === 'month' ? 0 : 7;
  const move = (dir: number) => {
    if (view === 'month') { const [y, m] = anchor.split('-').map(Number); const d = new Date(Date.UTC(y, m - 1 + dir, 1)); setAnchor(d.toISOString().slice(0, 10)); }
    else setAnchor(addDays(anchor, dir * step));
  };
  const book = (date: string, time: string, hours = 2) => {
    const s = localToUtc(date, time, tz);
    if (!s.ok) return openModal({ kind: 'booking' });
    openModal({ kind: 'booking', prefill: { startUtc: s.utc, endUtc: new Date(Date.parse(s.utc) + hours * 3600e3).toISOString() } });
  };
  const weekStart = anchor; // rolling 7 days starting at the anchor date
  const title = view === 'month' ? fmtDate(localToUtc(anchor.slice(0, 8) + '15', '12:00', tz).ok ? (localToUtc(anchor.slice(0, 8) + '15', '12:00', tz) as { utc: string }).utc : new Date().toISOString(), tz, { month: 'long', year: 'numeric' })
    : view === 'week' ? `7 days from ${fmtDate((localToUtc(weekStart, '12:00', tz) as { utc: string }).utc, tz, { month: 'short', day: 'numeric' })}`
    : `From ${fmtDate((localToUtc(anchor, '12:00', tz) as { utc: string }).utc, tz)}`;

  return (
    <div className="screen calendar">
      <div className="screen-head">
        <h1>Calendar</h1>
        <Button variant="primary" icon="plus" onClick={() => openModal({ kind: 'booking' })}>Book</Button>
      </div>
      <div className="toolbar">
        <Segmented label="Calendar view" value={view} onChange={(v) => { setView(v); setSelDay(null); }} options={[{ value: 'agenda', label: 'Days' }, { value: 'week', label: 'Week' }, { value: 'month', label: 'Month' }]} />
        <div className="nav-row">
          <button className="icon-btn" aria-label="Previous" onClick={() => move(-1)}><Icon name="back" /></button>
          <button className="link" onClick={() => setAnchor(today)}>Today</button>
          <button className="icon-btn" aria-label="Next" onClick={() => move(1)}><Icon name="chevron" /></button>
          <span className="cal-title">{title}</span>
        </div>
      </div>
      <div className="legend" aria-label="Legend">
        <span><i className="sw sw-booking" />Booked</span><span><i className="sw sw-mine" />My booking</span><span><i className="sw sw-maintenance" />Maintenance</span>
        <label className="switch small"><input type="checkbox" checked={showCanceled} onChange={(e) => setShowCanceled(e.target.checked)} /><i className="sw sw-canceled" />Show canceled</label>
      </div>

      {view === 'agenda' && <Agenda ev={ev} start={anchor} days={7} book={book} />}
      {view === 'week' && <Week ev={ev} start={weekStart} book={book} />}
      {view === 'month' && <Month ev={ev} anchor={anchor} selDay={selDay} setSelDay={setSelDay} book={book} />}
      <p className="footnote">{view === 'agenda' ? 'Tap an open part of a day to book it. ' : ''}Times are {tz === 'America/Los_Angeles' ? 'Pacific' : tz} ({tzAbbrev(now, tz)}). Open time means nobody has reserved it, not that the aircraft is airworthy.{db.settings.bufferMinutes ? ` ${db.settings.bufferMinutes}-minute turnaround between bookings.` : ''}</p>
    </div>
  );
}

function EventChip({ e, compact }: { e: Ev; compact?: boolean }) {
  const { tz, openModal } = useApp();
  const open = () => (e.bookingId ? openModal({ kind: 'bookingDetail', bookingId: e.bookingId }) : openModal({ kind: 'maintenanceDetail', id: e.id }));
  const label = `${e.kind === 'maintenance' ? 'Maintenance' : 'Booking'}: ${e.title}, ${fmtDate(e.startUtc, tz)} ${fmtTime(e.startUtc, tz)} to ${fmtDate(e.endUtc, tz)} ${fmtTime(e.endUtc, tz)}`;
  return (
    <button className={`ev ev-${e.kind} ${compact ? 'compact' : ''}`} onClick={open} aria-label={label}>
      <span className="ev-title">{e.title}</span>
      {!compact && <span className="ev-sub">{fmtTime(e.startUtc, tz)} – {fmtTime(e.endUtc, tz)} · {e.sub}</span>}
    </button>
  );
}

const shortTime = (iso: string, tz: string) => fmtTime(iso, tz).replace(':00', '').replace(' AM', 'a').replace(' PM', 'p');

/** One day as a bar from 6 AM to 10 PM: bookings and maintenance as blocks; tap a gap to book that hour. */
export function DayBar({ date, ev, book, labels = true }: { date: string; ev: Ev[]; book?: (d: string, t: string, h?: number) => void; labels?: boolean }) {
  const { tz, now, openModal } = useApp();
  const base = localToUtc(date, `${String(DAY_START).padStart(2, '0')}:00`, tz);
  const baseMs = base.ok ? Date.parse(base.utc) : 0;
  const span = (DAY_END - DAY_START) * 3600e3;
  const pct = (t: number) => Math.max(0, Math.min(100, ((t - baseMs) / span) * 100));
  const nowPct = now > baseMs && now < baseMs + span ? pct(now) : null;
  const pastPct = now >= baseMs + span ? 100 : nowPct ?? 0;
  const onGap = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!book) return;
    const r = e.currentTarget.getBoundingClientRect();
    const h = Math.floor(DAY_START + ((e.clientX - r.left) / r.width) * (DAY_END - DAY_START));
    const t = baseMs + (h - DAY_START) * 3600e3;
    if (t + 3600e3 <= now) return;
    book(date, `${String(h).padStart(2, '0')}:00`);
  };
  return (
    <div className="dbar-wrap">
      <div className="dbar" onClick={onGap} role={book ? 'button' : undefined} aria-label={book ? `Book on ${date}` : undefined} tabIndex={book ? 0 : undefined}
        onKeyDown={(e) => { if (book && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); book(date, '09:00'); } }}>
        {pastPct > 0 && <i className="dbar-past" style={{ width: `${pastPct}%` }} />}
        {ev.map((x) => {
          const l = pct(Date.parse(x.startUtc)), r = pct(Date.parse(x.endUtc));
          if (r <= l) return null;
          return <button key={x.id} className={`dbar-ev ev-${x.kind}`} style={{ left: `${l}%`, width: `${Math.max(2, r - l)}%` }}
            aria-label={`${x.title}, ${fmtTime(x.startUtc, tz)} to ${fmtTime(x.endUtc, tz)}`}
            onClick={(e) => { e.stopPropagation(); x.bookingId ? openModal({ kind: 'bookingDetail', bookingId: x.bookingId }) : openModal({ kind: 'maintenanceDetail', id: x.id }); }} />;
        })}
        {nowPct !== null && <i className="dbar-now" style={{ left: `${nowPct}%` }} />}
      </div>
      {labels && <div className="dbar-ticks" aria-hidden="true"><span>6a</span><span>10a</span><span>2p</span><span>6p</span><span>10p</span></div>}
    </div>
  );
}

export function daySummary(dayEv: Ev[], date: string, tz: string, now: number): string {
  const live = dayEv.filter((e) => e.kind !== 'canceled');
  if (!live.length) {
    const today = toLocalParts(now, tz).date;
    if (date === today) { const p = toLocalParts(now, tz); const h = +p.time.slice(0, 2); return h >= DAY_END - 1 ? 'Done for today' : `Open from ${h + 1 > 12 ? `${h + 1 - 12} pm` : h + 1 === 12 ? 'noon' : `${h + 1} am`}`; }
    return 'Open all day';
  }
  return live.map((e) => `${e.kind === 'maintenance' ? 'Maintenance' : e.kind === 'mine' ? 'You' : e.title.split(' ')[0]} ${shortTime(e.startUtc, tz)}–${shortTime(e.endUtc, tz)}`).join(' · ');
}

function Agenda({ ev, start, days, book }: { ev: Ev[]; start: string; days: number; book: (d: string, t: string, h?: number) => void }) {
  const { tz, now } = useApp();
  const today = toLocalParts(now, tz).date;
  return (
    <div className="dlist">
      {Array.from({ length: days }, (_, i) => addDays(start, i)).map((date) => {
        const dayEv = eventsOnDay(ev, date, tz);
        const label = fmtDate((localToUtc(date, '12:00', tz) as { utc: string }).utc, tz, { weekday: 'short', month: 'short', day: 'numeric' });
        return (
          <section key={date} className={`dday ${date === today ? 'today' : ''}`} aria-label={label}>
            <div className="dday-head"><strong>{label}{date === today && <span className="today-tag">Today</span>}</strong><span className="dday-sum">{daySummary(dayEv, date, tz, now)}</span></div>
            <DayBar date={date} ev={dayEv} book={date >= today ? book : undefined} labels={false} />
          </section>
        );
      })}
      <div className="dbar-ticks dlist-ticks" aria-hidden="true"><span>6a</span><span>10a</span><span>2p</span><span>6p</span><span>10p</span></div>
    </div>
  );
}

function Week({ ev, start, book }: { ev: Ev[]; start: string; book: (d: string, t: string, h?: number) => void }) {
  const { tz, now } = useApp();
  const days = Array.from({ length: 7 }, (_, i) => addDays(start, i));
  const hours = Array.from({ length: DAY_END - DAY_START }, (_, i) => DAY_START + i);
  const today = toLocalParts(now, tz).date;
  const [nowTick, setNowTick] = useState(0);
  useEffect(() => { const t = setInterval(() => setNowTick((x) => x + 1), 60000); return () => clearInterval(t); }, []);
  void nowTick;
  return (
    <div className="week-wrap">
      <div className="week" style={{ ['--rows' as string]: hours.length }}>
        <div className="wk-corner" />
        {days.map((d) => <div key={d} className={`wk-head ${d === today ? 'today' : ''}`}>{fmtDate((localToUtc(d, '12:00', tz) as { utc: string }).utc, tz, { weekday: 'short', day: 'numeric' })}</div>)}
        <div className="wk-hours">{hours.map((h) => <div key={h} className="wk-hour">{h === 12 ? '12 PM' : h > 12 ? `${h - 12} PM` : `${h} AM`}</div>)}</div>
        {days.map((d) => {
          const base = localToUtc(d, `${String(DAY_START).padStart(2, '0')}:00`, tz);
          const baseMs = base.ok ? Date.parse(base.utc) : 0;
          const endMs = baseMs + (DAY_END - DAY_START) * 3600e3;
          const dayEv = eventsOnDay(ev, d, tz).filter((e) => Date.parse(e.endUtc) > baseMs && Date.parse(e.startUtc) < endMs);
          return (
            <div key={d} className={`wk-col ${d === today ? 'today' : ''}`}>
              {hours.map((h) => {
                const t = `${String(h).padStart(2, '0')}:00`;
                const r = localToUtc(d, t, tz);
                const past = r.ok && Date.parse(r.utc) + 3600e3 <= now;
                return <button key={h} className="wk-slot" disabled={past || !r.ok} aria-label={past ? undefined : `Book ${d} at ${t}`} onClick={() => book(d, t)} tabIndex={past ? -1 : 0} />;
              })}
              {dayEv.map((e) => {
                const s = Math.max(Date.parse(e.startUtc), baseMs), en = Math.min(Date.parse(e.endUtc), endMs);
                const top = ((s - baseMs) / 60000) * PX, h = Math.max(18, ((en - s) / 60000) * PX);
                return <div key={e.id} className="wk-ev" style={{ top, height: h }}><EventChip e={e} compact={h < 40} /></div>;
              })}
              {d === today && now > baseMs && now < endMs && <div className="now-line" style={{ top: ((now - baseMs) / 60000) * PX }} aria-hidden="true" />}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function Month({ ev, anchor, selDay, setSelDay, book }: { ev: Ev[]; anchor: string; selDay: string | null; setSelDay: (d: string | null) => void; book: (d: string, t: string, h?: number) => void }) {
  const { tz, now } = useApp();
  const first = anchor.slice(0, 8) + '01';
  const gridStart = addDays(first, -dayOfWeek(first));
  const month = anchor.slice(0, 7);
  const today = toLocalParts(now, tz).date;
  const cells = Array.from({ length: 42 }, (_, i) => addDays(gridStart, i));
  const sel = selDay ? eventsOnDay(ev, selDay, tz) : [];
  return (
    <>
      <div className="month" role="grid" aria-label="Month">
        {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((d) => <div key={d} className="mo-dow" role="columnheader">{d}</div>)}
        {cells.map((d) => {
          const de = eventsOnDay(ev, d, tz);
          return (
            <button key={d} role="gridcell" className={`mo-cell ${d.slice(0, 7) !== month ? 'other' : ''} ${d === today ? 'today' : ''} ${d === selDay ? 'sel' : ''}`} onClick={() => setSelDay(d)}
              aria-label={`${d}, ${de.length} item${de.length === 1 ? '' : 's'}`}>
              <span className="mo-num">{+d.slice(8)}</span>
              <span className="mo-dots">{de.slice(0, 3).map((e) => <i key={e.id} className={`mo-chip ev-${e.kind}`}>{e.kind === 'maintenance' ? 'Mx' : e.title.split(' ')[0]}</i>)}{de.length > 3 && <i className="mo-more">+{de.length - 3}</i>}</span>
            </button>
          );
        })}
      </div>
      {selDay && (
        <div className="day-panel">
          <div className="section-head"><h2>{fmtDate((localToUtc(selDay, '12:00', tz) as { utc: string }).utc, tz, { weekday: 'long', month: 'long', day: 'numeric' })}</h2>
            {selDay >= today && <Button variant="primary" icon="plus" onClick={() => book(selDay, '09:00')}>Book this day</Button>}</div>
          {sel.length ? <div className="stack">{sel.map((e) => <EventChip key={e.id} e={e} />)}</div> : <p className="fine">Nothing scheduled.</p>}
        </div>
      )}
    </>
  );
}
