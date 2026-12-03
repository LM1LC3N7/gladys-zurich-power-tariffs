// -----------------------------------------------------------------------------
// Local time of Zurich (Europe/Zurich), from the time zone database of Node
// (Intl). EKZ publishes its tariffs by local day: 96 quarters, 92 on the day
// of the spring change (02:00-02:59 does not exist), 100 on the autumn day
// (02:00-02:59 happens twice). Switzerland changes time at 02:00 or 03:00,
// never at midnight: a local midnight always exists once. Pure functions.
// -----------------------------------------------------------------------------

export const TIME_ZONE = 'Europe/Zurich';
export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;

const formatter = new Intl.DateTimeFormat('en-GB', {
  timeZone: TIME_ZONE,
  hourCycle: 'h23',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  weekday: 'short',
});

const WEEKDAYS = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 };
const pad = (v) => String(v).padStart(2, '0');

/**
 * The local clock of Zurich at `ms`: { y, mo, d, h, mi, weekday (1 = Monday
 * .. 7 = Sunday), date: "YYYY-MM-DD", month: "YYYY-MM" }.
 */
export function local(ms) {
  const out = {};
  for (const { type, value } of formatter.formatToParts(new Date(ms))) {
    out[type] = value;
  }
  const y = Number(out.year);
  const mo = Number(out.month);
  const d = Number(out.day);
  return {
    y,
    mo,
    d,
    h: Number(out.hour),
    mi: Number(out.minute),
    weekday: WEEKDAYS[out.weekday],
    date: `${y}-${pad(mo)}-${pad(d)}`,
    month: `${y}-${pad(mo)}`,
  };
}

/**
 * The instant of a local midnight ("YYYY-MM-DD" of Zurich): it always exists
 * once. Undefined for a malformed date.
 */
export function localMidnight(date) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(date));
  if (!match) return undefined;
  const [y, mo, d] = match.slice(1).map(Number);
  const asUtc = Date.UTC(y, mo - 1, d);
  const check = new Date(asUtc);
  if (check.getUTCMonth() !== mo - 1 || check.getUTCDate() !== d) return undefined;
  for (const offset of [1, 2]) {
    const candidate = asUtc - offset * HOUR;
    const t = local(candidate);
    if (t.date === date && t.h === 0 && t.mi === 0) return candidate;
  }
  return undefined;
}

/** The local date after `date` ("YYYY-MM-DD"). */
export function nextDate(date) {
  const [y, mo, d] = date.split('-').map(Number);
  const next = new Date(Date.UTC(y, mo - 1, d + 1));
  return `${next.getUTCFullYear()}-${pad(next.getUTCMonth() + 1)}-${pad(next.getUTCDate())}`;
}

/** The start of the 15-minute slot holding `ms`. */
export const quarterStart = (ms) => Math.floor(ms / (15 * MINUTE)) * 15 * MINUTE;

/** Strict ISO instant -> ms; undefined when it is not one. */
export function parseInstant(value) {
  if (typeof value !== 'string' || value.length > 40) return undefined;
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,9})?)?(Z|[+-]\d{2}:\d{2})$/.test(value)) {
    return undefined;
  }
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : undefined;
}

/** The ISO text of `ms` in Zurich local time with its offset: "2026-12-03T00:00:00+01:00". */
export function isoLocal(ms) {
  const t = local(ms);
  const wall = Date.UTC(t.y, t.mo - 1, t.d, t.h, t.mi);
  const offset = Math.round((wall - Math.floor(ms / MINUTE) * MINUTE) / MINUTE);
  const sign = offset < 0 ? '-' : '+';
  const abs = Math.abs(offset);
  return `${t.date}T${pad(t.h)}:${pad(t.mi)}:00${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`;
}
