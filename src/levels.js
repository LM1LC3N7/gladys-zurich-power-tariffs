// -----------------------------------------------------------------------------
// Figures of a whole day of quarters and the price level of each quarter.
// Pure.
//
// The level is relative to the day: the `cheap` cheapest quarters are
// "cheap" (ties: the earlier one first), the `expensive` dearest are
// "expensive" (ties: the earlier one first), every other one "normal". A
// quarter at the day's highest price is never cheap and one at its lowest
// never expensive: a flat day (a standard tariff, the fallback) is all
// normal. A quarter both among the cheapest and the dearest (more quarters
// asked than the day has) is cheap.
// -----------------------------------------------------------------------------

export const LEVELS = ['cheap', 'normal', 'expensive'];

const round = (v) => Math.round(v * 1e5) / 1e5;

/** `{ min, max, average }` of a complete day (values all numbers), else undefined. */
export function statsOf(values) {
  if (!Array.isArray(values) || values.length === 0) return undefined;
  if (values.some((v) => typeof v !== 'number' || !Number.isFinite(v))) return undefined;
  let min = Infinity;
  let max = -Infinity;
  let sum = 0;
  for (const v of values) {
    if (v < min) min = v;
    if (v > max) max = v;
    sum += v;
  }
  return { min, max, average: round(sum / values.length) };
}

/** The level of every quarter of a complete day, else undefined. */
export function levelsOf(values, cheap, expensive) {
  const stats = statsOf(values);
  if (!stats) return undefined;
  const levels = new Array(values.length).fill('normal');
  const order = values.map((v, i) => i);
  const dearFirst = [...order].sort((a, b) => values[b] - values[a] || a - b);
  for (const i of dearFirst.slice(0, expensive)) {
    if (values[i] > stats.min) levels[i] = 'expensive';
  }
  const cheapFirst = [...order].sort((a, b) => values[a] - values[b] || a - b);
  for (const i of cheapFirst.slice(0, cheap)) {
    if (values[i] < stats.max) levels[i] = 'cheap';
  }
  return levels;
}
