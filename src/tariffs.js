// -----------------------------------------------------------------------------
// The EKZ tariffs offered, the request of one local day and the reading of
// its answer. Pure.
//
// A tariff is an API `tariff_name` (keys forever: they name the devices and
// the config values). Its price is the CHF_kWh entry of its component
// (`integrated`, `electricity` or `grid`), without VAT. A dynamic tariff has a
// standard counterpart: the tariff that applies, says EKZ, when the dynamic
// one is not published in time.
// -----------------------------------------------------------------------------

import { MINUTE, QUARTER } from './constants.js';
import { localMidnight, nextDate, isoLocal, parseInstant } from './time.js';

/**
 * The tariffs offered. `short` is the device name (30 characters at most);
 * `standard` the fallback of a dynamic tariff.
 */
export const TARIFFS = {
  integrated_400D: {
    component: 'integrated',
    short: 'EKZ 400D dynamic',
    standard: 'integrated_400ST',
  },
  integrated_400D_E: {
    component: 'integrated',
    short: 'EKZ Einsiedeln 400D dynamic',
    standard: 'integrated_400ST_E',
  },
  electricity_dynamic: {
    component: 'electricity',
    short: 'EKZ Energie Dynamisch',
    standard: 'electricity_standard',
  },
  grid_400D_inclFees: {
    component: 'grid',
    short: 'EKZ Netz 400D',
    standard: 'grid_400ST_inclFees',
  },
  grid_400D_inclFees_E: {
    component: 'grid',
    short: 'EKZ Einsiedeln Netz 400D',
    standard: 'grid_400ST_inclFees_E',
  },
  integrated_400ST: { component: 'integrated', short: 'EKZ 400ST' },
  integrated_400ST_E: { component: 'integrated', short: 'EKZ Einsiedeln 400ST' },
  integrated_400F: { component: 'integrated', short: 'EKZ 400F' },
  integrated_400F_E: { component: 'integrated', short: 'EKZ Einsiedeln 400F' },
  integrated_400WP: { component: 'integrated', short: 'EKZ 400WP' },
  integrated_400WP_E: { component: 'integrated', short: 'EKZ Einsiedeln 400WP' },
};

/** The standard counterparts, read only as fallbacks (never offered in the config). */
export const STANDARDS = {
  electricity_standard: { component: 'electricity' },
  grid_400ST_inclFees: { component: 'grid' },
  grid_400ST_inclFees_E: { component: 'grid' },
};

export const isTariff = (name) => Object.hasOwn(TARIFFS, name);
export const isDynamic = (name) => isTariff(name) && typeof TARIFFS[name].standard === 'string';
export const componentOf = (name) => (TARIFFS[name] ?? STANDARDS[name])?.component;

// A price above this (CHF per kWh, without VAT) is not a price: refused.
export const MAX_PRICE = 5;
// A dynamic price can be negative (surplus hours); bounded like the top.
export const MIN_PRICE = -MAX_PRICE;
// At most this many entries in an answer (a day has 92 to 100 quarters).
const MAX_ENTRIES = 400;

/** The request of the local day `date` ("YYYY-MM-DD") of `name`. */
export function dayUrl(base, name, date) {
  const params = new URLSearchParams({
    tariff_name: name,
    start_timestamp: isoLocal(localMidnight(date)),
    end_timestamp: isoLocal(localMidnight(nextDate(date))),
  });
  return `${base}?${params}`;
}

/** The number of quarters of a local day (92, 96 or 100). */
export function quartersOf(date) {
  return Math.round((localMidnight(nextDate(date)) - localMidnight(date)) / QUARTER);
}

export class AnswerError extends Error {
  constructor(message) {
    super(message);
    this.name = 'AnswerError';
  }
}

/** The CHF_kWh value of a component's entries; undefined when absent or not one clear price. */
function kwhPrice(entries) {
  if (!Array.isArray(entries) || entries.length > 10) return undefined;
  const values = entries
    .filter((e) => e && typeof e === 'object' && e.unit === 'CHF_kWh')
    .map((e) => e.value);
  if (values.length === 0) return undefined;
  const [v] = values;
  // A price is a plain number in its range; two different ones are not a price.
  if (typeof v !== 'number' || !Number.isFinite(v) || v < MIN_PRICE || v > MAX_PRICE)
    return undefined;
  if (values.some((x) => x !== v)) return undefined;
  return v;
}

/**
 * The quarters of the local day `date` in an answer of the API:
 * `{ published, values }`, `values[i]` the price of the i-th quarter after
 * local midnight (null when the answer does not give it), `published` the
 * publication instant (ms) or null. Entries of another day, of another length
 * or off the quarter grid are ignored; two different prices for one quarter
 * leave it unknown. Throws AnswerError when the answer is not the API's.
 */
export function parseDay(data, name, date) {
  if (!data || typeof data !== 'object' || Array.isArray(data) || !Array.isArray(data.prices)) {
    throw new AnswerError('unexpected answer (no prices)');
  }
  if (data.prices.length > MAX_ENTRIES)
    throw new AnswerError('unexpected answer (too many prices)');
  const component = componentOf(name);
  const start = localMidnight(date);
  const count = quartersOf(date);
  const values = new Array(count).fill(null);
  const conflict = new Set();
  for (const entry of data.prices) {
    if (!entry || typeof entry !== 'object') continue;
    const from = parseInstant(entry.start_timestamp);
    const to = parseInstant(entry.end_timestamp);
    if (from === undefined || to === undefined || to - from !== QUARTER) continue;
    const offset = from - start;
    if (offset < 0 || offset % QUARTER !== 0) continue;
    const i = offset / QUARTER;
    if (i >= count) continue;
    const price = kwhPrice(entry[component]);
    if (price === undefined) continue;
    if (values[i] !== null && values[i] !== price) conflict.add(i);
    values[i] = price;
  }
  for (const i of conflict) values[i] = null;
  const published = parseInstant(data.publication_timestamp) ?? null;
  return { published, values };
}

/** Whether every quarter of a held day is known. */
export const complete = (day) =>
  Boolean(day) && Array.isArray(day.values) && day.values.every((v) => v !== null);

/**
 * The instant before which the dynamic tariffs of `date` must be published,
 * else the standard tariff applies: midnight in 2026 ("unavailability between
 * 18:00 and 24:00", OpenAPI description), 20:00 the day before from 2027
 * (tariff sheet 2027, "bis 20.00 Uhr am Vortag").
 */
export function deadlineOf(date) {
  const midnight = localMidnight(date);
  return date >= '2027-01-01' ? midnight - 4 * 60 * MINUTE : midnight;
}

/** Whether a held dynamic day counts: every quarter known, published in time. */
export function dynamicApplies(day, date) {
  if (!complete(day)) return false;
  // The publication instant is required by the API; without it, the prices given count.
  return day.published === null || day.published <= deadlineOf(date);
}

/** A held day as kept in /data, checked (or undefined when it is not one). */
export function checkDay(raw, date) {
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.values)) return undefined;
  if (raw.values.length !== quartersOf(date)) return undefined;
  const values = raw.values.map((v) =>
    typeof v === 'number' && Number.isFinite(v) && v >= MIN_PRICE && v <= MAX_PRICE ? v : null,
  );
  const published = Number.isFinite(raw.published) ? raw.published : null;
  return { published, values };
}
