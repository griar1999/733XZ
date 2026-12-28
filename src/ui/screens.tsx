import { noteLines, noteTitle } from '../domain/pilotNotes';
import React, { useMemo, useState } from 'react';
import { useApp, useAction } from './context';
import { Avatar, Banner, Button, Empty, Field, GatedButton, Icon, Modal, Pill, Section, Segmented, StatusPill } from './components';
import { activeRestrictions, aircraftOut, charges, checkOutBlocker, isOverdue, lastReadings, overlaps, sumMeter } from '../domain/rules';
import { fmtDateTime, fmtRange, fmtTime, toLocalParts, addDays, fmtDate, localToUtc } from '../domain/time';
import { fmtHundredths, fmtMoney } from '../domain/decimal';
import type { Booking, FlightRecord } from '../domain/types';
import { pilotName } from './bookingViews';
import { issueStatusLabel, urgencyTone } from './recordViews';
import { InstallCard, PushToggle } from './appShell';
import { useInspectionViews, sortViews, leftText } from './inspections';
import { DayBar, daySummary, eventsOnDay, useEvents } from './calendar';

export function AircraftHero({ compact }: { compact?: boolean }) {
  const { db } = useApp();
  const s = db.settings;
  return (
    <div className={`aircraft ${compact ? 'compact' : ''}`}>
      {s.photoDataUrl
        ? <img src={s.photoDataUrl} alt={`${s.tailNumber} ${s.model}`} className="aircraft-photo" />
        : <div className="aircraft-photo placeholder" aria-hidden="true"><Icon name="plane" size={34} /></div>}
      <div>
        <p className="tail">{s.tailNumber}</p>
        <p className="model">{s.model || 'Aircraft model not set'}</p>
        <p className="base">{s.homeAirport ? <>Based at <strong>{s.homeAirport}</strong></> : 'Home airport not set (admin: More → Settings)'}</p>
      </div>
      {compact && <PilotNoteChip />}
    </div>
  );
}

export function BookingCard({ b, showPilot = true }: { b: Booking; showPilot?: boolean }) {
  const { db, tz, openModal, me, now } = useApp();
  const mine = b.pilotId === me.id;
  return (
    <button className={`bcard ${mine ? 'mine' : ''} st-${b.status}`} onClick={() => openModal({ kind: 'bookingDetail', bookingId: b.id })}>
      <span className="bcard-when">{fmtRange(b.startUtc, b.endUtc, tz)}</span>
      <span className="bcard-meta">
        {showPilot && <span className="who"><Avatar m={db.members.find((m) => m.id === b.pilotId)} size={22} /> {pilotName(db, b.pilotId)}{mine ? ' (you)' : ''}</span>}
        {b.destination && <span>→ {b.destination}</span>}
      </span>
      <span className="bcard-pills">
        <StatusPill status={b.status} />
        {isOverdue(b, now) && <Pill tone="danger">Overdue</Pill>}
        {b.flightRecordNeeded && <Pill tone="warn">Flight record needed</Pill>}
      </span>
    </button>
  );
}

// ---------------- Home ----------------
export function Home() {
  const { db, me, tz, now, openModal, setTab, setMore, offline } = useApp();
  const out = aircraftOut(db);
  const overdue = out ? isOverdue(out, now) : false;
  const upcoming = db.bookings.filter((b) => (b.status === 'confirmed' || b.status === 'checked_out') && Date.parse(b.endUtc) > now).sort((a, b) => Date.parse(a.startUtc) - Date.parse(b.startUtc));
  const current = upcoming.find((b) => Date.parse(b.startUtc) <= now && b.status === 'confirmed');
  const nextAny = upcoming.find((b) => Date.parse(b.startUtc) > now);
  const soon = upcoming.slice(0, 3);
  const restrictions = activeRestrictions(db);
  const inspOver = useInspectionViews().filter((v) => v.due.status === 'overdue');
  const grounded = restrictions.some((r) => r.level === 'grounded');
  const openIssues = db.issues.filter((i) => i.status !== 'resolved');
  const mxUpcoming = db.maintenance.filter((m) => m.status === 'scheduled' && Date.parse(m.endUtc) > now).sort((a, b) => Date.parse(a.startUtc) - Date.parse(b.startUtc));
  const recordsNeeded = db.bookings.filter((b) => b.flightRecordNeeded && (b.pilotId === me.id || me.role === 'admin'));
  const reviewBookings = me.role === 'admin' ? db.bookings.filter((b) => b.status === 'confirmed' && db.maintenance.some((m) => m.status === 'scheduled' && overlaps(b.startUtc, b.endUtc, m.startUtc, m.endUtc, 0))) : [];
  const last = lastReadings(db.flights);
  const since = Date.parse(addDays(toLocalParts(now, tz).date, -30));
  const recent = db.flights.filter((f) => !f.meterOnly && Date.parse(f.flightDate) >= since);

  // Check out / return action for the signed-in member
  const myOut = db.bookings.find((b) => b.status === 'checked_out' && b.pilotId === me.id);
  const myEligible = db.bookings.filter((b) => b.status === 'confirmed' && b.pilotId === me.id && Date.parse(b.endUtc) > now)
    .sort((a, b) => Date.parse(a.startUtc) - Date.parse(b.startUtc))[0];
  let coLabel = 'Check out', coReason: string | null, coAction = () => {};
  if (offline) { coReason = 'You are offline. Check-out and return need a connection.'; }
  else if (myOut) { coLabel = 'Return aircraft'; coReason = null; coAction = () => openModal({ kind: 'return', bookingId: myOut.id }); }
  else if (myEligible) { coReason = checkOutBlocker(db, myEligible, me, now); coAction = () => openModal({ kind: 'bookingDetail', bookingId: myEligible.id }); }
  else coReason = 'You have no upcoming reservation to check out. Book the aircraft first.';

  let sched: { tone: 'ok' | 'warn' | 'danger' | 'info'; label: string; detail: string };
  if (out && overdue) sched = { tone: 'danger', label: 'Overdue return', detail: `Checked out by ${pilotName(db, out.pilotId)}. Was due back ${fmtDateTime(out.endUtc, tz)}.` };
  else if (out) sched = { tone: 'info', label: 'Checked out', detail: `${pilotName(db, out.pilotId)} until ${fmtTime(out.endUtc, tz)}.` };
  else if (current) sched = { tone: 'info', label: 'Reserved now', detail: `${pilotName(db, current.pilotId)} until ${fmtTime(current.endUtc, tz)} (not yet checked out).` };
  else sched = { tone: 'ok', label: 'Not reserved right now', detail: nextAny ? `Next: ${fmtDate(nextAny.startUtc, tz)}, ${fmtTime(nextAny.startUtc, tz)}` : 'No upcoming reservations.' };

  const views = sortViews(useInspectionViews());
  const nextInsp = views.find((v) => v.due.status !== 'unset' && v.due.status !== 'no-meter') ?? null;
  const unsetN = views.filter((v) => v.due.status === 'unset').length;
  const todayDate = toLocalParts(now, tz).date;
  const ev = useEvents(false);
  const todayEv = eventsOnDay(ev, todayDate, tz);
  const health = grounded ? { tone: 'danger', label: 'Grounded' } : restrictions.length ? { tone: 'warn', label: `${restrictions.length} restriction${restrictions.length > 1 ? 's' : ''}` }
    : openIssues.length ? { tone: 'warn', label: `${openIssues.length} open issue${openIssues.length > 1 ? 's' : ''}` } : { tone: 'ok', label: 'No restrictions' };
  const mineNext = myOut ?? myEligible ?? null;
  const daysAway = (iso: string) => { const d = Math.round((Date.parse(iso) - now) / 864e5); return d <= 0 ? (Date.parse(iso) <= now ? 'now' : 'today') : d === 1 ? 'tomorrow' : `in ${d} days`; };
  const canRecord = me.role === 'admin' || recordsNeeded.length > 0;

  const healthEl = (
<div className="health">
        <button className={`hcard tone-${health.tone}`} onClick={() => { setTab('more'); setMore('aircraft'); }}>
          <span className="eyebrow">Aircraft</span>
          <span className="hcard-main"><i className="hdot" /><b>{health.label}</b></span>
          {restrictions.length > 0 && <span className="hcard-sub strong" title={restrictions.map((r) => r.reason).join(" · ")}>{restrictions.slice().sort((x, y) => (x.level === 'grounded' ? 0 : 1) - (y.level === 'grounded' ? 0 : 1)).map((r) => r.reason).join(' · ')}</span>}
          {(last.hobbs !== null || last.tach !== null) && <span className="hcard-sub">{db.settings.hobbsEnabled ? `Hobbs ${fmtHundredths(last.hobbs)}` : ''}{db.settings.hobbsEnabled && db.settings.tachEnabled ? ' · ' : ''}{db.settings.tachEnabled ? `Tach ${fmtHundredths(last.tach)}` : ''}</span>}
          {sched.tone !== 'ok' && <span className="hcard-sub">{sched.label}: {sched.detail}</span>}
        </button>
        <button className={`hcard tone-${nextInsp ? (nextInsp.due.status === 'overdue' ? 'danger' : nextInsp.due.status === 'soon' ? 'warn' : 'ok') : 'neutral'}`} onClick={() => { setTab('more'); setMore('inspections'); }}>
          <span className="eyebrow">Inspection</span>
          {nextInsp ? (<>
            <span className="hcard-main" title={nextInsp.insp.name}><i className="hdot" /><b>{nextInsp.insp.name.replace(' Inspection', '').replace(' System', '')}</b></span>
            <span className="hcard-sub">{leftText(nextInsp)}</span>
          </>) : <span className="hcard-main">{unsetN && me.role === 'admin' ? 'Not set up' : 'Nothing due'}</span>}
          {inspOver.length > 1 && <span className="hcard-sub strong">{inspOver.length} overdue</span>}
        </button>
      </div>
  );

  return (
    <div className="screen home">
      <AircraftHero compact />

      {/* Your next flight */}
      <section className={`next-flight ${myOut ? 'out' : mineNext ? '' : 'none'}`} aria-label="Your next flight">
        {myOut ? (<>
          <p className="eyebrow">You have the aircraft</p>
          <p className="nf-when">Due back {fmtDateTime(myOut.endUtc, tz)}</p>
          {isOverdue(myOut, now) && <p className="nf-sub danger">Overdue — return it or extend the reservation.</p>}
          <div className="nf-foot"><Button variant="primary" size="lg" icon="key" onClick={coAction}>Return</Button>{healthEl}</div>
        </>) : mineNext ? (<>
          <p className="eyebrow">Your next flight · {daysAway(mineNext.startUtc)}</p>
          <p className="nf-when">{fmtDate(mineNext.startUtc, tz)} · {fmtTime(mineNext.startUtc, tz)} – {fmtTime(mineNext.endUtc, tz)}</p>
          {mineNext.destination && <p className="nf-sub">→ {mineNext.destination}</p>}
          <div className="nf-foot">
            {Date.parse(mineNext.startUtc) - now < 12 * 3600e3
              ? <GatedButton variant="primary" size="lg" icon="key" reason={coReason} onClick={coAction}>Check out</GatedButton>
              : <Button size="lg" onClick={() => openModal({ kind: 'bookingDetail', bookingId: mineNext.id })}>Details</Button>}
            {healthEl}
          </div>
        </>) : (<>
          <p className="eyebrow">Your next flight</p>
          <p className="nf-when">Nothing booked</p>
          <div className="nf-foot"><Button variant="primary" size="lg" icon="plus" onClick={() => openModal({ kind: 'booking' })}>Book</Button>{healthEl}</div>
        </>)}
      </section>

      {overdue && out && out.pilotId !== me.id && <Banner tone="danger" title="Aircraft overdue">{pilotName(db, out.pilotId)}'s reservation ended {fmtDateTime(out.endUtc, tz)}. It stays checked out until returned. <button className="link" onClick={() => openModal({ kind: 'bookingDetail', bookingId: out.id })}>Open reservation</button></Banner>}

      {/* Today */}
      <section className="today-card" aria-label="Today">
        <div className="dday-head"><strong>Today</strong><button className="link" onClick={() => setTab('calendar')}>Calendar</button></div>
        <DayBar date={todayDate} ev={todayEv} book={(d, t) => { const r = localToUtc(d, t, tz); openModal(r.ok ? { kind: 'booking', prefill: { startUtc: r.utc, endUtc: new Date(Date.parse(r.utc) + 2 * 3600e3).toISOString() } } : { kind: 'booking' }); }} />
        <p className="dday-sum">{daySummary(todayEv, todayDate, tz, now)}</p>
      </section>

      {/* Quick actions */}
      <div className="quick">
        <Button variant="primary" size="lg" icon="plus" onClick={() => openModal({ kind: 'booking' })}>Book</Button>
        {canRecord && <Button size="lg" icon="log" onClick={() => openModal(recordsNeeded[0] ? { kind: 'flight', bookingId: recordsNeeded[0].id } : { kind: 'flight' })}>Record flight</Button>}
        {me.role === 'admin' && <Button size="lg" icon="plane" onClick={() => setTab('kneeboard')}>Kneeboard</Button>}
        <Button size="lg" icon="alert" onClick={() => openModal({ kind: 'issue' })}>Report issue</Button>
      </div>


      {recordsNeeded.length > 0 && (
        <Banner tone="warn" title={`Flight record${recordsNeeded.length > 1 ? 's' : ''} needed`} icon="log">
          {recordsNeeded.map((b) => <p key={b.id}><button className="link" onClick={() => openModal({ kind: 'flight', bookingId: b.id })}>{pilotName(db, b.pilotId)} · {fmtRange(b.startUtc, b.endUtc, tz)}</button></p>)}
        </Banner>
      )}
      {reviewBookings.length > 0 && (
        <Banner tone="warn" title="Reservations overlap maintenance (admin review)">
          {reviewBookings.map((b) => <p key={b.id}><button className="link" onClick={() => openModal({ kind: 'bookingDetail', bookingId: b.id })}>{pilotName(db, b.pilotId)} · {fmtRange(b.startUtc, b.endUtc, tz)}</button></p>)}
        </Banner>
      )}

      <div className="home-grid">
        {soon.filter((b) => b.id !== mineNext?.id).length > 0 && (
          <Section title="Coming up" action={<button className="link" onClick={() => setTab('calendar')}>Calendar</button>}>
            <ul className="list">{soon.filter((b) => b.id !== mineNext?.id).map((b) => (
              <li key={b.id}><button className={`row-btn up-row ${b.pilotId === me.id ? 'mine' : ''}`} onClick={() => openModal({ kind: 'bookingDetail', bookingId: b.id })}>
                <span><strong>{fmtDate(b.startUtc, tz)}</strong><span className="fine block">{fmtTime(b.startUtc, tz)} – {fmtTime(b.endUtc, tz)}</span></span>
                <span className="up-who">{b.pilotId === me.id ? 'You' : pilotName(db, b.pilotId).split(' ')[0]}{b.destination ? ` → ${b.destination}` : ''}{b.status === 'checked_out' && <Pill tone="info">Out</Pill>}</span>
              </button></li>))}
            </ul>
          </Section>
        )}
        {(openIssues.length > 0 || mxUpcoming[0]) && (
          <Section title="Issues and maintenance" action={<button className="link" onClick={() => { setTab('more'); setMore('aircraft'); }}>Aircraft status</button>}>
            <ul className="list">
              {openIssues.map((i) => (
                <li key={i.id}><button className="row-btn" onClick={() => openModal({ kind: 'issueDetail', issueId: i.id })}>
                  <span>{i.title}</span><span className="pills"><Pill tone={urgencyTone(i.urgency)}>{i.urgency}</Pill><Pill tone="muted">{issueStatusLabel(i.status)}</Pill></span>
                </button></li>
              ))}
            </ul>
            {mxUpcoming[0] && <p className="mx-line"><Icon name="wrench" size={18} /> Maintenance {fmtRange(mxUpcoming[0].startUtc, mxUpcoming[0].endUtc, tz)}: {mxUpcoming[0].title}</p>}
          </Section>
        )}
        {me.role === 'admin' && unsetN > 0 && <p className="fine">{unsetN} inspection{unsetN > 1 ? 's' : ''} not set up yet. <button className="link" onClick={() => { setTab('more'); setMore('inspections'); }}>Enter last dates</button></p>}
      </div>

      {__LIVE__ && <InstallCard />}
      {__LIVE__ && <PushToggle prompt />}
    </div>
  );
}

// ---------------- My bookings ----------------
export function MyBookings() {
  const { db, me, now, openModal } = useApp();
  const [view, setView] = useState<'upcoming' | 'past' | 'canceled'>('upcoming');
  const [everyone, setEveryone] = useState(false);
  const scope = db.bookings.filter((b) => everyone && me.role === 'admin' ? true : b.pilotId === me.id);
  const list = scope.filter((b) => {
    if (view === 'canceled') return b.status === 'canceled' || b.status === 'no_show';
    if (view === 'upcoming') return (b.status === 'confirmed' && Date.parse(b.endUtc) > now) || b.status === 'checked_out' || (b.status === 'completed' && b.flightRecordNeeded);
    return (b.status === 'completed' && !b.flightRecordNeeded) || (b.status === 'confirmed' && Date.parse(b.endUtc) <= now);
  }).sort((a, b) => (view === 'upcoming' ? 1 : -1) * (Date.parse(a.startUtc) - Date.parse(b.startUtc)));
  return (
    <div className="screen">
      <div className="screen-head">
        <h1>{everyone ? 'All bookings' : 'My bookings'}</h1>
        <Button variant="primary" icon="plus" onClick={() => openModal({ kind: 'booking' })}>Book</Button>
      </div>
      <div className="toolbar">
        <Segmented label="Which bookings" value={view} onChange={setView} options={[{ value: 'upcoming', label: 'Upcoming' }, { value: 'past', label: 'Past' }, { value: 'canceled', label: 'Canceled / no-show' }]} />
        {me.role === 'admin' && <label className="switch"><input type="checkbox" checked={everyone} onChange={(e) => setEveryone(e.target.checked)} /> Everyone's bookings</label>}
      </div>
      {list.length === 0
        ? <Empty title={view === 'upcoming' ? 'No upcoming bookings' : view === 'past' ? 'No past bookings' : 'Nothing canceled'} action={view === 'upcoming' ? <Button variant="primary" onClick={() => openModal({ kind: 'booking' })}>Book aircraft</Button> : undefined} />
        : <div className="stack">{list.map((b) => <BookingCard key={b.id} b={b} showPilot={everyone} />)}</div>}
      {view === 'past' && list.some((b) => b.status === 'confirmed') && <p className="fine">Past reservations still shown as Confirmed were never checked out. An admin can record them as a no-show; 733XZ never assumes it.</p>}
    </div>
  );
}

// ---------------- Flight log ----------------
const csvCell = (v: unknown) => { const s = v === null || v === undefined ? '' : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };

export function FlightLog() {
  const { db, me, tz, openModal, now } = useApp();
  const isAdmin = me.role === 'admin';
  const [pilot, setPilot] = useState(isAdmin ? 'all' : me.id);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const s = db.settings;
  const rows = useMemo(() => db.flights.filter((f) => !f.voided && (isAdmin ? (pilot === 'all' || f.pilotId === pilot) : f.pilotId === me.id)
    && (!from || f.flightDate >= from) && (!to || f.flightDate <= to)).sort((a, b) => b.flightDate.localeCompare(a.flightDate) || b.createdAt.localeCompare(a.createdAt)), [db.flights, pilot, from, to, me, isAdmin]);
  const allActive = db.flights.filter((f) => !f.voided && !f.meterOnly);
  const ch = charges(rows, s);
  const perPilot = isAdmin ? db.members.map((m) => ({ m, rows: rows.filter((f) => f.pilotId === m.id) })).filter((x) => x.rows.length) : [];

  const exportCsv = () => {
    const head = ['flight_date', 'pilot', 'route', 'booking_id', ...(s.hobbsEnabled ? ['hobbs_start', 'hobbs_end', 'hobbs_change'] : []), ...(s.tachEnabled ? ['tach_start', 'tach_end', 'tach_change'] : []), 'fuel_gallons', 'fuel_cost', 'rental_charge', 'flags', 'corrections', 'notes'];
    const lines = rows.map((f) => {
      const c = charges([f], s);
      return [f.flightDate, pilotName(db, f.pilotId), f.route, f.bookingId,
        ...(s.hobbsEnabled ? [fmtHundredths(f.hobbsStart, 2), fmtHundredths(f.hobbsEnd, 2), f.hobbsStart !== null ? fmtHundredths(f.hobbsEnd! - f.hobbsStart, 2) : ''] : []),
        ...(s.tachEnabled ? [fmtHundredths(f.tachStart, 2), fmtHundredths(f.tachEnd, 2), f.tachStart !== null ? fmtHundredths(f.tachEnd! - f.tachStart, 2) : ''] : []),
        f.fuelGallons !== null ? fmtHundredths(f.fuelGallons, 2) : '', f.fuelCostCents !== null ? (f.fuelCostCents / 100).toFixed(2) : '', (c.rentalCents / 100).toFixed(2),
        f.flags.join(' | '), f.revisions.length, f.notes].map(csvCell).join(',');
    });
    openModal({ kind: 'csv', csv: [head.join(','), ...lines].join('\n'), filename: `${s.tailNumber}-usage-records.csv` });
  };

  return (
    <div className="screen">
      <div className="screen-head">
        <h1>Flight log</h1>
        <div className="btn-row"><Button icon="download" onClick={exportCsv} disabled={!rows.length}>CSV</Button><Button variant="primary" icon="plus" onClick={() => openModal({ kind: 'flight' })}>Record flight</Button></div>
      </div>
      <details className="filter-chip">
        <summary><span className="chip">{isAdmin && pilot !== 'all' ? pilotName(db, pilot) : isAdmin ? 'All pilots' : 'My flights'} · {from || to ? `${from ? fmtDate(from + 'T12:00:00Z', 'UTC', { month: 'short', day: 'numeric' }) : 'start'} – ${to ? fmtDate(to + 'T12:00:00Z', 'UTC', { month: 'short', day: 'numeric' }) : 'today'}` : 'All dates'} ▾</span>
          {(from || to || (isAdmin && pilot !== 'all')) && <button className="link" onClick={(e) => { e.preventDefault(); setFrom(''); setTo(''); setPilot(isAdmin ? 'all' : me.id); }}>Clear</button>}</summary>
        <div className="filters">
          {isAdmin && <label>Pilot<select value={pilot} onChange={(e) => setPilot(e.target.value)}><option value="all">All pilots</option>{db.members.filter((m) => !m.removed || db.flights.some((f) => f.pilotId === m.id)).map((m) => <option key={m.id} value={m.id}>{m.name}{m.removed ? ' (removed)' : ''}</option>)}</select></label>}
          <label>From<input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
          <label>To<input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label>
          <div className="filter-quick">
            {[0, 1].map((back) => { const d = new Date(now); d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() - back); const f = d.toISOString().slice(0, 10); const e = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).toISOString().slice(0, 10);
              return <button key={back} className="chip" onClick={() => { setFrom(f); setTo(e); }}>{back ? 'Last month' : 'This month'}</button>; })}
          </div>
        </div>
      </details>
      <div className="totals">
        {s.hobbsEnabled && <div><p className="eyebrow">{isAdmin && pilot === 'all' ? 'Hobbs (filtered)' : 'My Hobbs'}</p><p className="reading">{fmtHundredths(sumMeter(rows, 'hobbs'))}</p></div>}
        {s.tachEnabled && <div><p className="eyebrow">{isAdmin && pilot === 'all' ? 'Tach (filtered)' : 'My tach'}</p><p className="reading">{fmtHundredths(sumMeter(rows, 'tach'))}</p></div>}
        <div><p className="eyebrow">Rental at {fmtMoney(s.rateCentsPerHour)}/h</p><p className="reading">{fmtMoney(ch.rentalCents)}</p></div>
        <div><p className="eyebrow">Fuel {s.fuelPolicy === 'pilot_pays_at_pump' ? '(paid at pump)' : '(on statement)'}</p><p className="reading">{fmtMoney(ch.fuelCents)}</p></div>
      </div>
      {rows.length === 0 ? <Empty title="No flight records match">Records appear after a pilot returns the aircraft and enters Hobbs and tach readings.</Empty> : (<>
        <ul className="log-cards">{rows.map((f) => { const c = charges([f], s); return (
          <li key={f.id}><button className="log-card" onClick={() => openModal({ kind: 'flightDetail', flightId: f.id })}>
            <span className="log-card-top"><strong>{fmtDate(f.flightDate + 'T12:00:00Z', 'UTC', { month: 'short', day: 'numeric' })}</strong><span>{pilotName(db, f.pilotId).split(' ')[0]}</span><span className="log-card-route">{f.route}</span></span>
            <span className="log-card-nums mono">{s.hobbsEnabled && f.hobbsStart !== null ? `${fmtHundredths(f.hobbsEnd! - f.hobbsStart)} h` : ''}<span>{fmtMoney(c.rentalCents)}</span>{f.flags.length > 0 && <Pill tone="warn">{f.flags.length} flag{f.flags.length > 1 ? 's' : ''}</Pill>}</span>
          </button></li>); })}
        </ul>
        <div className="table-wrap log-table-wrap">
          <table className="log-table">
            <thead><tr><th>Date</th><th>Pilot</th><th>Route</th>{s.hobbsEnabled && <th className="num">Hobbs</th>}{s.tachEnabled && <th className="num">Tach</th>}<th className="num">Rental</th><th className="num">Fuel</th><th></th></tr></thead>
            <tbody>{rows.map((f) => <LogRow key={f.id} f={f} />)}</tbody>
          </table>
        </div>
      </>)}

      {isAdmin && perPilot.length > 0 && (
        <Section title="Usage statement by pilot">
          <div className="table-wrap"><table className="log-table">
            <thead><tr><th>Pilot</th><th className="num">Hours</th>{s.fuelPolicy === 'add_to_statement' && <><th className="num">Rental</th><th className="num">Fuel</th></>}<th className="num">Owed</th></tr></thead>
            <tbody>{perPilot.map(({ m, rows: r }) => { const c = charges(r, s); return <tr key={m.id}><td>{m.name}</td><td className="num">{fmtHundredths(c.hours)}</td>{s.fuelPolicy === 'add_to_statement' && <><td className="num">{fmtMoney(c.rentalCents)}</td><td className="num">{fmtMoney(c.fuelCents)}</td></>}<td className="num strong">{fmtMoney(c.totalOwedCents)}</td></tr>; })}</tbody>
          </table></div>
          <p className="fine">Owed to group = rental{s.fuelPolicy === 'add_to_statement' ? ' + fuel' : ' only, because pilots pay for fuel at the pump'}. Statement only; no payments are processed.</p>
        </Section>
      )}
      <p className="footnote">Aircraft totals, all records: Hobbs {fmtHundredths(sumMeter(allActive, 'hobbs'))} · Tach {fmtHundredths(sumMeter(allActive, 'tach'))}. Usage records for scheduling and cost sharing — not a pilot or aircraft logbook; Hobbs, tach and logged flight time differ. Statement only, no payments. Times in {tz}.</p>
    </div>
  );
}

function LogRow({ f }: { f: FlightRecord }) {
  const { db, openModal } = useApp();
  const s = db.settings;
  const c = charges([f], s);
  return (
    <tr className="clickable" onClick={() => openModal({ kind: 'flightDetail', flightId: f.id })}>
      <td className="mono">{f.flightDate}</td>
      <td>{pilotName(db, f.pilotId)}</td>
      <td>{f.route}</td>
      {s.hobbsEnabled && <td className="num mono">{f.hobbsStart !== null ? fmtHundredths(f.hobbsEnd! - f.hobbsStart) : '—'}</td>}
      {s.tachEnabled && <td className="num mono">{f.tachStart !== null ? fmtHundredths(f.tachEnd! - f.tachStart) : '—'}</td>}
      <td className="num mono">{fmtMoney(c.rentalCents)}</td>
      <td className="num mono">{f.fuelCostCents !== null ? fmtMoney(f.fuelCostCents) : '—'}</td>
      <td>
        <button className="icon-btn" aria-label={`Open flight ${f.flightDate} ${f.route}`} onClick={(e) => { e.stopPropagation(); openModal({ kind: 'flightDetail', flightId: f.id }); }}>
          {f.flags.length ? <Pill tone="warn">{f.flags.length} flag{f.flags.length > 1 ? 's' : ''}</Pill> : <Icon name="chevron" size={18} />}
        </button>
      </td>
    </tr>
  );
}

/** Standing rules every pilot must follow: a small chip beside the aircraft; tap for the full note (admins can edit it there). */
function PilotNoteChip() {
  const { db } = useApp();
  const [open, setOpen] = useState(false);
  const lines = noteLines(db.settings.pilotNotes);
  if (!lines.length) return null;
  return (
    <>
      <button className="note-chip" onClick={() => setOpen(true)} aria-haspopup="dialog">
        <Icon name="alert" size={18} />
        <span>{noteTitle(db.settings.pilotNotesTitle, db.settings.pilotNotes)}</span>
      </button>
      {open && <PilotNoteModal onClose={() => setOpen(false)} />}
    </>
  );
}

function PilotNoteModal({ onClose }: { onClose: () => void }) {
  const { db, me, api } = useApp();
  const s = db.settings;
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState(s.pilotNotesTitle ?? '');
  const [notes, setNotes] = useState(s.pilotNotes ?? '');
  const save = useAction(async () => { await api.updateSettings(me.id, { ...db.settings, pilotNotesTitle: title, pilotNotes: notes }); setEditing(false); });
  const lines = noteLines(s.pilotNotes);
  const isAdmin = me.role === 'admin';
  return (
    <Modal title="Note to pilots" onClose={onClose} footer={editing
      ? <><Button variant="ghost" onClick={() => setEditing(false)}>Cancel</Button><Button variant="primary" pending={save.pending} onClick={() => save.run()}>Save</Button></>
      : <>{isAdmin && <Button icon="pencil" onClick={() => setEditing(true)}>Edit</Button>}<Button variant="primary" onClick={onClose}>Done</Button></>}>
      {editing ? (<>
        {save.error && <Banner tone="danger" title="Couldn't save">{save.error.message}</Banner>}
        <Field id="pn-title" label="Short label" hint="Shown on Home next to the aircraft.">
          <input maxLength={40} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Authorized Pilots Only" />
        </Field>
        <Field id="pn-notes" label="Full note" hint="One requirement per line. Leave blank to hide the note.">
          <textarea rows={5} value={notes} onChange={(e) => setNotes(e.target.value)} />
        </Field>
      </>) : (
        <ul className="req-list">{lines.map((l, i) => <li key={i}>{l}</li>)}</ul>
      )}
    </Modal>
  );
}
