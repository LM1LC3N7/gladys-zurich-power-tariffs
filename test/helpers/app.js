// -----------------------------------------------------------------------------
// The app against the SDK's fake Gladys, a scripted network (fake fetch by
// URL) and a virtual clock that only moves when the test says so (each read
// of the monotonic clock moves 1 µs, so a decision reading it twice is
// caught). Nothing touches the network.
// -----------------------------------------------------------------------------

import { createFakeGladys } from '@gladysassistant/integration-sdk/testing';
import { ZurichTariffsApp } from '../../src/app.js';
import { registerHandlers } from '../../src/handlers.js';
import { createMemoryStore } from '../../src/store.js';
import { localMidnight, nextDate, parseInstant, isoLocal } from '../../src/time.js';
import { componentOf, quartersOf } from '../../src/tariffs.js';

export const SELECTOR = 'zurich-power-tariffs';
export const SECOND = 1000;
export const MINUTE = 60 * SECOND;
export const QUARTER = 15 * MINUTE;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;
export const API = 'https://api.tariffs.ekz.ch/v1/tariffs';
// Thursday 3 December 2026, 10:07 in Zurich (UTC+1).
export const TODAY = '2026-12-03';
export const TOMORROW = '2026-12-04';
export const NOW = Date.parse('2026-12-03T09:07:00Z');
export const DEVICE = (name) => `ext:${SELECTOR}:tariff:${name}`;
export const F = (name, key) => `ext:${SELECTOR}:tariff:${name}:${key}`;

/** The instant of a local time of Zurich on `date` ("HH:MM"). */
export const at = (date, hm) => {
  const [h, m] = hm.split(':').map(Number);
  return localMidnight(date) + h * HOUR + m * MINUTE;
};

/** Lets every pending promise run (a few event-loop turns). */
export async function settle(turns = 20) {
  for (let i = 0; i < turns; i += 1) await new Promise((r) => setImmediate(r));
}

export function createFakeClock(start) {
  const clock = { now: start };
  let nextId = 1;
  const pending = new Map();
  const timers = {
    setTimeout(fn, ms) {
      const id = nextId++;
      pending.set(id, { fn, at: clock.now + Math.max(0, Number(ms) || 0) });
      return id;
    },
    clearTimeout(id) {
      pending.delete(id);
    },
  };
  async function advance(ms) {
    const target = clock.now + ms;
    await settle();
    // A loop of timers due at one instant (a tick that re-arms itself at 0) or
    // far too many timers fail the test at once instead of spinning for minutes.
    let fired = 0;
    let same = 0;
    let last = -1;
    for (;;) {
      let next;
      for (const [id, timer] of pending) {
        if (timer.at <= target && (!next || timer.at < next.timer.at)) next = { id, timer };
      }
      if (!next) break;
      pending.delete(next.id);
      clock.now = Math.max(clock.now, next.timer.at);
      same = clock.now === last ? same + 1 : 0;
      last = clock.now;
      fired += 1;
      if (same > 200 || fired > 20_000) {
        throw new Error(`fake clock: runaway timers (${same} at one instant, ${fired} in all)`);
      }
      next.timer.fn();
      await settle();
    }
    clock.now = Math.max(clock.now, target);
    await settle();
  }
  return { clock, timers, pending, advance };
}

/**
 * A scripted network: `handler(url, init)` answers every request (a Response,
 * or throws). `calls` records every request (url, headers, parsed query).
 */
export function createNet(handler) {
  const net = {
    handler,
    calls: [],
    fetch: async (url, init = {}) => {
      const u = new URL(url);
      net.calls.push({
        url,
        headers: init.headers ?? {},
        name: u.searchParams.get('tariff_name'),
        start: u.searchParams.get('start_timestamp'),
        end: u.searchParams.get('end_timestamp'),
      });
      return net.handler(url, init);
    },
    count: (name, date) =>
      net.calls.filter((c) => c.name === name && (!date || c.start?.startsWith(date))).length,
  };
  return net;
}

export const json = (body, status = 200, headers = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });

/**
 * An API answer for the local day `date` of `name`: every quarter at
 * `price(i)` (null: the quarter carries only its monthly fee, as the API
 * gives a dynamic day not published yet), `published` the publication.
 */
export function dayAnswer(name, date, price, { published } = {}) {
  const component = componentOf(name);
  const start = localMidnight(date);
  const prices = [];
  for (let i = 0; i < quartersOf(date); i += 1) {
    const p = typeof price === 'function' ? price(i) : price;
    const entries = [{ unit: 'CHF_m', value: 3.0 }];
    if (p !== null) entries.push({ unit: 'CHF_kWh', value: p });
    prices.push({
      start_timestamp: isoLocal(start + i * QUARTER),
      end_timestamp: isoLocal(start + (i + 1) * QUARTER),
      [component]: entries,
    });
  }
  return {
    publication_timestamp: published ?? isoLocal(at(previousOf(date), '17:49')),
    prices,
  };
}

function previousOf(date) {
  return new Date(Date.parse(`${date}T00:00:00Z`) - DAY).toISOString().slice(0, 10);
}

// Prices of the tests: a dynamic day whose quarter i costs 0.20 + i/1000
// (cheapest at night, dearest at 23:45); the standard tariff flat at 0.2428.
export const dynamicPrice = (i) => Math.round((0.2 + i / 1000) * 1e5) / 1e5;
export const STANDARD = 0.2428;

/**
 * The normal network: `days[name][date]` = an answer or a function giving
 * one; a day not listed answers like the API for a day not published yet
 * (no CHF_kWh entries).
 */
export function apiNet(days = {}) {
  return createNet((url) => {
    const u = new URL(url);
    const name = u.searchParams.get('tariff_name');
    const start = parseInstant(u.searchParams.get('start_timestamp'));
    const date = new Date(start + 12 * HOUR).toISOString().slice(0, 10);
    const entry = days[name]?.[date];
    if (typeof entry === 'function') return entry(url);
    if (entry) return json(entry);
    return json(dayAnswer(name, date, null, { published: '2025-12-18T15:00:01+01:00' }));
  });
}

/** The days of a dynamic tariff and its standard, published in time. */
export function normalDays(name = 'integrated_400D', standard = 'integrated_400ST', dates) {
  const list = dates ?? [TODAY];
  const days = { [name]: {}, [standard]: {} };
  for (const date of list) {
    days[name][date] = dayAnswer(name, date, dynamicPrice);
    days[standard][date] = dayAnswer(standard, date, STANDARD, {
      published: '2025-12-18T14:59:53+01:00',
    });
  }
  return days;
}

export async function setup({
  config = { tariffs: ['integrated_400D'] },
  store = createMemoryStore(),
  net = apiNet(normalDays()),
  start = NOW,
  getConfig,
} = {}) {
  const gladys = createFakeGladys({ selector: SELECTOR, config });
  await gladys.connect();
  if (getConfig) gladys.getConfig = getConfig;
  const fake = createFakeClock(start);
  let drift = 0;
  const lines = [];
  const log = (...args) => lines.push(args.map(String).join(' '));
  const app = new ZurichTariffsApp({
    gladys,
    logger: { info: log, warn: log, error: log, debug: log },
    now: () => fake.clock.now,
    monotonic: () => fake.clock.now + (drift += 0.001),
    timers: fake.timers,
    fetchImpl: net.fetch,
    store,
  });
  registerHandlers(gladys, app, { error: log });
  return {
    app,
    gladys,
    net,
    store,
    lines,
    clock: fake.clock,
    pending: fake.pending,
    advance: fake.advance,
    // The start is not awaited before the clock moves: a slow /data waits on it.
    async run(ms = 10 * SECOND) {
      const started = app.connected();
      await fake.advance(ms);
      await started;
    },
    status: () => gladys.fake.connectionStatus,
    last: (id) => gladys.fake.lastState(id),
    states: (id) => gladys.fake.states.filter((s) => s.device_feature_external_id === id),
    events: () => gladys.fake.sceneEvents,
  };
}

export { nextDate, localMidnight, isoLocal };
