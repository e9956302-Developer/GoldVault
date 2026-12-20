/**
 * Reminder scheduling math (SaaS Admin options Phase A, option 1).
 * Pure functions over instants so the repeat/snooze rules are unit
 * tested without a database. All arithmetic is UTC on the stored
 * timestamptz instant: a daily 09:00 PKT reminder stays 09:00 PKT
 * because PKT has no DST and the UTC offset is constant.
 */

export type ReminderRepeat = 'none' | 'daily' | 'weekly' | 'monthly';
export type ReminderStatus = 'pending' | 'done' | 'snoozed';

/**
 * Next occurrence strictly after `after`, stepping from `from` by the
 * repeat interval. Completing a repeating reminder late therefore
 * lands on the first future occurrence, never a past one, and the
 * time-of-day is preserved. Monthly steps clamp to the target
 * month's last day (31 Jan -> 28/29 Feb, then 28/29 Mar — the clamp
 * does not drift back). Returns null for repeat 'none'.
 */
export function nextOccurrence(from: Date, repeat: ReminderRepeat, after: Date): Date | null {
  if (repeat === 'none') return null;
  let next = step(from, repeat);
  // Bounded: a daily reminder completed a year late steps ~365 times.
  for (let i = 0; next.getTime() <= after.getTime() && i < 10000; i++) {
    next = step(next, repeat);
  }
  return next;
}

function step(from: Date, repeat: Exclude<ReminderRepeat, 'none'>): Date {
  const d = new Date(from.getTime());
  if (repeat === 'daily') {
    d.setUTCDate(d.getUTCDate() + 1);
    return d;
  }
  if (repeat === 'weekly') {
    d.setUTCDate(d.getUTCDate() + 7);
    return d;
  }
  // monthly: same day-of-month next month, clamped to its last day.
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + 1);
  const lastDay = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, lastDay));
  return d;
}

/** The instant a reminder next demands attention: snoozed_until while
 *  snoozed, otherwise remind_at. Done reminders demand nothing. */
export function effectiveDueAt(row: {
  status: string;
  remind_at: string | Date;
  snoozed_until: string | Date | null;
}): Date | null {
  if (row.status === 'done') return null;
  const raw = row.status === 'snoozed' && row.snoozed_until ? row.snoozed_until : row.remind_at;
  return raw instanceof Date ? raw : new Date(raw);
}

export type DueBucket = 'overdue' | 'today' | 'upcoming';

/**
 * Due bucket against the caller's local day boundaries. `dayStart` /
 * `dayEnd` are the instants bounding "today" in the admin's timezone
 * (the web page sends its local offset; the API defaults to PKT).
 * A reminder due exactly at dayEnd belongs to tomorrow (upcoming);
 * exactly at dayStart is today, not overdue.
 */
export function dueBucket(dueAt: Date, dayStart: Date, dayEnd: Date): DueBucket {
  if (dueAt.getTime() < dayStart.getTime()) return 'overdue';
  if (dueAt.getTime() < dayEnd.getTime()) return 'today';
  return 'upcoming';
}

/** Day boundaries for a fixed UTC offset (minutes east of UTC, e.g.
 *  PKT = 330) containing `now`. */
export function dayBounds(now: Date, offsetMinutes: number): { dayStart: Date; dayEnd: Date } {
  const shifted = new Date(now.getTime() + offsetMinutes * 60000);
  const startShifted = Date.UTC(
    shifted.getUTCFullYear(), shifted.getUTCMonth(), shifted.getUTCDate(),
  );
  const dayStart = new Date(startShifted - offsetMinutes * 60000);
  return { dayStart, dayEnd: new Date(dayStart.getTime() + 86400000) };
}
