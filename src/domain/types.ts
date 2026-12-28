// Core data model. All timestamps are stored as UTC ISO-8601 strings.
// Meter readings are stored as integer hundredths (123.4 -> 12340) so math is exact.
// Money is stored as integer cents.

export type Role = 'admin' | 'pilot';

export interface Member {
  id: string;
  name: string;
  initials: string;
  role: Role;
  active: boolean;
  email: string; // display only in demo; future invite target
  // Removed members stay in the data so past bookings, flights and statements keep their name.
  removed?: boolean;
  removedAt?: string;
  removedBy?: string;
}

export type BookingStatus = 'confirmed' | 'checked_out' | 'completed' | 'canceled' | 'no_show';

export interface Booking {
  id: string;
  pilotId: string;
  startUtc: string;
  endUtc: string;
  destination: string;
  notes: string;
  status: BookingStatus;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  version: number;
  checkedOutAt?: string;
  checkedOutBy?: string;
  returnedAt?: string;
  returnedBy?: string;
  returnNote?: string;
  fuelToppedOff?: boolean;
  canceledAt?: string;
  canceledBy?: string;
  cancelReason?: string;
  noShowAt?: string;
  noShowBy?: string;
  // Set when the aircraft has been returned but no flight record exists yet.
  flightRecordNeeded?: boolean;
  // Set by the server once a reminder / overdue notice has gone out, so it is sent only once.
  remindedAt?: string;
  overdueNotifiedAt?: string;
}

export interface MaintenanceBlock {
  id: string;
  title: string;
  startUtc: string;
  endUtc: string;
  notes: string;
  status: 'scheduled' | 'ended' | 'canceled';
  createdBy: string;
  createdAt: string;
  endedAt?: string;
  endedBy?: string;
}

export type IssueUrgency = 'low' | 'medium' | 'high' | 'grounding';
export type IssueStatus = 'open' | 'investigating' | 'deferred' | 'resolved';

export interface IssueHistory {
  at: string;
  by: string;
  status: IssueStatus;
  note: string;
}

export interface Issue {
  id: string;
  title: string;
  description: string;
  urgency: IssueUrgency;
  status: IssueStatus;
  reportedBy: string;
  reportedAt: string;
  photoDataUrl?: string; // demo only, stays in this browser
  history: IssueHistory[];
  restrictionId?: string;
}

// An operational restriction is separate from the calendar. Only an admin can clear it,
// with a recorded reason. Clearing is an operational decision, not a maintenance sign-off.
export interface Restriction {
  id: string;
  level: 'grounded' | 'caution';
  reason: string;
  createdBy: string;
  createdAt: string;
  issueId?: string;
  clearedAt?: string;
  clearedBy?: string;
  clearReason?: string;
}

export interface Revision {
  at: string;
  by: string;
  reason: string;
  previous: Partial<FlightRecord>;
}

export interface FlightRecord {
  id: string;
  bookingId: string;
  pilotId: string;
  flightDate: string; // YYYY-MM-DD in aircraft base time zone
  route: string;
  hobbsStart: number | null; // hundredths
  hobbsEnd: number | null;
  tachStart: number | null;
  tachEnd: number | null;
  fuelGallons: number | null; // hundredths of a gallon
  fuelCostCents: number | null;
  notes: string;
  flags: string[];
  submissionKey: string;
  createdAt: string;
  createdBy: string;
  revisions: Revision[];
  voided?: boolean;
  /** Pilot view only: stands in for other pilots' flights so the latest Hobbs/tach are known. Not a real record. */
  meterOnly?: boolean;
}

export interface AircraftSettings {
  appName: string;
  tailNumber: string;
  model: string;
  homeAirport: string;
  photoDataUrl?: string;
  timeZone: string;
  bufferMinutes: number;
  hobbsEnabled: boolean;
  tachEnabled: boolean;
  earlyCheckoutMinutes: number;
  rateCentsPerHour: number;
  rateBasis: 'hobbs' | 'tach';
  fuelPolicy: 'pilot_pays_at_pump' | 'add_to_statement';
  topOffRequired: boolean;
  /** Standing requirements shown to every pilot on Home, one per line (e.g. "Only authorized pilots may fly 733XZ"). */
  pilotNotes?: string;
  /** Short label for the Home note chip, e.g. "Authorized Pilots Only". */
  pilotNotesTitle?: string;
  /** ADS-B transponder code (6 hex digits) used to find flight paths. Blank = work it out from the tail number. */
  icao24?: string;
}

export interface AuditEntry {
  id: string;
  at: string;
  actorId: string;
  action: string;
  entityType: 'booking' | 'maintenance' | 'issue' | 'restriction' | 'flight' | 'settings' | 'member' | 'demo' | 'inspection';
  entityId?: string;
  summary: string;
  before?: unknown;
  after?: unknown;
}

export type InspectionKind = 'tach' | 'months' | 'days' | 'yearEnd';

export interface InspectionRecord {
  date: string;          // YYYY-MM-DD, aircraft base time zone
  tach: number | null;   // hundredths
  hobbs?: number | null; // hundredths
  notes: string;
  by: string;            // member who recorded it
  at: string;            // when it was recorded (UTC)
}

/**
 * A recurring inspection or check. Tracking only: the aircraft logbooks are the official record.
 * tach: every `interval` tach hours · months: `interval` calendar months (due end of month)
 * days: every `interval` days · yearEnd: due Dec 31 of the year after the last one
 */
export interface Inspection {
  id: string;
  name: string;
  kind: InspectionKind;
  interval: number;
  active: boolean;
  builtIn: boolean;
  pilotsCanRecord: boolean;
  lastDate: string | null;
  lastTach: number | null;
  /** Admin override for when it's next due (e.g. a mechanic set a different due point). Cleared when a new one is recorded. */
  nextDate?: string | null;
  nextTach?: number | null;
  history: InspectionRecord[];
  notified?: 'soon' | 'overdue' | null; // server bookkeeping so each alert goes out once
}

export interface DbState {
  schemaVersion: number;
  members: Member[];
  bookings: Booking[];
  maintenance: MaintenanceBlock[];
  issues: Issue[];
  restrictions: Restriction[];
  flights: FlightRecord[];
  settings: AircraftSettings;
  audit: AuditEntry[];
  inspections: Inspection[];
  savedAt: string;
}

export interface BookingInput {
  pilotId: string;
  startUtc: string;
  endUtc: string;
  destination: string;
  notes: string;
}

export interface FlightInput {
  bookingId: string;
  pilotId: string;
  flightDate: string;
  route: string;
  hobbsStart: number | null;
  hobbsEnd: number | null;
  tachStart: number | null;
  tachEnd: number | null;
  fuelGallons: number | null;
  fuelCostCents: number | null;
  notes: string;
  submissionKey: string;
}
