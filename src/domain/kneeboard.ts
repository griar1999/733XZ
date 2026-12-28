// Kneeboard: airport profiles, GPS math and radio-call scripts. Pure functions, no browser APIs.
// Frequencies and runway data come from the FAA Chart Supplement as published Nov 2026.
// Always confirm against current charts and ATIS/AWOS before flight.

export type Side = 'L' | 'R';
export interface KbRunway { id: string; pattern: Side; note?: string }
export interface KbFreq { label: string; mhz: string; note?: string }
export interface KbAirport {
  icao: string;
  name: string;
  spoken: string;          // how the field is named on the radio ("Tehachapi", "Bakersfield")
  lat: number | null;
  lon: number | null;
  elev: number;            // ft MSL
  tpa: number;             // ft MSL, single-engine
  magVar: number;          // degrees east
  towered: boolean;
  towerHours?: string;
  runways: KbRunway[];
  wx: KbFreq;              // ATIS / AWOS / ASOS
  ctaf?: string;
  tower?: string;
  ground?: string;
  approach?: KbFreq[];
  approachName?: string;   // "Bakersfield Approach"
  freqs?: KbFreq[];        // anything else worth having
  hazards: { text: string; level: 'caution' | 'alert' }[];
  custom?: boolean;
}

export const AIRPORTS: KbAirport[] = [
  {
    icao: 'KBFL', name: 'Meadows Field', spoken: 'Bakersfield', lat: 35.4336, lon: -119.0568, elev: 510, tpa: 1500, magVar: 14,
    towered: true, towerHours: '0600–2300 local. Closed: CTAF 118.1, Rwy 12R/30L closed.',
    runways: [
      { id: '30R', pattern: 'R', note: '10,849′ · calm-wind runway' },
      { id: '30L', pattern: 'L', note: '7,703′ · usual for pattern work' },
      { id: '12L', pattern: 'L', note: '10,849′' },
      { id: '12R', pattern: 'R', note: '7,703′' },
    ],
    wx: { label: 'ATIS', mhz: '118.600' }, tower: '118.100', ground: '121.700', ctaf: '118.100',
    approachName: 'Bakersfield Approach',
    approach: [{ label: 'Approach S', mhz: '118.800' }, { label: 'Approach N', mhz: '118.900' }, { label: 'Approach', mhz: '119.075' }],
    freqs: [{ label: 'UNICOM', mhz: '122.950' }],
    hazards: [
      { text: 'Closely spaced parallels — confirm which runway you are cleared for.', level: 'caution' },
      { text: 'Rwy 12L/12R used only with more than 5 kt tailwind on 30.', level: 'caution' },
      { text: 'Single-engine TPA 1,500′ MSL; turbine/multi 2,000′.', level: 'caution' },
    ],
  },
  {
    icao: 'KTSP', name: 'Tehachapi Municipal', spoken: 'Tehachapi', lat: 35.1349, lon: -118.4392, elev: 4001, tpa: 5000, magVar: 14,
    towered: false,
    runways: [{ id: '29', pattern: 'L', note: '4,040′ · displaced 367′' }, { id: '11', pattern: 'R', note: '4,040′ · displaced 300′' }],
    wx: { label: 'AWOS-3P', mhz: '120.025', note: '661-823-0473' }, ctaf: '123.000',
    approachName: 'Bakersfield Approach',
    approach: [{ label: 'Approach S', mhz: '118.800' }, { label: 'Approach', mhz: '119.075' }],
    hazards: [
      { text: 'Field 4,001′ — check density altitude before takeoff.', level: 'alert' },
      { text: 'Gliders from Mountain Valley (L94) to the south/southwest.', level: 'caution' },
      { text: 'Ridge wind shear and rotor with strong westerlies.', level: 'caution' },
    ],
  },
  {
    icao: 'KFCH', name: 'Fresno Chandler Executive', spoken: 'Chandler', lat: 36.7324, lon: -119.8199, elev: 279, tpa: 1280, magVar: 14,
    towered: false,
    runways: [
      { id: '30', pattern: 'L', note: '3,627′ · calm-wind runway' },
      { id: '12', pattern: 'R', note: '3,627′ · RIGHT traffic · displaced 415′' },
    ],
    wx: { label: 'AWOS-3', mhz: '135.225', note: '559-488-1040' }, ctaf: '123.000',
    approachName: 'Fresno Approach',
    approach: [{ label: 'Approach S', mhz: '119.600' }, { label: 'Approach/Clnc', mhz: '119.000' }],
    hazards: [
      { text: 'Rwy 12 is RIGHT traffic (non-standard).', level: 'alert' },
      { text: 'Displaced threshold 415′ on Rwy 12, 538′ on Rwy 30.', level: 'caution' },
      { text: 'Practice landings and touch-and-goes only 0700–2200.', level: 'caution' },
      { text: 'KFAT Class C 6 NM northeast.', level: 'caution' },
    ],
  },
  {
    icao: 'KHND', name: 'Henderson Executive', spoken: 'Henderson', lat: 35.9728, lon: -115.1344, elev: 2492, tpa: 3492, magVar: 13,
    towered: true, towerHours: '0600–2000 local. Closed: CTAF 125.1, Class G.',
    runways: [
      { id: '35L', pattern: 'L', note: '6,501′ · confirm pattern with tower' },
      { id: '35R', pattern: 'R', note: 'confirm pattern with tower' },
      { id: '17R', pattern: 'R', note: '6,501′ · confirm pattern with tower' },
      { id: '17L', pattern: 'L', note: 'confirm pattern with tower' },
    ],
    wx: { label: 'ATIS', mhz: '120.775', note: '702-614-4537' }, tower: '125.100', ground: '127.800', ctaf: '125.100',
    approachName: 'Las Vegas Approach',
    approach: [{ label: 'Approach', mhz: '125.475' }],
    freqs: [{ label: 'Clearance', mhz: '118.425' }, { label: 'UNICOM', mhz: '122.950' }],
    hazards: [
      { text: 'Las Vegas Class B overlies the area — stay clear unless cleared.', level: 'caution' },
      { text: 'Field 2,492′, desert heat — check density altitude.', level: 'caution' },
    ],
  },
  {
    icao: 'KNYL', name: 'Yuma Intl / MCAS Yuma', spoken: 'Yuma', lat: 32.6566, lon: -114.6060, elev: 213, tpa: 1200, magVar: 13,
    towered: true, towerHours: '0630–2200 local (1430–0600Z). Closed: CTAF 119.3.',
    runways: [
      { id: '21R', pattern: 'L', note: '13,300′ · confirm pattern with tower' },
      { id: '03L', pattern: 'L', note: '13,300′ · confirm pattern with tower' },
      { id: '17', pattern: 'R', note: '5,710′' },
      { id: '35', pattern: 'L', note: 'confirm pattern with tower' },
      { id: '26', pattern: 'L' },
      { id: '08', pattern: 'L', note: 'confirm pattern with tower' },
    ],
    wx: { label: 'ATIS', mhz: '118.800' }, tower: '119.300', ground: '121.900', ctaf: '119.300',
    approachName: 'Yuma Approach',
    approach: [{ label: 'Approach', mhz: '124.700' }, { label: 'Departure', mhz: '125.550' }],
    freqs: [{ label: 'Clearance', mhz: '118.000' }],
    hazards: [
      { text: 'Joint-use military field: F-35B / Harrier traffic, jets overhead 1,700–2,200′ MSL.', level: 'alert' },
      { text: 'Restricted area R-2301W immediately southeast.', level: 'alert' },
    ],
  },
  {
    icao: 'KMIT', name: 'Shafter – Minter Field', spoken: 'Shafter', lat: 35.5075, lon: -119.1921, elev: 424, tpa: 1425, magVar: 13,
    towered: false,
    runways: [
      { id: '30', pattern: 'L', note: '4,501′ · longest' },
      { id: '12', pattern: 'R', note: '4,501′ · RIGHT traffic' },
      { id: '26', pattern: 'R', note: '2,972′ · RIGHT traffic' },
      { id: '08', pattern: 'L', note: '2,972′' },
      { id: '35', pattern: 'L' },
      { id: '17', pattern: 'R', note: 'RIGHT traffic' },
    ],
    wx: { label: 'AWOS-3', mhz: '121.125', note: '661-393-8596' }, ctaf: '122.900',
    approachName: 'Bakersfield Approach',
    approach: [{ label: 'Approach N', mhz: '118.900' }, { label: 'Approach S', mhz: '118.800' }],
    hazards: [
      { text: 'Three runways — 12, 26 and 17 are RIGHT traffic.', level: 'alert' },
      { text: 'KBFL Class D 8 NM southeast.', level: 'caution' },
    ],
  },
  {
    icao: 'KDLO', name: 'Delano Municipal', spoken: 'Delano', lat: 35.7456, lon: -119.2364, elev: 316, tpa: 1116, magVar: 12,
    towered: false,
    runways: [
      { id: '33', pattern: 'L', note: '5,659′ · painted "32" on the pavement' },
      { id: '15', pattern: 'R', note: '5,659′ · RIGHT traffic · displaced 1,629′ · painted "14"' },
    ],
    wx: { label: 'AWOS-3P', mhz: '119.550', note: '661-721-2668' }, ctaf: '122.800',
    approachName: 'Bakersfield Approach',
    approach: [{ label: 'Approach', mhz: '118.900' }],
    freqs: [{ label: 'LA Center (night)', mhz: '127.100' }],
    hazards: [
      { text: 'Runway renamed 15/33 — markings still read 14/32. Use 15/33 on the radio.', level: 'alert' },
      { text: 'Pattern 800′ AGL (1,116′ MSL), not 1,000′.', level: 'caution' },
      { text: 'Rwy 15 is RIGHT traffic, with a 1,629′ displaced threshold.', level: 'caution' },
    ],
  },
  {
    icao: 'KFAT', name: 'Fresno Yosemite Intl', spoken: 'Fresno', lat: 36.7766, lon: -119.7188, elev: 336, tpa: 1303, magVar: 13,
    towered: true, towerHours: 'Tower 24 hours · Class C',
    runways: [
      { id: '29R', pattern: 'R', note: '9,539′ · RIGHT traffic' },
      { id: '29L', pattern: 'L', note: '8,008′' },
      { id: '11L', pattern: 'L', note: '9,539′' },
      { id: '11R', pattern: 'R', note: '8,008′ · RIGHT traffic' },
    ],
    wx: { label: 'ATIS', mhz: '121.350', note: '559-454-9843' }, tower: '118.200', ground: '121.700',
    approachName: 'Fresno Approach',
    approach: [{ label: 'App 091–239°', mhz: '132.350' }, { label: 'App 240–090°', mhz: '119.600' }, { label: 'App S/SE Visalia', mhz: '118.500' }],
    freqs: [{ label: 'Clearance', mhz: '124.350' }, { label: 'UNICOM', mhz: '122.950' }],
    hazards: [
      { text: 'Class C — two-way contact with Fresno Approach before entering.', level: 'alert' },
      { text: 'Air National Guard fighters (144th FW) — expect fast traffic.', level: 'caution' },
      { text: 'Approach frequency depends on your bearing from the field: 132.35 from 091–239°, 119.6 from 240–090°.', level: 'caution' },
      { text: 'Single-engine TPA 1,303′ MSL. Noise-sensitive airport.', level: 'caution' },
    ],
  },
  {
    icao: 'KCMA', name: 'Camarillo', spoken: 'Camarillo', lat: 34.2138, lon: -119.0944, elev: 77, tpa: 877, magVar: 14,
    towered: true, towerHours: '0700–2100 local. Closed: CTAF 128.2, Class G; land Rwy 8 if able.',
    runways: [
      { id: '26', pattern: 'L', note: '6,013′' },
      { id: '08', pattern: 'R', note: '6,013′ · RIGHT traffic' },
    ],
    wx: { label: 'ATIS', mhz: '126.025', note: '805-384-9294' }, tower: '128.200', ground: '121.800', ctaf: '128.200',
    approachName: 'Point Mugu Approach',
    approach: [{ label: 'Approach', mhz: '124.700' }],
    freqs: [{ label: 'Clearance', mhz: '120.750' }, { label: 'UNICOM', mhz: '122.950' }],
    hazards: [
      { text: 'Single-engine TPA 800′ AGL (877′ MSL).', level: 'caution' },
      { text: 'Point Mugu NAS 6 NM south, Oxnard 6 NM west — stay with Point Mugu Approach.', level: 'caution' },
      { text: 'Ultralights in the southwest quadrant. Wildlife on and near the airport.', level: 'caution' },
      { text: 'Coastal marine layer — check the METAR before departing the valley.', level: 'caution' },
    ],
  },
  {
    icao: 'KVIS', name: 'Visalia Municipal', spoken: 'Visalia', lat: 36.3186, lon: -119.3928, elev: 293, tpa: 1300, magVar: 14,
    towered: false,
    runways: [
      { id: '30', pattern: 'L', note: '6,562′ · calm-wind runway' },
      { id: '12', pattern: 'L', note: '6,562′' },
    ],
    wx: { label: 'AWOS-3PT', mhz: '119.925', note: '559-651-2418' }, ctaf: '123.050',
    approachName: 'Fresno Approach',
    approach: [{ label: 'Approach / Clearance', mhz: '118.500' }],
    hazards: [
      { text: 'Departing Rwy 12: no downwind turn until reaching pattern altitude.', level: 'caution' },
      { text: 'Pattern altitude not published — standard 1,000′ AGL (about 1,300′ MSL).', level: 'caution' },
    ],
  },
];

// ---------- GPS math ----------
const R_NM = 3440.065;
const rad = (d: number) => (d * Math.PI) / 180;
const deg = (r: number) => (r * 180) / Math.PI;

export function distanceNm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const dLat = rad(lat2 - lat1), dLon = rad(lon2 - lon1);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R_NM * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Initial true bearing from point 1 to point 2, 0–360. */
export function bearing(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const y = Math.sin(rad(lon2 - lon1)) * Math.cos(rad(lat2));
  const x = Math.cos(rad(lat1)) * Math.sin(rad(lat2)) - Math.sin(rad(lat1)) * Math.cos(rad(lat2)) * Math.cos(rad(lon2 - lon1));
  return (deg(Math.atan2(y, x)) + 360) % 360;
}

/** Point `nm` away from (lat, lon) on true bearing `brg`. */
export function destination(lat: number, lon: number, brg: number, nm: number): { lat: number; lon: number } {
  const d = nm / R_NM, b = rad(brg), p1 = rad(lat), l1 = rad(lon);
  const p2 = Math.asin(Math.sin(p1) * Math.cos(d) + Math.cos(p1) * Math.sin(d) * Math.cos(b));
  const l2 = l1 + Math.atan2(Math.sin(b) * Math.sin(d) * Math.cos(p1), Math.cos(d) - Math.sin(p1) * Math.sin(p2));
  return { lat: deg(p2), lon: ((deg(l2) + 540) % 360) - 180 };
}

const CARD = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'] as const;
const CARD_WORD: Record<(typeof CARD)[number], string> = { N: 'north', NE: 'northeast', E: 'east', SE: 'southeast', S: 'south', SW: 'southwest', W: 'west', NW: 'northwest' };
export function cardinal(brg: number): (typeof CARD)[number] { return CARD[Math.round(((brg % 360) + 360) % 360 / 45) % 8]; }
export function cardinalWord(brg: number): string { return CARD_WORD[cardinal(brg)]; }

export const msToKt = (ms: number) => ms * 1.943844;
export const mToFt = (m: number) => m * 3.28084;

export type Phase = 'enroute' | 'inbound' | 'pattern' | 'ground';
export function phaseFor(nm: number | null): Phase | null {
  if (nm === null) return null;
  if (nm > 15) return 'enroute';
  if (nm > 6) return 'inbound';
  if (nm > 1.2) return 'pattern';
  return 'ground';
}
export const PHASE_LABEL: Record<Phase, string> = { enroute: 'En route', inbound: 'Inbound', pattern: 'Pattern', ground: 'On the ground' };

/** "10 miles northwest" for radio calls. */
export function spokenPosition(nm: number | null, fromAirportBrg: number | null): string {
  if (nm === null || fromAirportBrg === null) return '[__] miles [direction]';
  if (nm < 1.5) return `one mile ${cardinalWord(fromAirportBrg)}`;
  return `${Math.round(nm)} miles ${cardinalWord(fromAirportBrg)}`;
}

/** Altitude rounded to the nearest 100, as spoken: "three thousand five hundred" is read from "3,500". */
export function spokenAlt(ft: number | null): string | null {
  if (ft === null || !Number.isFinite(ft)) return null;
  return (Math.round(ft / 100) * 100).toLocaleString('en-US');
}

export const ATIS_LETTERS = ['Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo', 'Foxtrot', 'Golf', 'Hotel', 'India', 'Juliett', 'Kilo', 'Lima', 'Mike', 'November', 'Oscar', 'Papa', 'Quebec', 'Romeo', 'Sierra', 'Tango', 'Uniform', 'Victor', 'Whiskey', 'X-ray', 'Yankee', 'Zulu'];

// ---------- radio calls ----------
export interface CallCtx {
  callsign: string;            // "Skyhawk 733XZ"
  runway: KbRunway;
  nm: number | null;
  fromBrg: number | null;      // bearing from airport to aircraft (true)
  altFt: number | null;
  atis: string | null;         // "Bravo"
  destination?: string;        // for flight following
}
export interface Call { id: string; title: string; phase: Phase | 'depart' | 'ff' | 'wx'; to: string; freq?: string; text: string; tip?: string }

const sideWord = (s: Side) => (s === 'L' ? 'left' : 'right');

export function buildCalls(a: KbAirport, c: CallCtx): Call[] {
  const pos = spokenPosition(c.nm, c.fromBrg);
  const alt = spokenAlt(c.altFt);
  const rw = c.runway.id, side = sideWord(c.runway.pattern);
  const withInfo = c.atis ? ` with information ${c.atis}` : ' with the weather';
  const calls: Call[] = [];
  const wxLabel = a.wx.label;

  calls.push({
    id: 'wx', phase: 'enroute', title: `Get the weather (${wxLabel})`, to: wxLabel, freq: a.wx.mhz,
    text: `Listen to ${a.spoken} ${wxLabel} on ${a.wx.mhz}${a.wx.note ? ` (phone ${a.wx.note})` : ''}. Note wind, altimeter${a.towered ? ' and the ATIS letter' : ''}, then pick the runway.`,
    tip: a.towered ? 'Set the ATIS letter below so tower calls include it.' : `Field ${a.elev.toLocaleString()}′, pattern ${a.tpa.toLocaleString()}′ MSL.`,
  });

  if (a.towered && a.tower) {
    const twr = `${a.spoken} Tower`;
    calls.push({
      id: 'inbound', phase: 'inbound', title: 'Initial call to tower', to: twr, freq: a.tower,
      text: `${twr}, ${c.callsign}, ${pos}${alt ? `, ${alt}` : ''}, inbound for landing${withInfo}.`,
      tip: 'Call about 10 miles out, before entering Class D. Wait for tower to answer with your callsign.',
    });
    calls.push({
      id: 'pattern', phase: 'pattern', title: `Report ${side} downwind ${rw}`, to: twr, freq: a.tower,
      text: `${c.callsign}, ${side} downwind runway ${rw}.`,
      tip: `Only when tower asked you to report. Pattern ${a.tpa.toLocaleString()}′ MSL.`,
    });
    calls.push({ id: 'base', phase: 'pattern', title: `Report ${side} base ${rw}`, to: twr, freq: a.tower, text: `${c.callsign}, ${side} base runway ${rw}.` });
    calls.push({ id: 'final', phase: 'pattern', title: `Final ${rw}`, to: twr, freq: a.tower, text: `${c.callsign}, final runway ${rw}${c.nm !== null ? '' : ''}.`, tip: 'Read back the landing clearance: "Cleared to land runway ' + rw + ', ' + c.callsign + '."' });
    if (a.ground) {
      calls.push({
        id: 'clear', phase: 'ground', title: 'Clear of the runway', to: `${a.spoken} Ground`, freq: a.ground,
        text: `${a.spoken} Ground, ${c.callsign}, clear of runway ${rw} at [taxiway], taxi to parking.`,
        tip: 'Switch to ground only when tower says so, or once fully across the hold-short line.',
      });
      calls.push({
        id: 'taxi', phase: 'depart', title: 'Taxi for departure', to: `${a.spoken} Ground`, freq: a.ground,
        text: `${a.spoken} Ground, ${c.callsign}, at [parking], ready to taxi${withInfo}, VFR departing to the [direction].`,
      });
    }
    calls.push({ id: 'takeoff', phase: 'depart', title: 'Ready for takeoff', to: twr, freq: a.tower, text: `${twr}, ${c.callsign}, holding short runway ${rw}, ready for departure, [direction] departure.` });
  } else {
    const traffic = `${a.spoken} traffic`;
    const ctaf = a.ctaf;
    calls.push({
      id: 'inbound', phase: 'inbound', title: 'Inbound (~10 NM)', to: traffic, freq: ctaf,
      text: `${traffic}, ${c.callsign}, ${pos}${alt ? `, ${alt}` : ''}, inbound for landing runway ${rw}, ${a.spoken}.`,
      tip: `Plan to be at ${a.tpa.toLocaleString()}′ MSL before entering the pattern.`,
    });
    calls.push({ id: 'pattern', phase: 'pattern', title: `Entering ${side} downwind ${rw} (45°)`, to: traffic, freq: ctaf, text: `${traffic}, ${c.callsign}, entering ${side} downwind runway ${rw}, ${a.spoken}.` });
    calls.push({ id: 'base', phase: 'pattern', title: `Turning ${side} base`, to: traffic, freq: ctaf, text: `${traffic}, ${c.callsign}, turning ${side} base runway ${rw}, ${a.spoken}.` });
    calls.push({ id: 'final', phase: 'pattern', title: 'Turning final', to: traffic, freq: ctaf, text: `${traffic}, ${c.callsign}, final runway ${rw}, full stop, ${a.spoken}.` });
    calls.push({ id: 'clear', phase: 'ground', title: 'Clear of the runway', to: traffic, freq: ctaf, text: `${traffic}, ${c.callsign}, clear of runway ${rw}, ${a.spoken}.` });
    calls.push({ id: 'taxi', phase: 'depart', title: 'Taxiing out', to: traffic, freq: ctaf, text: `${traffic}, ${c.callsign}, taxiing to runway ${rw}, ${a.spoken}.` });
    calls.push({ id: 'takeoff', phase: 'depart', title: 'Departing', to: traffic, freq: ctaf, text: `${traffic}, ${c.callsign}, departing runway ${rw}, [straight out / ${side} crosswind] departure, ${a.spoken}.` });
    calls.push({ id: 'leave', phase: 'depart', title: 'Leaving the pattern', to: traffic, freq: ctaf, text: `${traffic}, ${c.callsign}, leaving the pattern to the [direction], ${a.spoken}.` });
  }

  if (a.approach?.length && a.approachName) {
    const ap = a.approach[0];
    calls.push({
      id: 'ff1', phase: 'ff', title: `Flight following — ${a.approachName}`, to: a.approachName, freq: ap.mhz,
      text: `${a.approachName}, ${c.callsign}, request VFR flight following.`,
      tip: 'Wait for "go ahead", then give the full request below.',
    });
    calls.push({
      id: 'ff2', phase: 'ff', title: 'Flight following — details', to: a.approachName, freq: ap.mhz,
      text: `${c.callsign}, Cessna 172 slash G, ${pos} of ${a.spoken}, ${alt ?? '[altitude]'}, ${alt ? 'climbing to [altitude], ' : ''}request flight following to ${c.destination || '[destination]'}.`,
    });
  }
  return calls;
}

/** A blank custom airport for the Custom tab. */
export function blankCustom(): KbAirport {
  return { icao: '', name: 'Custom airport', spoken: '', lat: null, lon: null, elev: 0, tpa: 1000, magVar: 13, towered: false,
    runways: [{ id: '', pattern: 'L' }], wx: { label: 'AWOS', mhz: '' }, ctaf: '', tower: '', ground: '', approach: [{ label: 'Approach', mhz: '' }], approachName: '', hazards: [], custom: true };
}

// ---------- data age (FAA 56-day chart cycle) ----------
export const DATA_EFFECTIVE = '2026-11-26';
export function dataAgeDays(today: Date, effective = DATA_EFFECTIVE): number {
  return Math.floor((today.getTime() - Date.parse(effective + 'T00:00:00Z')) / 86400e3);
}

// ---------- density altitude ----------
/** Pressure and density altitude from field elevation (ft), OAT (°C) and altimeter (inHg). */
export function densityAltitude(elevFt: number, oatC: number, altimeterInHg: number): { pa: number; da: number; isaC: number } {
  const pa = elevFt + (29.92 - altimeterInHg) * 1000;
  const isaC = 15 - (2 * pa) / 1000;
  const da = pa + 120 * (oatC - isaC);
  return { pa: Math.round(pa), da: Math.round(da), isaC: Math.round(isaC * 10) / 10 };
}
export const fToC = (f: number) => ((f - 32) * 5) / 9;

// ---------- top of descent ----------
/** Where to start down from `altFt` to `targetFt`: by the 3:1 rule and by a fixed descent rate at the groundspeed. */
export function topOfDescent(altFt: number, targetFt: number, gsKt: number | null, fpm = 500): { lose: number; nm3to1: number; minutes: number; nmAtRate: number | null } {
  const lose = Math.max(0, altFt - targetFt);
  const minutes = lose / fpm;
  return { lose: Math.round(lose), nm3to1: Math.round((lose / 1000) * 3 * 10) / 10, minutes: Math.round(minutes * 10) / 10, nmAtRate: gsKt ? Math.round(((minutes * gsKt) / 60) * 10) / 10 : null };
}

// ---------- nearest of the loaded airports ----------
export function nearestAirport(list: KbAirport[], lat: number, lon: number): { apt: KbAirport; nm: number; toBrg: number; fromBrg: number } | null {
  let best: { apt: KbAirport; nm: number; toBrg: number; fromBrg: number } | null = null;
  for (const a of list) {
    if (a.lat === null || a.lon === null) continue;
    const nm = distanceNm(lat, lon, a.lat, a.lon);
    if (!best || nm < best.nm) best = { apt: a, nm, toBrg: bearing(lat, lon, a.lat, a.lon), fromBrg: bearing(a.lat, a.lon, lat, lon) };
  }
  return best;
}

export function maydayText(o: { facility: string; callsign: string; position: string; altFt: number | null; souls: string; fuel: string }): string {
  const alt = spokenAlt(o.altFt);
  return `Mayday, Mayday, Mayday. ${o.facility || '[facility]'}, ${o.callsign}, ${o.position}, ${alt ?? '[altitude]'}, [nature of emergency], [intentions], ${o.souls || '[#]'} souls on board, ${o.fuel || '[#]'} hours of fuel.`;
}

/** A squawk code: four digits 0–7. */
export const validSquawk = (s: string) => /^[0-7]{4}$/.test(s);

// ---------- N733XZ numbers (from the owner's ForeFlight aircraft profile, Dec 2026) ----------
export const N733XZ = {
  type: '172N Superhawk (Penn Yan)', equipment: '/G', serial: '17268643',
  bestGlideKias: 65, glideRatio: 9,
  climb: { maxRateKias: 73, tas: 83, gph: 13, fpm: 600 },
  cruise: { tas: 120, gph: 10, defaultAlt: 6500 },
  descent: { kias: 112, tas: 115, gph: 7.5, fpm: 500 },
  ceiling: 12000,
  weights: { empty: 1577, emptyCg: 38.3, maxRamp: 2558, maxTakeoff: 2550, maxLanding: 2550, maxZeroFuel: 2550 },
  fuel: { type: '100LL', usable: 40, taxi: 1.5, reserve: 7.5 },
};

/** Still-air glide distance in NM from a height above the ground. */
export function glideNm(heightAglFt: number, ratio = N733XZ.glideRatio): number {
  return Math.max(0, (heightAglFt * ratio) / 6076.12);
}

// ---------- legs: from one airport to another ----------
export type Tab = 'depart' | 'enroute' | 'arrival' | 'pattern';
export const TAB_LABEL: Record<Tab, string> = { depart: '1. Departure / Taxi', enroute: '2. En route / FF', arrival: '3. Arrival / Inbound', pattern: '4. Pattern / Landing' };
export interface LegCall extends Call { tab: Tab; airport: string }

/** After takeoff the same radar facility answers as "Departure": "Bakersfield Approach" → "Bakersfield Departure". */
export const departureName = (a: KbAirport): string => (a.approachName ? a.approachName.replace(/Approach$/, 'Departure') : '');

/** Departure calls at `from`, flight following, and arrival calls at `to`, with live position relative to each. */
export function buildLegCalls(from: KbAirport, to: KbAirport, cFrom: CallCtx, cTo: CallCtx): LegCall[] {
  const dep = buildCalls({ ...from, approachName: departureName(from) || from.approachName }, { ...cFrom, destination: to.spoken || to.icao });
  const arr = buildCalls(to, cTo);
  const out: LegCall[] = [];
  out.push({ id: 'dwx', phase: 'depart', tab: 'depart', airport: from.icao, title: `Departure weather (${from.wx.label})`, to: from.wx.label, freq: from.wx.mhz,
    text: `Listen to ${from.spoken} ${from.wx.label} on ${from.wx.mhz}${from.wx.note ? ` (phone ${from.wx.note})` : ''}. Note wind, altimeter${from.towered ? ' and the ATIS letter' : ''}, then pick the runway.`,
    tip: `Field ${from.elev.toLocaleString()}′. Check density altitude below.` });
  for (const c of dep) if (c.phase === 'depart') out.push({ ...c, tab: 'depart', airport: from.icao });
  if (from.towered) out.push({ id: 'handoff', phase: 'depart', tab: 'depart', airport: from.icao, title: 'Leaving Class D', to: departureName(from) || `${from.spoken} Tower`, freq: from.approach?.[0]?.mhz || from.tower,
    text: `Expect "frequency change approved" from ${from.spoken} Tower as you leave the upwind. Then call ${departureName(from) || 'departure'} for flight following.` });
  for (const c of dep) if (c.phase === 'ff') out.push({ ...c, id: 'd' + c.id, tab: 'enroute', airport: from.icao });
  for (const c of arr) {
    if (c.id === 'wx') out.push({ ...c, id: 'awx', title: `${to.icao} weather (${to.wx.label})`, tab: 'arrival', airport: to.icao });
    else if (c.phase === 'inbound') out.push({ ...c, tab: 'arrival', airport: to.icao });
    else if (c.phase === 'pattern' || c.phase === 'ground') out.push({ ...c, tab: 'pattern', airport: to.icao });
  }
  return out;
}

export type Stage = 'depart' | 'enroute' | 'arrival' | 'pattern' | 'landed';
/** Where we are on the leg, from distances to the departure and destination airports. */
export function legStage(dFrom: number | null, dTo: number | null, gsKt: number | null): Stage | null {
  if (dTo !== null && dTo <= 1.2) return gsKt !== null && gsKt < 35 ? 'landed' : 'pattern';
  if (dTo !== null && dTo <= 6) return 'pattern';
  if (dTo !== null && dTo <= 20) return 'arrival';
  if (dFrom !== null && dFrom <= 6) return 'depart';
  if (dFrom === null && dTo === null) return null;
  return 'enroute';
}

/** Distance-triggered call prompts, in the order they happen on a leg. */
export interface Trigger { id: string; callId: string; side: 'from' | 'to'; when: (dFrom: number, dTo: number, gs: number | null) => boolean }
export function legTriggers(from: KbAirport): Trigger[] {
  return [
    { id: 'taxi', callId: 'taxi', side: 'from', when: (f, _t, gs) => f <= 0.6 && gs !== null && gs < 25 },
    { id: 'leave', callId: from.towered ? 'handoff' : 'leave', side: 'from', when: (f) => f >= (from.towered ? 1.5 : 2.5) },
    { id: 'ff', callId: 'dff1', side: 'from', when: (f, t) => f >= 6 && t > 20 },
    { id: 'awx', callId: 'awx', side: 'to', when: (_f, t) => t <= 20 },
    { id: 'inbound', callId: 'inbound', side: 'to', when: (_f, t) => t <= 10 },
    { id: 'pattern', callId: 'pattern', side: 'to', when: (_f, t) => t <= 4 },
    { id: 'clear', callId: 'clear', side: 'to', when: (_f, t, gs) => t <= 0.6 && gs !== null && gs < 25 },
  ];
}
/**
 * Which prompt to show now. Earlier ones that are already past are marked done quietly,
 * so starting GPS mid-flight shows only the latest call, not a pile of old ones.
 */
export function nextTrigger(trs: Trigger[], done: string[], dFrom: number, dTo: number, gs: number | null): { show: Trigger | null; done: string[] } {
  const due = trs.filter((t) => !done.includes(t.id) && t.when(dFrom, dTo, gs));
  if (!due.length) return { show: null, done };
  const last = due[due.length - 1];
  const idx = trs.indexOf(last);
  const nd = [...new Set([...done, ...trs.slice(0, idx + 1).map((t) => t.id)])];
  return { show: last, done: nd };
}

/** COM presets for the stage of the leg: COM1 working frequencies, COM2 weather over guard. */
export function comPresets(stage: Stage | null, from: KbAirport, to: KbAirport): { c1a: string; c1s: string; c2a: string; c2s: string; l1a: string; l1s: string; l2a: string; l2s: string } {
  const ap = (a: KbAirport) => a.approach?.[0]?.mhz ?? '';
  const apName = (a: KbAirport) => (a.approachName ? a.approachName.replace(' Approach', ' App') : 'Approach');
  const depName = (a: KbAirport) => (a.approachName ? a.approachName.replace(' Approach', ' Dep') : 'Departure');
  if (!stage || stage === 'depart') {
    return from.towered
      ? { c1a: from.ground ?? '', l1a: `${from.icao} Ground`, c1s: from.tower ?? '', l1s: `${from.icao} Tower`, c2a: from.wx.mhz, l2a: `${from.icao} ${from.wx.label}`, c2s: '121.500', l2s: 'Guard' }
      : { c1a: from.ctaf ?? '', l1a: `${from.icao} CTAF`, c1s: ap(from), l1s: depName(from), c2a: from.wx.mhz, l2a: `${from.icao} ${from.wx.label}`, c2s: '121.500', l2s: 'Guard' };
  }
  if (stage === 'enroute') {
    const c1a = ap(from) || ap(to), l1a = ap(from) ? depName(from) : apName(to);
    // next frequency you'll need: the destination's approach, or its CTAF/tower if it's the same approach
    const same = ap(to) === c1a;
    const c1s = same ? ((to.towered ? to.tower : to.ctaf) ?? '') : ap(to);
    const l1s = same ? `${to.icao} ${to.towered ? 'Tower' : 'CTAF'}` : apName(to);
    return { c1a, l1a, c1s, l1s, c2a: to.wx.mhz, l2a: `${to.icao} ${to.wx.label}`, c2s: '121.500', l2s: 'Guard' };
  }
  // arrival / pattern / landed
  return to.towered
    ? { c1a: stage === 'landed' ? (to.ground ?? '') : (to.tower ?? ''), l1a: stage === 'landed' ? `${to.icao} Ground` : `${to.icao} Tower`, c1s: stage === 'landed' ? '' : (to.ground ?? ''), l1s: stage === 'landed' ? '' : `${to.icao} Ground`, c2a: to.wx.mhz, l2a: `${to.icao} ${to.wx.label}`, c2s: '121.500', l2s: 'Guard' }
    : { c1a: stage === 'arrival' ? (ap(to) || to.ctaf || '') : (to.ctaf ?? ''), l1a: stage === 'arrival' && ap(to) ? apName(to) : `${to.icao} CTAF`, c1s: stage === 'arrival' ? (to.ctaf ?? '') : '', l1s: stage === 'arrival' ? `${to.icao} CTAF` : '', c2a: to.wx.mhz, l2a: `${to.icao} ${to.wx.label}`, c2s: '121.500', l2s: 'Guard' };
}

/** Carb heat reminder: arriving or in the pattern, 2,500 ft above the destination field or lower. */
export function carbHeatDue(stage: Stage | null, altFt: number | null, fieldElev: number): boolean {
  if (altFt === null || (stage !== 'arrival' && stage !== 'pattern')) return false;
  return altFt - fieldElev <= 2500;
}
