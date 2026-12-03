// -----------------------------------------------------------------------------
// Constants: identity, source, schedule, limits.
// -----------------------------------------------------------------------------

import { readFileSync } from 'node:fs';

// Read from package.json: the Release workflow bumps it, never this file.
export const VERSION = JSON.parse(
  readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
).version;

// The integration's own User-Agent, on every request (never a browser's).
export const USER_AGENT = `gladys-zurich-power-tariffs/${VERSION} (+https://github.com/LM1LC3N7/gladys-zurich-power-tariffs)`;

// EKZ Tariffs API (official OpenAPI description), public endpoint, no key.
export const API_URL = 'https://api.tariffs.ekz.ch/v1/tariffs';

export const SECOND = 1000;
export const MINUTE = 60 * SECOND;
export const QUARTER = 15 * MINUTE;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;

// EKZ publishes the dynamic tariffs of tomorrow "daily until 18:00": tomorrow
// is read from READ_HOUR:READ_MINUTE (local time of Zurich), then again every
// RETRY_TOMORROW until it comes or the day starts.
export const READ_HOUR = 18;
export const READ_MINUTE = 5;
// The standard tariff of tomorrow is read from 23:30 (minute of the day), for a dynamic day
// still missing: it is not shown before the deadline, only ready at midnight.
export const PREFETCH_MINUTE = 23 * 60 + 30;
export const RETRY_TOMORROW = 30 * MINUTE;
// A day that has started without its prices: asked again every RETRY_TODAY.
export const RETRY_TODAY = HOUR;
// A failed request (network, deadline, unreadable answer): asked again after
// RETRY_MIN, doubling up to RETRY_MAX (RETRY_TOMORROW for tomorrow).
export const RETRY_MIN = 5 * MINUTE;
export const RETRY_MAX = HOUR;
// After a 429 or a 5xx: what EKZ asks (Retry-After), at least PAUSE_MIN,
// doubling on each one in a row up to PAUSE_MAX. Kept in /data.
export const PAUSE_MIN = MINUTE;
export const PAUSE_MAX = 6 * HOUR;
// Requests go one after the other, at least REQUEST_GAP apart.
export const REQUEST_GAP = 5 * SECOND;

// The states and the scene events follow the quarters: the loop wakes at
// each quarter (TICK_LATE after it) and at least every TICK.
export const TICK = 60 * SECOND;
export const TICK_LATE = 2 * SECOND;
// A level change seen after a gap longer than this (integration stopped) is
// not announced: it is no longer news.
export const EVENT_MAX_AGE = 2 * HOUR;

// getConfig() that failed: retried, doubling.
export const CONFIG_RETRY_MIN = 10 * SECOND;
export const CONFIG_RETRY_MAX = 10 * MINUTE;
// /data unreadable: read again on its own timer; a start waits for it at most STORE_WAIT.
export const STORE_RETRY = 10 * SECOND;
export const STORE_WAIT = 5 * SECOND;

// Answers bounded in size and time (a day is about 17 kB).
export const MAX_BYTES = 256 * 1024;
export const REQUEST_TIMEOUT = 30 * SECOND;

// Configuration bounds.
export const MAX_TARIFFS = 6;
export const QUARTERS_DEFAULT = 16;
export const QUARTERS_MAX = 48;

export const ACTIONS = { TEST: 'test' };
