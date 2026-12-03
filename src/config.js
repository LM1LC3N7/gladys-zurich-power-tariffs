// -----------------------------------------------------------------------------
// The configuration the user fills (manifest `config_schema`), normalized: the
// rest of the code never deals with `undefined` or strings from a form.
// -----------------------------------------------------------------------------

import { MAX_TARIFFS, QUARTERS_DEFAULT, QUARTERS_MAX } from './constants.js';
import { TARIFFS, isTariff } from './tariffs.js';

// Defaults: they MUST match the `default` values of the manifest. No default
// tariff: a wrong one would go unnoticed (EKZ cannot tell which one is yours).
export const DEFAULTS = {
  cheap_quarters: QUARTERS_DEFAULT,
  expensive_quarters: QUARTERS_DEFAULT,
};

const ORDER = Object.keys(TARIFFS);

/** A whole number of quarters in 0..QUARTERS_MAX, else the default. */
function quarters(value) {
  if (value === undefined || value === null || value === '') return QUARTERS_DEFAULT;
  const n = Number(value);
  return Number.isInteger(n) && n >= 0 && n <= QUARTERS_MAX ? n : QUARTERS_DEFAULT;
}

/**
 * `{ tariffs, cheap, expensive, unknown }`: the tariffs chosen (an array or a
 * comma-separated string), known ones only, in the order of TARIFFS, at most
 * MAX_TARIFFS; `unknown` counts the values left out.
 */
export function normalizeConfig(raw = {}) {
  const list = Array.isArray(raw?.tariffs) ? raw.tariffs : String(raw?.tariffs ?? '').split(',');
  const asked = new Set(list.map((t) => String(t).trim()).filter(Boolean));
  const known = ORDER.filter((t) => asked.has(t));
  const unknown = [...asked].filter((t) => !isTariff(t)).length;
  return {
    tariffs: known.slice(0, MAX_TARIFFS),
    cheap: quarters(raw?.cheap_quarters),
    expensive: quarters(raw?.expensive_quarters),
    unknown: unknown + Math.max(0, known.length - MAX_TARIFFS),
  };
}
