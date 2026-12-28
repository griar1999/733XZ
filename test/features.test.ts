import { describe, expect, it } from 'vitest';
import { MockApi, type KeyValueStorage } from '../src/services/mockApi';
import { noticesForChange, timedNotices } from '../src/domain/notices';
import { monthlyStatement, statementCsv } from '../src/domain/statements';
import { addDays, localToUtc } from '../src/domain/time';
import { runAction } from '../src/services/actions';
import { seedLive } from '../src/services/seed';
import type { DbState } from '../src/domain/types';

const NOW = Date.parse('2026-10-10T16:00:00Z');
const mem = (): KeyValueStorage => { const m = new Map<string, string>(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v), removeItem: (k) => void m.delete(k) }; };
const L = (d: number, t: string) => (localToUtc(addDays('2026-10-10', d), t, 'America/Los_Angeles') as { utc: string }).utc;
const clone = (s: DbState) => JSON.parse(JSON.stringify(s)) as DbState;

describe('Phone notifications', () => {
  it('new booking notifies everyone except the person who booked', () => {
    const api = new MockApi({ storage: mem(), now: () => NOW });
    const before = clone(api.snapshot());
    const { state } = runAction(before, 'createBooking', [{ pilotId: 'm2', startUtc: L(9, '09:00'), endUtc: L(9, '11:00'), destination: 'KSBA', notes: '' }], 'm2', NOW, true);
    const n = noticesForChange(before, state);
    expect(n).toHaveLength(1);
    expect(n[0].to).not.toContain('m2');
    expect(n[0].to).toHaveLength(5);
    expect(n[0].body).toContain('KSBA');
  });
  it('cancel tells everyone the slot is open', () => {
    const api = new MockApi({ storage: mem(), now: () => NOW });
    const before = clone(api.snapshot());
    const { state } = runAction(before, 'cancelBooking', ['b7', 'sick'], 'm3', NOW, true);
    const n = noticesForChange(before, state);
    expect(n[0].title).toMatch(/is open/);
    expect(n[0].to).not.toContain('m3');
  });
  it('grounding from an issue goes to everyone; a minor issue only to admins', () => {
    const api = new MockApi({ storage: mem(), now: () => NOW });
    const b1 = clone(api.snapshot());
    const g = runAction(b1, 'reportIssue', [{ title: 'Oil leak', description: '', urgency: 'grounding', groundAircraft: true }], 'm4', NOW, true);
    const ng = noticesForChange(b1, g.state);
    expect(ng).toHaveLength(1);
    expect(ng[0].to).toHaveLength(5);
    const b2 = clone(g.state);
    const minor = runAction(b2, 'reportIssue', [{ title: 'Seat squeak', description: '', urgency: 'low', groundAircraft: false }], 'm4', NOW, true);
    expect(noticesForChange(b2, minor.state)[0].to).toEqual(['m1']);
  });
  it('maintenance warns pilots whose bookings overlap', () => {
    const api = new MockApi({ storage: mem(), now: () => NOW });
    const before = clone(api.snapshot());
    const { state } = runAction(before, 'createMaintenance', [{ title: 'Avionics', startUtc: L(7, '07:00'), endUtc: L(7, '17:00'), notes: '' }, true], 'm1', NOW, true);
    const n = noticesForChange(before, state);
    expect(n.some((x) => x.to.length === 1 && x.to[0] === 'm6' && /overlaps your booking/.test(x.title))).toBe(true);
  });
  it('reminder 2 hours before, overdue 15 minutes after, each only once', () => {
    const api = new MockApi({ storage: mem(), now: () => NOW });
    const s = clone(api.snapshot());
    const at = Date.parse(L(1, '07:30'));          // 90 min before b7 (9:00)
    const r1 = timedNotices(s, at);
    expect(r1.notices.some((n) => n.to[0] === 'm3' && /soon/.test(n.title))).toBe(true);
    expect(timedNotices(s, at + 60000).notices.filter((n) => /soon/.test(n.title))).toHaveLength(0);
    // seeded b6 is checked out and already past its end
    const od = r1.notices.filter((n) => /overdue/.test(n.title));
    expect(od.some((n) => n.to.includes('m1'))).toBe(true);
    expect(timedNotices(s, at + 120000).notices.filter((n) => /overdue/.test(n.title))).toHaveLength(0);
  });
});

describe('Monthly statements', () => {
  it('adds up hours, $50/h rental and fuel per pilot', () => {
    const api = new MockApi({ storage: mem(), now: () => NOW });
    const st = monthlyStatement(api.snapshot(), '2026-10');
    const jordan = st.rows.find((r) => r.memberId === 'm3')!;
    expect(jordan.flights).toBe(2);
    expect(jordan.billable).toBe(190);        // 0.9 + 1.0 Hobbs
    expect(jordan.rentalCents).toBe(9500);    // 1.9 h x $50
    expect(jordan.fuelCents).toBe(8662);
    expect(jordan.owedCents).toBe(9500);      // fuel paid at the pump by default
    expect(st.totals.flights).toBe(4);
    const csv = statementCsv(st, api.snapshot());
    expect(csv.split('\n')[0]).toContain('owed_to_group');
    expect(csv).toContain('Jordan Kim');
  });
  it('fuel goes on the statement when the group reimburses it', () => {
    const api = new MockApi({ storage: mem(), now: () => NOW });
    const s = { ...api.snapshot(), settings: { ...api.snapshot().settings, fuelPolicy: 'add_to_statement' as const } };
    expect(monthlyStatement(s, '2026-10').rows.find((r) => r.memberId === 'm3')!.owedCents).toBe(9500 + 8662);
  });
  it('empty month has no rows', () => {
    const api = new MockApi({ storage: mem(), now: () => NOW });
    expect(monthlyStatement(api.snapshot(), '2025-01').rows).toHaveLength(0);
  });
});

describe('Clear test data', () => {
  it('admin clears bookings, flights and aircraft items; members and settings stay', async () => {
    const api = new MockApi({ storage: mem(), now: () => NOW });
    await expect(api.clearData('m1', { bookings: true, flights: true, aircraft: true, history: false, confirm: 'clear' })).rejects.toThrow(/CLEAR/);
    await expect(api.clearData('m2', { bookings: true, flights: true, aircraft: true, history: false, confirm: 'CLEAR' })).rejects.toThrow(/admin/);
    await api.clearData('m1', { bookings: true, flights: true, aircraft: true, history: false, confirm: 'CLEAR' });
    const s = api.snapshot();
    expect(s.bookings.length + s.flights.length + s.issues.length + s.maintenance.length + s.restrictions.length).toBe(0);
    expect(s.members).toHaveLength(6);
    expect(s.settings.rateCentsPerHour).toBe(5000);
    expect(s.audit.at(-1)!.action).toBe('data.clear');
  });
  it('can clear history too', async () => {
    const api = new MockApi({ storage: mem(), now: () => NOW });
    await api.clearData('m1', { bookings: false, flights: false, aircraft: false, history: true, confirm: 'CLEAR' });
    expect(api.snapshot().audit).toHaveLength(1);
  });
  it('live app starts with only the owner and no sample data', () => {
    const s = seedLive(NOW);
    expect(s.members.map((m) => m.id)).toEqual(['owner']);
    expect(s.bookings.length + s.flights.length + s.issues.length).toBe(0);
  });
});

describe('Remove member', () => {
  it('removes a pilot, cancels their upcoming bookings, keeps their history', async () => {
    const api = new MockApi({ storage: mem(), now: () => NOW });
    await expect(api.removeMember('m2', 'm3', '')).rejects.toThrow(/admin/);
    await expect(api.removeMember('m1', 'm1', '')).rejects.toThrow(/yourself/);
    const r = await api.removeMember('m1', 'm3', 'Left the group');
    expect(r.canceledBookings).toBe(1);
    expect(r.deleted).toBe(false);                      // b7 tomorrow
    const s = api.snapshot();
    const jordan = s.members.find((m) => m.id === 'm3')!;
    expect(jordan.removed).toBe(true);
    expect(jordan.active).toBe(false);
    expect(s.bookings.find((b) => b.id === 'b7')!.status).toBe('canceled');
    expect(s.flights.filter((f) => f.pilotId === 'm3')).toHaveLength(2);   // history kept
    expect(monthlyStatement(s, '2026-10').rows.some((r) => r.name === 'Jordan Kim')).toBe(true);
    await expect(api.createBooking('m3', { pilotId: 'm3', startUtc: L(9, '09:00'), endUtc: L(9, '10:00'), destination: '', notes: '' })).rejects.toThrow(/not active/);
    await expect(api.removeMember('m1', 'm3', '')).rejects.toThrow(/not found/);
    // the name can be used again for a new member
    const again = await api.addMember('m1', 'Jordan Kim', 'pilot');
    expect(again.id).not.toBe('m3');
  });
  it('deletes a pilot completely when they have no flight history', async () => {
    const api = new MockApi({ storage: mem(), now: () => NOW });
    const n = await api.addMember('m1', 'New Guy', 'pilot');
    await api.createBooking('m1', { pilotId: n.id, startUtc: L(10, '09:00'), endUtc: L(10, '10:00'), destination: '', notes: '' });
    const r = await api.removeMember('m1', n.id, '');
    expect(r.deleted).toBe(true);
    const s = api.snapshot();
    expect(s.members.some((m) => m.id === n.id)).toBe(false);
    expect(s.bookings.some((b) => b.pilotId === n.id)).toBe(false);
  });
  it('blocks removing someone who has the aircraft out, and the last admin', async () => {
    const api = new MockApi({ storage: mem(), now: () => NOW });
    await api.updateMember('m1', 'm2', { role: 'admin' });
    await expect(api.removeMember('m2', 'm1', '')).rejects.toThrow(/checked out/);   // m1 has b6 out
    const api2 = new MockApi({ storage: mem(), now: () => NOW });
    await api2.updateMember('m1', 'm2', { role: 'admin' });
    await api2.returnAircraft('m1', 'b6', { note: '', fuelToppedOff: true });
    await api2.removeMember('m2', 'm1', '');
    await expect(api2.removeMember('m2', 'm2', '')).rejects.toThrow(/yourself/);
  });
});

import { dueInfo, endOfMonthAfter, defaultInspections, inspectionViews, ensureInspections } from '../src/domain/inspections';

describe('Inspections', () => {
  const base = () => defaultInspections();
  const get = (id: string) => base().find((i) => i.id === id)!;
  it('has the seven standard inspections', () => {
    expect(base().map((i) => i.name)).toEqual(['50-Hour Inspection', '100-Hour Inspection', 'ELT Inspection', 'Transponder & Altimeter', 'Static & Pitot System', 'Annual Inspection', 'VOR Check']);
  });
  it('calendar months run to the end of the month', () => {
    expect(endOfMonthAfter('2026-03-15', 12)).toBe('2027-03-31');
    expect(endOfMonthAfter('2026-01-31', 24)).toBe('2028-01-31');
    expect(endOfMonthAfter('2026-11-02', 3)).toBe('2027-02-28');
  });
  it('ELT 12 months, transponder 24 months, VOR 30 days, annual Dec 31', () => {
    const today = '2026-10-10';
    expect(dueInfo({ ...get('insp_elt'), lastDate: '2025-10-05' }, null, today).nextDate).toBe('2026-10-31');
    expect(dueInfo({ ...get('insp_elt'), lastDate: '2025-10-05' }, null, today).status).toBe('soon');
    expect(dueInfo({ ...get('insp_xpdr'), lastDate: '2024-09-20' }, null, today)).toMatchObject({ nextDate: '2026-09-30', status: 'overdue' });
    expect(dueInfo({ ...get('insp_vor'), lastDate: '2026-09-01' }, null, today)).toMatchObject({ nextDate: '2026-10-01', status: 'overdue' });
    expect(dueInfo({ ...get('insp_vor'), lastDate: '2026-10-01' }, null, today)).toMatchObject({ nextDate: '2026-10-31', status: 'ok' });
    expect(dueInfo({ ...get('insp_annual'), lastDate: '2025-12-15' }, null, today)).toMatchObject({ nextDate: '2026-12-31', status: 'ok' });
  });
  it('50 and 100 hour run on tach', () => {
    const d50 = dueInfo({ ...get('insp_50hr'), lastTach: 220000 }, 224600, '2026-10-10');
    expect(d50).toMatchObject({ nextTach: 225000, tachLeft: 400, status: 'soon' });   // 4.0 h left (< 5 h)
    const d100 = dueInfo({ ...get('insp_100hr'), lastTach: 210000 }, 220150, '2026-10-10');
    expect(d100).toMatchObject({ nextTach: 220000, status: 'overdue' });
    expect(d100.summary).toContain('overdue by 1.5 h');
    expect(dueInfo({ ...get('insp_100hr'), lastTach: 210000 }, 200000, '2026-10-10', false).status).toBe('no-meter');
  });
  it('not set until the last date is entered', () => {
    expect(dueInfo(get('insp_elt'), null, '2026-10-10').status).toBe('unset');
  });
  it('recording: admin only unless pilots can record (VOR); no future dates; tach required for hour-based', async () => {
    const api = new MockApi({ storage: mem(), now: () => NOW });
    await expect(api.recordInspection('m2', 'insp_annual', { date: '2026-10-01', tach: null, notes: '' })).rejects.toThrow(/admin/);
    const vor = await api.recordInspection('m2', 'insp_vor', { date: '2026-10-09', tach: null, notes: 'VOT' });
    expect(vor.lastDate).toBe('2026-10-09');
    await expect(api.recordInspection('m1', 'insp_elt', { date: '2026-12-01', tach: null, notes: '' })).rejects.toThrow(/future/);
    await expect(api.recordInspection('m1', 'insp_100hr', { date: '2026-10-09', tach: null, notes: '' })).rejects.toThrow(/tach/);
    const h = await api.recordInspection('m1', 'insp_100hr', { date: '2026-10-09', tach: 221470, notes: 'Shop' });
    expect(h.lastTach).toBe(221470);
    expect(h.history[0].notes).toBe('Shop');
    expect(api.snapshot().audit.at(-1)!.action).toBe('inspection.record');
  });
  it('an annual also resets the 100-hour', async () => {
    const api = new MockApi({ storage: mem(), now: () => NOW });
    await api.recordInspection('m1', 'insp_100hr', { date: '2026-08-01', tach: 215000, notes: '' });
    await expect(api.recordInspection('m1', 'insp_annual', { date: '2026-10-08', tach: null, notes: '' })).rejects.toThrow(/100-hour/);
    await expect(api.recordInspection('m1', 'insp_annual', { date: '2026-10-08', tach: 214000, notes: '' })).rejects.toThrow(/below the last 100-hour/);
    await api.recordInspection('m1', 'insp_annual', { date: '2026-10-08', tach: 221400, notes: 'Annual' });
    const h = api.snapshot().inspections.find((i) => i.id === 'insp_100hr')!;
    expect(h.lastTach).toBe(221400); expect(h.lastDate).toBe('2026-10-08'); expect(h.history[0].notes).toMatch(/Reset by the Annual/);
    expect(dueInfo(h, 221400, '2026-10-10').nextTach).toBe(231400);
  });
  it('admin can change the interval, add and turn off inspections', async () => {
    const api = new MockApi({ storage: mem(), now: () => NOW });
    await api.updateInspection('m1', 'insp_vor', { interval: 45 });
    expect(api.snapshot().inspections.find((i) => i.id === 'insp_vor')!.interval).toBe(45);
    const oil = await api.addInspection('m1', { name: 'Oil change', kind: 'tach', interval: 50, pilotsCanRecord: false });
    expect(oil.builtIn).toBe(false);
    await api.updateInspection('m1', oil.id, { active: false });
    expect(inspectionViews(api.snapshot(), '2026-10-10').some((v) => v.insp.id === oil.id)).toBe(false);
    await expect(api.updateInspection('m2', 'insp_vor', { interval: 10 })).rejects.toThrow(/admin/);
  });
  it('older saved data gets the standard list', () => {
    const s = ensureInspections({} as { inspections?: unknown[] } as never);
    expect((s as { inspections: unknown[] }).inspections).toHaveLength(7);
  });
  it('alerts admins when due soon and everyone when overdue, once each', () => {
    const api = new MockApi({ storage: mem(), now: () => NOW });
    const s = clone(api.snapshot());
    s.inspections.find((i) => i.id === 'insp_xpdr')!.lastDate = '2024-08-01';  // overdue
    const r = timedNotices(s, NOW);
    expect(r.notices.some((n) => /Transponder.*overdue/.test(n.title) && n.to.length === 6)).toBe(true);
    expect(r.notices.some((n) => /due soon/.test(n.title) && n.to.length === 1)).toBe(true);   // demo VOR / ELT soon
    expect(timedNotices(s, NOW + 60000).notices.filter((n) => /Transponder/.test(n.title))).toHaveLength(0);
  });
});

describe('Editing names', () => {
  it('admin can rename anyone; a pilot can rename only himself', async () => {
    const api = new MockApi({ storage: mem(), now: () => NOW });
    const s0 = api.snapshot();
    const pilot = s0.members.find((m) => m.role === 'pilot' && m.active)!;
    const other = s0.members.find((m) => m.role === 'pilot' && m.active && m.id !== pilot.id)!;
    expect((await api.updateMember('m1', other.id, { name: 'Sam Lee' })).name).toBe('Sam Lee');
    expect((await api.updateMember(pilot.id, pilot.id, { name: '  Jo Park ' })).name).toBe('Jo Park');
    // the Settings row sends role/active unchanged along with the name — still allowed
    await api.updateMember(pilot.id, pilot.id, { name: 'Jo P', role: 'pilot', active: true });
    await expect(api.updateMember(pilot.id, other.id, { name: 'X' })).rejects.toThrow(/admin/);
    await expect(api.updateMember(pilot.id, pilot.id, { role: 'admin' })).rejects.toThrow(/own name/);
    await expect(api.updateMember(pilot.id, pilot.id, { name: ' ' })).rejects.toThrow(/required/);
    await expect(api.updateMember(pilot.id, pilot.id, { name: 'sam lee' })).rejects.toThrow(/already/);
    expect(api.snapshot().audit.some((a) => a.summary === 'Renamed Jo Park to Jo P')).toBe(true);
  });
});

describe('Note to pilots', () => {
  it('admin sets requirements in settings; a caution can move there without a cleared notice', async () => {
    const api = new MockApi({ storage: mem(), now: () => NOW });
    const s = await api.updateSettings('m1', { pilotNotes: '  Only authorized pilots.  \n\n Wear a headset ' });
    expect(s.pilotNotes).toBe('Only authorized pilots.\nWear a headset');
    const rid = (await api.addRestriction('m1', 'caution', 'No passengers in the back seat.')).id;
    const mid = clone(api.snapshot());
    await api.restrictionToNote('m1', rid);
    const after = api.snapshot();
    expect(after.settings.pilotNotes!.split('\n')).toContain(after.restrictions.find((x) => x.id === rid)!.reason);
    expect(after.restrictions.find((x) => x.id === rid)!.clearedAt).toBeTruthy();
    expect(noticesForChange(mid, after)).toHaveLength(0);
    expect(after.settings.pilotNotes).toBe('Only authorized pilots.\nWear a headset\nNo passengers in the back seat.');
    const g = (await api.addRestriction('m1', 'grounded', 'Flat tire on the left main')).id;
    await expect(api.restrictionToNote('m1', g)).rejects.toThrow(/grounding/);
    const c2 = (await api.addRestriction('m1', 'caution', 'Another caution here')).id;
    await expect(api.restrictionToNote('m2', c2)).rejects.toThrow(/admin/);
  });
});

import { nNumberToIcao, icaoFor } from '../src/domain/icao';
import { trackStats, fromOpenSky, downsample } from '../src/domain/track';
describe('Flight paths', () => {
  it('works out the transponder code from the tail number', () => {
    expect(nNumberToIcao('N733XZ')).toBe('a9d855'); // FAA registry
    expect(nNumberToIcao('N1')).toBe('a00001');
    expect(nNumberToIcao('N99999')).toBe('adf7c7');
    expect(nNumberToIcao('N1A')).toBe('a00002');
    expect(nNumberToIcao('NBAD')).toBeNull();
    expect(icaoFor({ tailNumber: 'N733XZ' })).toBe('a9d855');
    expect(icaoFor({ tailNumber: 'N733XZ', icao24: 'ABC123' })).toBe('abc123');
  });
  it('converts OpenSky waypoints and measures the flight', () => {
    const pts = fromOpenSky([[1000, 35.43, -119.05, 150, 0, true], [1600, 35.6, -119.05, 1500, 0, false], [2200, 35.43, -119.05, null, 0, false], ['x']]);
    expect(pts).toHaveLength(3);
    expect(pts[1][3]).toBe(4921);
    const st = trackStats(pts);
    expect(st.minutes).toBe(20);
    expect(st.maxAlt).toBe(4921);
    expect(st.nm).toBeGreaterThan(20); expect(st.nm).toBeLessThan(21);
    expect(downsample(Array.from({ length: 2000 }, (_, i) => [i, 0, 0, 0] as [number, number, number, number]), 100)).toHaveLength(100);
  });
});

describe('Inspection next-due override', () => {
  it('admin can set next due; recording a new one clears it', async () => {
    const api = new MockApi({ storage: mem(), now: () => NOW });
    await api.recordInspection('m1', 'insp_elt', { date: '2026-01-15', tach: null, notes: '' });
    const v = () => inspectionViews(api.snapshot(), '2026-10-10').find((x) => x.insp.id === 'insp_elt')!;
    expect(v().due.nextDate).toBe('2027-01-31');
    await api.updateInspection('m1', 'insp_elt', { nextDate: '2026-12-01' });
    expect(v().due.nextDate).toBe('2026-12-01');
    await expect(api.updateInspection('m1', 'insp_elt', { nextDate: '2025-12-01' })).rejects.toThrow(/after the last/);
    await api.recordInspection('m1', 'insp_elt', { date: '2026-10-01', tach: null, notes: '' });
    expect(v().insp.nextDate).toBeNull();
    expect(v().due.nextDate).toBe('2027-10-31');
    await api.updateInspection('m1', 'insp_elt', { nextDate: '2027-06-30' });
    await api.updateInspection('m1', 'insp_elt', { nextDate: null });
    expect(v().due.nextDate).toBe('2027-10-31');
    await expect(api.updateInspection('m2', 'insp_elt', { nextDate: '2027-06-30' })).rejects.toThrow(/admin/);
  });
  it('tach override and correction', async () => {
    const api = new MockApi({ storage: mem(), now: () => NOW });
    const cur = (await import('../src/domain/inspections')).currentTach(api.snapshot())!;
    await api.recordInspection('m1', 'insp_50hr', { date: '2026-10-01', tach: cur - 1000, notes: '' });
    await api.updateInspection('m1', 'insp_50hr', { nextTach: cur + 2000 });
    const v = inspectionViews(api.snapshot(), '2026-10-10').find((x) => x.insp.id === 'insp_50hr')!;
    expect(v.due.nextTach).toBe(cur + 2000);
    await expect(api.updateInspection('m1', 'insp_50hr', { nextTach: cur - 2000 })).rejects.toThrow(/above the last/);
    await api.updateInspection('m1', 'insp_50hr', { lastDate: '2026-09-01', lastTach: cur - 1500 });
    expect(api.snapshot().inspections.find((i) => i.id === 'insp_50hr')!.lastTach).toBe(cur - 1500);
  });
});

describe('Inspection Complete', () => {
  it('records today with Hobbs/tach and moves next due forward', async () => {
    const api = new MockApi({ storage: mem(), now: () => NOW });
    const { lastReadings } = await import('../src/domain/rules');
    const lr = lastReadings(api.snapshot().flights);
    await api.recordInspection('m1', 'insp_100hr', { date: '2026-10-10', tach: lr.tach, hobbs: lr.hobbs, notes: '' });
    const i = api.snapshot().inspections.find((x) => x.id === 'insp_100hr')!;
    expect(i.history[0].hobbs).toBe(lr.hobbs);
    expect(inspectionViews(api.snapshot(), '2026-10-10').find((x) => x.insp.id === 'insp_100hr')!.due.nextTach).toBe(lr.tach! + 10000);
    await expect(api.recordInspection('m1', 'insp_elt', { date: '2026-10-10', tach: null, hobbs: (lr.hobbs ?? 0) + 900, notes: '' })).rejects.toThrow(/Hobbs/);
  });
});

import { AIRPORTS, bearing, buildCalls, cardinal, destination, distanceNm, phaseFor, spokenPosition } from '../src/domain/kneeboard';
describe('Kneeboard', () => {
  const bfl = AIRPORTS.find((a) => a.icao === 'KBFL')!, tsp = AIRPORTS.find((a) => a.icao === 'KTSP')!;
  it('GPS math: distance, bearing, cardinal, phases', () => {
    const p = destination(tsp.lat!, tsp.lon!, 315, 10);
    expect(distanceNm(tsp.lat!, tsp.lon!, p.lat, p.lon)).toBeCloseTo(10, 2);
    expect(cardinal(bearing(tsp.lat!, tsp.lon!, p.lat, p.lon))).toBe('NW');
    expect(spokenPosition(10.3, 316)).toBe('10 miles northwest');
    expect(spokenPosition(0.9, 90)).toBe('one mile east');
    expect(distanceNm(bfl.lat!, bfl.lon!, tsp.lat!, tsp.lon!)).toBeGreaterThan(30);
    expect([18, 10, 3, 0.5].map(phaseFor)).toEqual(['enroute', 'inbound', 'pattern', 'ground']);
  });
  it('non-towered calls use CTAF, runway and pattern side', () => {
    const rw = tsp.runways.find((r) => r.id === '11')!;
    const calls = buildCalls(tsp, { callsign: 'Skyhawk 733XZ', runway: rw, nm: 10, fromBrg: 315, altFt: 6520, atis: null });
    const inb = calls.find((c) => c.id === 'inbound')!;
    expect(inb.text).toBe('Tehachapi traffic, Skyhawk 733XZ, 10 miles northwest, 6,500, inbound for landing runway 11, Tehachapi.');
    expect(inb.freq).toBe('123.000');
    expect(calls.find((c) => c.id === 'pattern')!.text).toContain('entering right downwind runway 11');
  });
  it('towered calls include ATIS and right traffic on 30R', () => {
    const calls = buildCalls(bfl, { callsign: 'Skyhawk 733XZ', runway: bfl.runways[0], nm: 9.6, fromBrg: 0, altFt: null, atis: 'Bravo' });
    expect(calls.find((c) => c.id === 'inbound')!.text).toBe('Bakersfield Tower, Skyhawk 733XZ, 10 miles north, inbound for landing with information Bravo.');
    expect(calls.find((c) => c.id === 'pattern')!.text).toBe('Skyhawk 733XZ, right downwind runway 30R.');
    expect(calls.find((c) => c.id === 'clear')!.freq).toBe('121.700');
  });
});

import { densityAltitude, topOfDescent, nearestAirport, maydayText, validSquawk, dataAgeDays } from '../src/domain/kneeboard';
describe('Kneeboard tools', () => {
  it('density altitude', () => {
    const r = densityAltitude(4001, 30, 29.92); // KTSP on a hot day
    expect(r.pa).toBe(4001);
    expect(r.isaC).toBe(7);
    expect(r.da).toBeGreaterThan(6700); expect(r.da).toBeLessThan(6800);
    expect(densityAltitude(510, 15, 30.12).pa).toBe(310);
  });
  it('top of descent', () => {
    const t = topOfDescent(7500, 5000, 120);
    expect(t).toEqual({ lose: 2500, nm3to1: 7.5, minutes: 5, nmAtRate: 10 });
    expect(topOfDescent(4000, 5000, null).lose).toBe(0);
  });
  it('nearest, mayday, squawk, data age', () => {
    const n = nearestAirport(AIRPORTS, 35.2, -118.5)!;
    expect(n.apt.icao).toBe('KTSP');
    expect(maydayText({ facility: 'Bakersfield Approach', callsign: 'Skyhawk 733XZ', position: '5 miles northwest of Tehachapi', altFt: 6480, souls: '2', fuel: '3' }))
      .toBe('Mayday, Mayday, Mayday. Bakersfield Approach, Skyhawk 733XZ, 5 miles northwest of Tehachapi, 6,500, [nature of emergency], [intentions], 2 souls on board, 3 hours of fuel.');
    expect(validSquawk('0421')).toBe(true); expect(validSquawk('1289')).toBe(false);
    expect(dataAgeDays(new Date('2027-01-22T12:00:00Z'))).toBe(57);
  });
});

import { radioSpeech } from '../src/ui/kneeboardTools';
describe('Read aloud', () => {
  it('speaks tail, runway and frequency like a pilot', () => {
    expect(radioSpeech('Meadows Tower, Skyhawk 733XZ, right downwind runway 30R.')).toBe('Meadows Tower, Skyhawk seven three three X-ray Zulu, right downwind runway three zero right.');
    expect(radioSpeech('Listen on 120.025 and [direction]')).toBe('Listen on one two zero point zero two five and blank');
    expect(radioSpeech('CTAF 123.000')).toBe('CTAF one two three point zero');
  });
});

import { glideNm, N733XZ } from '../src/domain/kneeboard';
describe('N733XZ numbers', () => {
  it('glide range at 9:1', () => {
    expect(glideNm(6076.12)).toBeCloseTo(9, 5);
    expect(glideNm(3000)).toBeCloseTo(4.44, 2);
    expect(glideNm(-100)).toBe(0);
    expect(N733XZ.weights.maxTakeoff - N733XZ.weights.empty).toBe(973);
  });
});

import { buildLegCalls, legStage, legTriggers, nextTrigger, comPresets } from '../src/domain/kneeboard';
describe('Kneeboard legs', () => {
  const bfl = AIRPORTS.find((a) => a.icao === 'KBFL')!, tsp = AIRPORTS.find((a) => a.icao === 'KTSP')!;
  const ctx = (rw = bfl.runways[0]) => ({ callsign: 'Skyhawk 733XZ', runway: rw, nm: 12, fromBrg: 270, altFt: 6500, atis: null });
  it('departure calls for KBFL, arrival for KTSP, FF to Tehachapi', () => {
    const calls = buildLegCalls(bfl, tsp, ctx(), ctx(tsp.runways[0]));
    expect(calls.filter((c) => c.tab === 'depart').every((c) => c.airport === 'KBFL')).toBe(true);
    expect(calls.find((c) => c.id === 'inbound')!.text).toContain('Tehachapi traffic');
    expect(calls.find((c) => c.id === 'dff2')!.text).toContain('request flight following to Tehachapi');
    expect(calls.find((c) => c.id === 'handoff')).toBeTruthy();
  });
  it('stages and one-at-a-time prompts', () => {
    expect([legStage(1, 30, 0), legStage(15, 25, 110), legStage(25, 14, 110), legStage(30, 3, 90), legStage(31, 0.2, 10)]).toEqual(['depart', 'enroute', 'arrival', 'pattern', 'landed']);
    const trs = legTriggers(bfl);
    expect(nextTrigger(trs, [], 0.2, 30, 0).show!.callId).toBe('taxi');
    expect(nextTrigger(trs, [], 0.2, 30, null).show).toBeNull();
    let r = nextTrigger(trs, [], 3, 28, 100); expect(r.show!.id).toBe('leave');
    r = nextTrigger(trs, r.done, 4, 27, 100); expect(r.show).toBeNull();
    r = nextTrigger(trs, r.done, 7, 24, 110); expect(r.show!.id).toBe('ff');
    // GPS started 8 NM from destination: only the inbound call shows, earlier ones skipped
    r = nextTrigger(trs, [], 25, 8, 110); expect(r.show!.callId).toBe('inbound'); expect(r.done).toEqual(['taxi', 'leave', 'ff', 'awx', 'inbound']);
  });
  it('COM presets follow the leg', () => {
    expect(comPresets('depart', bfl, tsp)).toMatchObject({ c1a: '121.700', c1s: '118.100', c2a: '118.600', c2s: '121.500' });
    expect(comPresets('arrival', bfl, tsp)).toMatchObject({ c1a: '118.800', c1s: '123.000', c2a: '120.025' });
    expect(comPresets('pattern', bfl, tsp)).toMatchObject({ c1a: '123.000' });
  });
});
describe('Kneeboard en route presets', () => {
  it('no duplicate when both airports share an approach', () => {
    const bfl = AIRPORTS.find((a) => a.icao === 'KBFL')!, tsp = AIRPORTS.find((a) => a.icao === 'KTSP')!, fch = AIRPORTS.find((a) => a.icao === 'KFCH')!;
    expect(comPresets('enroute', bfl, tsp)).toMatchObject({ c1a: '118.800', c1s: '123.000', l1s: 'KTSP CTAF' });
    expect(comPresets('enroute', bfl, fch)).toMatchObject({ c1a: '118.800', c1s: '119.600' });
  });
});
import { carbHeatDue } from '../src/domain/kneeboard';
describe('Carb heat reminder', () => {
  it('arriving within 2,500 ft of the field', () => {
    expect(carbHeatDue('arrival', 6400, 4001)).toBe(true);   // KTSP, 2,399 AGL
    expect(carbHeatDue('arrival', 6600, 4001)).toBe(false);  // 2,599 AGL
    expect(carbHeatDue('pattern', 1500, 510)).toBe(true);
    expect(carbHeatDue('enroute', 2000, 510)).toBe(false);
    expect(carbHeatDue('arrival', null, 510)).toBe(false);
  });
});

import { parseMetar, splitReports, tafLines, windComponents, bestRunway, flightCategory } from '../src/domain/wx';
describe('METAR / TAF', () => {
  const now = new Date('2026-12-27T10:30:00Z');
  it('decodes a METAR', () => {
    const m = parseMetar('METAR KBFL 270953Z 31012G20KT 1 1/2SM -RA BR BKN008 OVC015 08/06 A3002 RMK AO2 SLP165', now)!;
    expect(m.station).toBe('KBFL'); expect(m.time).toBe('2026-12-27T09:53:00.000Z');
    expect(m.wind).toEqual({ dir: 310, spd: 12, gust: 20, vrb: false });
    expect(m.visSm).toBe(1.5); expect(m.ceiling).toBe(800); expect(m.cat).toBe('IFR');
    expect(m.tempC).toBe(8); expect(m.dewC).toBe(6); expect(m.altim).toBe(30.02); expect(m.wx).toBe('-RA BR');
    const c = parseMetar('KTSP 271015Z AUTO 00000KT 10SM CLR M02/M07 A3021 RMK AO2', now)!;
    expect(c.wind!.spd).toBe(0); expect(c.cat).toBe('VFR'); expect(c.tempC).toBe(-2); expect(c.clouds).toBe('Clear'); expect(c.auto).toBe(true);
    expect(parseMetar('KHND 271000Z VRB04KT P6SM SCT250 12/M04 A3010', now)!.wind!.vrb).toBe(true);
    expect(flightCategory(2500, 10)).toBe('MVFR'); expect(flightCategory(null, 0.5)).toBe('LIFR');
  });
  it('splits multi-station text and formats a TAF', () => {
    const r = splitReports('METAR KBFL 270953Z 31012KT 10SM CLR 08/06 A3002\nKTSP 271015Z AUTO 00000KT 10SM CLR M02/M07 A3021', 'metar');
    expect(Object.keys(r)).toEqual(['KBFL', 'KTSP']);
    const t = splitReports('TAF KBFL 270520Z 2706/2806 VRB03KT P6SM SKC\n      FM271800 31010KT P6SM FEW200\nTAF KFAT 270520Z 2706/2806 00000KT 1/4SM FG', 'taf');
    expect(Object.keys(t)).toEqual(['KBFL', 'KFAT']);
    expect(tafLines(t.KBFL)).toEqual(['TAF KBFL 270520Z 2706/2806 VRB03KT P6SM SKC', 'FM271800 31010KT P6SM FEW200']);
  });
  it('wind components and best runway', () => {
    const tsp = AIRPORTS.find((a) => a.icao === 'KTSP')!;
    const w = { dir: 300, spd: 20, gust: null, vrb: false };
    // rwy 29 = 290°M = 304°T; wind 300°T → almost straight down the runway
    expect(windComponents(w, tsp.runways[0], tsp.magVar)).toEqual({ head: 20, cross: -1, gustCross: null });
    expect(windComponents(w, tsp.runways[1], tsp.magVar)!.head).toBe(-20);
    expect(bestRunway(tsp, w)).toBe('29');
    expect(bestRunway(tsp, { dir: 120, spd: 8, gust: null, vrb: false })).toBe('11');
    expect(bestRunway(tsp, { dir: 120, spd: 2, gust: null, vrb: false })).toBeNull();
  });
});
describe('METAR visibility text', () => {
  it('reads SM correctly', () => {
    const n = new Date('2026-12-27T10:30:00Z');
    expect(parseMetar('KBFL 270953Z 31009KT 10SM CLR 12/02 A3018', n)!.visText).toBe('10 SM');
    expect(parseMetar('KBFL 270953Z 31009KT P6SM CLR 12/02 A3018', n)!.visText).toBe('>6 SM');
    expect(parseMetar('KBFL 270953Z 31009KT M1/4SM FG VV001 12/12 A3018', n)!.visText).toBe('<1/4 SM');
    expect(parseMetar('KBFL 270953Z 31009KT 1 1/2SM BR 12/10 A3018', n)!.visText).toBe('1 1/2 SM');
  });
});
describe('More airports', () => {
  it('has Shafter, Delano, Fresno, Camarillo with sane data', () => {
    for (const id of ['KMIT', 'KDLO', 'KFAT', 'KCMA']) {
      const a = AIRPORTS.find((x) => x.icao === id)!;
      expect(a).toBeTruthy();
      expect(a.runways.length).toBeGreaterThan(0);
      expect(a.wx.mhz).toMatch(/^1\d\d\.\d{3}$/);
      expect(a.tpa).toBeGreaterThan(a.elev);
    }
    const bfl = AIRPORTS.find((a) => a.icao === 'KBFL')!, mit = AIRPORTS.find((a) => a.icao === 'KMIT')!;
    const d = distanceNm(bfl.lat!, bfl.lon!, mit.lat!, mit.lon!);
    expect(d).toBeGreaterThan(6); expect(d).toBeLessThan(9); // airnav: 8 nm
    const calls = buildLegCalls(bfl, AIRPORTS.find((a) => a.icao === 'KDLO')!, { callsign: 'Skyhawk 733XZ', runway: bfl.runways[0], nm: 1, fromBrg: 0, altFt: null, atis: null }, { callsign: 'Skyhawk 733XZ', runway: { id: '15', pattern: 'R' }, nm: 9, fromBrg: 160, altFt: 3000, atis: null });
    expect(calls.find((c) => c.id === 'pattern')!.text).toContain('entering right downwind runway 15, Delano');
  });
});

import { faaToAirport, magVarOf } from '../src/domain/faaAirport';
describe('add airport from FAA data', () => {
  it('maps an untowered field (array freqs)', () => {
    const a = faaToAirport({ icaoId: 'KVIS', name: 'VISALIA MUNI', lat: 36.3187, lon: -119.393, elev: 89, magdec: '14E', tower: '-',
      runways: [{ id: '12/30', dimension: '6562x150', surface: 'A', alignment: '125' }, { id: 'H1', dimension: '60x60' }],
      freqs: [{ type: 'CTAF', freq: 123.05 }, { type: 'AWOS-3PT', freq: 119.925 }, { type: 'APCH/P', freq: 118.5 }] })!;
    expect(a.icao).toBe('KVIS'); expect(a.name).toBe('Visalia Municipal'); expect(a.spoken).toBe('Visalia');
    expect(a.elev).toBe(292); expect(a.tpa).toBe(1292); expect(a.magVar).toBe(14); expect(a.towered).toBe(false);
    expect(a.runways.map((r) => r.id)).toEqual(['12', '30']); expect(a.runways.every((r) => r.pattern === 'L')).toBe(true);
    expect(a.ctaf).toBe('123.050'); expect(a.wx.mhz).toBe('119.925'); expect(a.approach?.[0].mhz).toBe('118.500');
  });
  it('maps a towered field (string freqs) and pads runway ids', () => {
    const a = faaToAirport({ icaoId: 'KXYZ', name: 'TEST FIELD', elev: 100, magdec: '3W', tower: 'T', runways: [{ id: '4L/22R', dimension: '5000x100' }],
      freqs: 'LCL/P,118.1;GND/P,121.9;ATIS,127.25;UNICOM,122.95' })!;
    expect(a.towered).toBe(true); expect(a.tower).toBe('118.100'); expect(a.ground).toBe('121.900'); expect(a.wx).toEqual({ label: 'ATIS', mhz: '127.250' });
    expect(a.runways.map((r) => r.id)).toEqual(['04L', '22R']); expect(a.magVar).toBe(-3);
    expect(a.freqs?.[0]).toEqual({ label: 'UNICOM', mhz: '122.950' });
  });
  it('rejects junk', () => { expect(faaToAirport({})).toBeNull(); expect(magVarOf(undefined)).toBe(13); });
});

import { buildLegCalls as _blc, AIRPORTS as _A, departureName } from '../src/domain/kneeboard';
describe('departure naming', () => {
  it('uses Bakersfield Tower and Departure after takeoff', () => {
    const bfl = _A.find((a) => a.icao === 'KBFL')!, tsp = _A.find((a) => a.icao === 'KTSP')!;
    expect(departureName(bfl)).toBe('Bakersfield Departure');
    const ctx = { callsign: 'Skyhawk 733XZ', runway: bfl.runways[0], atis: null, posFrom: null } as never;
    const calls = _blc(bfl, tsp, ctx, ctx);
    const h = calls.find((c) => c.id === 'handoff')!;
    expect(h.to).toBe('Bakersfield Departure'); expect(h.text).toContain('Bakersfield Tower as you leave the upwind');
    expect(calls.find((c) => c.id === 'dff1')!.text.startsWith('Bakersfield Departure')).toBe(true);
    expect(calls.find((c) => c.id === 'inbound')!.to).not.toContain('Departure');
  });
});

import { runwayGeo, toRunway, fromRunway, classifyLeg, alignedRunway, flightMode, reciprocal, stableLeg } from '../src/domain/flight';
describe('flight state from GPS', () => {
  const tsp = _A.find((a) => a.icao === 'KTSP')!, bfl = _A.find((a) => a.icao === 'KBFL')!;
  it('runway ends and frames', () => {
    expect(reciprocal('03L')).toBe('21R'); expect(reciprocal('17')).toBe('35'); expect(reciprocal('30R')).toBe('12L');
    const g29 = runwayGeo(tsp, '29')!; // derived from the 11 end
    expect(g29.hdg).toBe(304); expect(g29.lenNm).toBeCloseTo(4040 / 6076.1, 3);
    const g11 = runwayGeo(tsp, '11')!;
    const far = toRunway(g29, g11.lat, g11.lon); // 11 threshold is the far end of 29
    expect(far.x).toBeCloseTo(g29.lenNm, 2); expect(Math.abs(far.y)).toBeLessThan(0.01);
    const p = fromRunway(g29, 0.4, -0.7); const back = toRunway(g29, p.lat, p.lon);
    expect(back.x).toBeCloseTo(0.4, 4); expect(back.y).toBeCloseTo(-0.7, 4);
    const g30r = runwayGeo(bfl, '30R')!, g12l = runwayGeo(bfl, '12L')!;
    expect(toRunway(g30r, g12l.lat, g12l.lon).x).toBeCloseTo(10849 / 6076.1, 1);
    const hnd = _A.find((a) => a.icao === 'KHND')!;
    const r = runwayGeo(hnd, '17R')!; expect(r.approx).toBe(true); expect(toRunway(runwayGeo(hnd, '17L')!, r.lat, r.lon).y).toBeCloseTo(0.12, 2); // landing south, 17R is to the right (west)
  });
  it('knows each leg of a left pattern at Tehachapi 29', () => {
    const g = runwayGeo(tsp, '29')!, L = g.lenNm, h = g.hdg;
    const at = (x: number, y: number, trk: number, gs = 80, agl: number | null = 1000) => { const p = fromRunway(g, x, y); return classifyLeg(g, 'L', { lat: p.lat, lon: p.lon, trackTrue: (trk + 360) % 360, gsKt: gs, agl }).leg; };
    expect(at(-1, 0, h)).toBe('final');
    expect(at(L + 0.5, 0, h)).toBe('upwind');
    expect(at(L + 0.6, -0.4, h - 90)).toBe('crosswind');
    expect(at(L / 2, -0.8, h + 180)).toBe('downwind');
    expect(at(-0.5, -0.5, h + 90)).toBe('base');
    expect(at(-0.5, 0.8, h - 90)).toBe('none'); // wrong side for a left pattern
    expect(at(0.2, 0, h, 10, 0)).toBe('ground');
    expect(at(L / 2, -0.8, h + 180, 90, 5000)).toBe('none'); // overflying high
  });
  it('right pattern at Bakersfield 30R puts downwind on the right', () => {
    const g = runwayGeo(bfl, '30R')!; const p = fromRunway(g, 0.8, 0.9);
    expect(classifyLeg(g, 'R', { lat: p.lat, lon: p.lon, trackTrue: (g.hdg + 180) % 360, gsKt: 85, agl: 1000 }).leg).toBe('downwind');
    expect(classifyLeg(g, 'L', { lat: p.lat, lon: p.lon, trackTrue: (g.hdg + 180) % 360, gsKt: 85, agl: 1000 }).leg).toBe('none');
  });
  it('detects the takeoff runway and ground/air mode', () => {
    const g = runwayGeo(bfl, '30R')!; const p = fromRunway(g, 0.3, 0.01);
    expect(alignedRunway(bfl, { lat: p.lat, lon: p.lon, trackTrue: 315, gsKt: 55, agl: 0 })).toBe('30R');
    const q = fromRunway(runwayGeo(bfl, '30L')!, 0.3, 0); // parallel, 0.13 NM away
    expect(alignedRunway(bfl, { lat: q.lat, lon: q.lon, trackTrue: 315, gsKt: 55, agl: 0 })).toBe('30L');
    expect(flightMode(null, 20, 0)).toBe('ground'); expect(flightMode('ground', 50, 0)).toBe('air');
    expect(flightMode('air', 38, 20)).toBe('air'); expect(flightMode('air', 20, 10)).toBe('ground');
  });
  it('smooths leg changes', () => {
    expect(stableLeg(['downwind', 'downwind', 'none'])).toBe('downwind');
    expect(stableLeg(['downwind', 'base', 'base'])).toBe('base');
  });
});
