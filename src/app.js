// -----------------------------------------------------------------------------
// The integration: the EKZ tariffs chosen in the configuration, their prices
// read once a day (tomorrow's after 18:00, when EKZ has published them), the
// device states every quarter, the scene events when the price level changes,
// the status and the Test button. index.js only wires the SDK handlers to it
// (src/handlers.js). Nothing is ever commanded.
//
// Clocks: the wall clock gives the quarter and the local day of the prices
// (a tariff is a local-time table) and the due times kept in /data across
// restarts; the waits of this process (pauses, retries, request spacing) use
// the monotonic clock. One request at a time, REQUEST_GAP apart; a 429 or a
// 5xx pauses every request (what EKZ asks, at least a minute, doubling up to
// 6 h), kept in /data. The states and the events never wait for the network:
// they come from what is held.
//
// Fallback: when the dynamic prices of a day are not published in time (see
// deadlineOf), EKZ applies its standard tariff for that day: the integration
// reads the standard counterpart and shows it, said in the status, in the
// Test button and in the `source` of the scene events. It cannot tell its
// own network failure from an EKZ outage: a dynamic day read late but
// published in time replaces the fallback.
// -----------------------------------------------------------------------------

import { createLogger } from '@gladysassistant/integration-sdk';
import { normalizeConfig } from './config.js';
import {
  API_URL,
  CONFIG_RETRY_MAX,
  CONFIG_RETRY_MIN,
  DAY,
  EVENT_MAX_AGE,
  MAX_BYTES,
  PAUSE_MAX,
  PAUSE_MIN,
  PREFETCH_MINUTE,
  QUARTER,
  READ_HOUR,
  READ_MINUTE,
  REQUEST_GAP,
  REQUEST_TIMEOUT,
  RETRY_MAX,
  RETRY_MIN,
  RETRY_TODAY,
  RETRY_TOMORROW,
  STORE_RETRY,
  STORE_WAIT,
  TICK,
  TICK_LATE,
} from './constants.js';
import { FEATURES, buildDevice, idsOf } from './devices.js';
import { HttpError, getJson } from './http.js';
import { join, text } from './i18n.js';
import { LEVELS, levelsOf, statsOf } from './levels.js';
import {
  AnswerError,
  STANDARDS,
  TARIFFS,
  checkDay,
  complete,
  dayUrl,
  deadlineOf,
  dynamicApplies,
  isDynamic,
  isTariff,
  parseDay,
} from './tariffs.js';
import { FileStore } from './store.js';
import { local, localMidnight, nextDate, quarterStart } from './time.js';

const defaultTimers = { setTimeout, clearTimeout };
const defaultMonotonic = () => performance.timeOrigin + performance.now();
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** The local date before `date`. */
function previousDate(date) {
  const d = new Date(Date.parse(`${date}T00:00:00Z`) - DAY);
  return d.toISOString().slice(0, 10);
}

/** A short, safe text of an error for the status and the logs (never a stack). */
export function problemOf(err) {
  if (err instanceof HttpError || err instanceof AnswerError) return err.message;
  return 'internal error, see the logs';
}

const knownName = (name) => isTariff(name) || Object.hasOwn(STANDARDS, name);

export class ZurichTariffsApp {
  constructor({
    gladys,
    logger = createLogger({ name: 'zurich-power-tariffs' }),
    now = Date.now,
    monotonic = defaultMonotonic,
    timers = defaultTimers,
    fetchImpl = (...args) => globalThis.fetch(...args),
    store = new FileStore({ name: 'zurich-power-tariffs.json' }),
  }) {
    this.gladys = gladys;
    this.log = logger;
    this.now = now;
    this.monotonic = monotonic;
    this.timers = timers;
    this.fetchImpl = fetchImpl;
    this.store = store;
    this.config = normalizeConfig({});
    /** name -> { date -> { published, values } }. */
    this.days = {};
    /** name -> { q, level }: the level of the last quarter seen. */
    this.levels = {};
    /** "name|date" -> { at (monotonic), delay }: not asked again before `at`. */
    this.waits = new Map();
    // Dynamic days answered without prices after their deadline: too late, not asked again.
    this.closed = new Set();
    /** { until (wall), delay, status } of a 429/5xx pause; `pauseEnd` monotonic. */
    this.pause = null;
    this.pauseEnd = undefined;
    this.lastProblem = null;
    /** Feature id -> what was last published to it. */
    this.sent = new Map();
    this.loaded = false;
    this.storeRead = null;
    this.unreadable = false;
    this.reading = false;
    this.lastRequest = -Infinity;
    this.aborter = new AbortController();
    this.timerIds = {};
    this.gen = 0;
    this.stopped = true;
    this.configDelay = 0;
    this.lastStatus = undefined;
    this.today = undefined;
  }

  // --- Timers --------------------------------------------------------------------------

  setTimer(name, ms, fn) {
    this.clearTimer(name);
    if (this.stopped) return;
    const gen = this.gen;
    this.timerIds[name] = this.timers.setTimeout(
      () => {
        delete this.timerIds[name];
        if (this.stale(gen)) return;
        Promise.resolve()
          .then(fn)
          .catch((err) => this.log.error(`${name} failed (${err?.name ?? 'Error'})`));
      },
      Math.max(0, ms),
    );
  }

  clearTimer(name) {
    if (this.timerIds[name] !== undefined) {
      this.timers.clearTimeout(this.timerIds[name]);
      delete this.timerIds[name];
    }
  }

  clearAllTimers() {
    for (const name of Object.keys(this.timerIds)) this.clearTimer(name);
  }

  stale(gen) {
    return this.stopped || gen !== this.gen;
  }

  // --- Lifecycle -----------------------------------------------------------------------

  /** Every (re)connection to Gladys: the config (retried for ever), then start. */
  async connected() {
    const gen = ++this.gen;
    this.stopped = false;
    this.lastStatus = undefined;
    // What Gladys holds may be older than this process: published again.
    this.sent.clear();
    this.clearTimer('config');
    let config;
    try {
      config = await this.gladys.getConfig();
    } catch (err) {
      if (this.stale(gen)) return;
      this.configDelay = Math.min(
        CONFIG_RETRY_MAX,
        Math.max(CONFIG_RETRY_MIN, this.configDelay * 2),
      );
      this.log.warn(
        `Configuration not read (${err?.name ?? 'Error'}): again in ${this.configDelay / 1000} s`,
      );
      await this.setStatus(false, text('configUnread'));
      this.setTimer('config', this.configDelay, () => this.connected());
      return;
    }
    if (this.stale(gen)) return;
    this.configDelay = 0;
    await this.start(config);
  }

  async start(rawConfig) {
    this.clearAllTimers();
    const gen = ++this.gen;
    this.stopped = false;
    this.lastStatus = undefined;
    if (this.aborter.signal.aborted) this.aborter = new AbortController();
    this.config = normalizeConfig(rawConfig ?? {});
    // Pruned again for the tariffs of this configuration at the first tick.
    this.today = undefined;
    await this.loadStore();
    if (this.stale(gen)) return;
    await this.scan();
    if (this.stale(gen)) return;
    await this.tick();
  }

  async stop() {
    this.stopped = true;
    this.gen += 1;
    this.clearAllTimers();
    // The request on the wire is cut: nothing it answers is used.
    this.aborter.abort();
    await Promise.resolve(this.store.flush?.()).catch(() => {});
  }

  // --- /data ---------------------------------------------------------------------------

  /**
   * Reads /data once, waited for STORE_WAIT at most (a slow /data never holds
   * the start). Unreadable or still reading: read again on its own timer, a
   * late answer merged when it comes. Never written before it was read.
   */
  async loadStore() {
    if (this.loaded) return;
    if (!this.storeRead) {
      this.storeRead = this.store.load().then(
        (data) => {
          this.storeRead = null;
          if (this.loaded) return;
          const recovered = this.unreadable;
          this.loaded = true;
          this.unreadable = false;
          try {
            this.merge(data);
          } catch (err) {
            this.log.warn(`/data: unexpected content ignored (${err?.name ?? 'Error'})`);
          }
          // What was read meanwhile is written now, not at the next change of quarter.
          if (recovered) this.saveSoon().catch(() => {});
        },
        (err) => {
          this.storeRead = null;
          this.log.warn(
            `/data unreadable (${err?.message ?? 'error'}): not written until it reads`,
          );
        },
      );
    }
    let timer;
    const late = new Promise((resolve) => {
      timer = this.timers.setTimeout(resolve, STORE_WAIT);
    });
    try {
      await Promise.race([this.storeRead, late]);
    } finally {
      this.timers.clearTimeout(timer);
    }
    if (!this.loaded) {
      this.unreadable = true;
      this.setTimer('store', STORE_RETRY, async () => {
        await this.loadStore();
        if (this.loaded) this.setTimer('tick', 0, () => this.tick());
      });
    }
  }

  /** What /data held, under what this process already knows. */
  merge(data) {
    const now = this.now();
    const mono = this.monotonic();
    const today = local(now).date;
    const keep = new Set([previousDate(today), today, nextDate(today)]);
    for (const [name, days] of Object.entries(data?.days ?? {})) {
      if (!knownName(name) || !days || typeof days !== 'object') continue;
      for (const [date, raw] of Object.entries(days)) {
        if (!DATE.test(date) || !keep.has(date) || this.days[name]?.[date]) continue;
        const day = checkDay(raw, date);
        if (day) (this.days[name] ??= {})[date] = day;
      }
    }
    for (const [name, raw] of Object.entries(data?.levels ?? {})) {
      const q = Number(raw?.q);
      // A level dated in the future is not trusted (clock changed).
      if (!isTariff(name) || this.levels[name] || !LEVELS.includes(raw?.level)) continue;
      if (!Number.isFinite(q) || q % QUARTER !== 0 || q > now) continue;
      this.levels[name] = { q, level: raw.level };
    }
    for (const [key, raw] of Object.entries(data?.waits ?? {})) {
      const [name, date] = key.split('|');
      if (!knownName(name) || !keep.has(date)) continue;
      const next = Number(raw?.next);
      // The wall time only carries the wait across the restart.
      if (this.waits.has(key) || !Number.isFinite(next) || next <= now) continue;
      if (next > now + PAUSE_MAX) continue;
      const delay = Math.min(PAUSE_MAX, Math.max(0, Number(raw.delay) || 0));
      this.waits.set(key, { at: mono + (next - now), delay });
    }
    const until = Number(data?.pause?.until);
    if (!this.pause && Number.isFinite(until) && until > now && until <= now + PAUSE_MAX) {
      this.pause = {
        until,
        delay: Math.min(PAUSE_MAX, Math.max(PAUSE_MIN, Number(data.pause.delay) || PAUSE_MIN)),
        status: Number(data.pause.status) || 0,
      };
      this.pauseEnd = mono + (until - now);
    }
  }

  /** Saves /data; true when written. Never before it was read (it would erase it). */
  async save() {
    if (!this.loaded) return false;
    const now = this.now();
    const mono = this.monotonic();
    const waits = {};
    for (const [key, w] of this.waits) {
      if (w.at > mono) waits[key] = { next: now + (w.at - mono), delay: w.delay };
    }
    const data = { v: 1, days: this.days, levels: this.levels, waits, pause: this.pause };
    try {
      await this.store.save(data);
      return true;
    } catch (err) {
      this.log.warn(`/data not written (${err?.code ?? err?.name ?? 'Error'})`);
      return false;
    }
  }

  /** Saves, waited for STORE_WAIT at most (a slow /data never holds a request). */
  async saveSoon() {
    let timer;
    const late = new Promise((resolve) => {
      timer = this.timers.setTimeout(() => resolve(false), STORE_WAIT);
    });
    try {
      return await Promise.race([this.save(), late]);
    } finally {
      this.timers.clearTimeout(timer);
    }
  }

  /** Keeps yesterday to tomorrow of the tariffs chosen and their standards. */
  prune(today) {
    const keep = new Set([previousDate(today), today, nextDate(today)]);
    const names = new Set(this.config.tariffs);
    for (const name of this.config.tariffs) {
      if (isDynamic(name)) names.add(TARIFFS[name].standard);
    }
    for (const name of Object.keys(this.days)) {
      if (!names.has(name)) {
        delete this.days[name];
        continue;
      }
      for (const date of Object.keys(this.days[name])) {
        if (!keep.has(date)) delete this.days[name][date];
      }
    }
    for (const name of Object.keys(this.levels)) {
      if (!this.config.tariffs.includes(name)) delete this.levels[name];
    }
    for (const key of this.waits.keys()) {
      const [name, date] = key.split('|');
      if (!names.has(name) || !keep.has(date)) this.waits.delete(key);
    }
    for (const key of this.closed) {
      if (!keep.has(key.split('|')[1])) this.closed.delete(key);
    }
  }

  // --- Prices --------------------------------------------------------------------------

  /**
   * The prices that apply to the local day `date` of `name`, with their source
   * ('dynamic', 'standard' fallback or 'fixed'), or undefined when unknown.
   */
  effective(name, date, now) {
    const day = this.days[name]?.[date];
    if (!isDynamic(name))
      return complete(day) ? { values: day.values, source: 'fixed' } : undefined;
    if (dynamicApplies(day, date)) return { values: day.values, source: 'dynamic' };
    // Before its deadline, a day may still come: unknown, never the standard.
    if (now < deadlineOf(date)) return undefined;
    const standard = this.days[TARIFFS[name].standard]?.[date];
    return standard ? { values: standard.values, source: 'standard' } : undefined;
  }

  /** `{ value, source }` of the quarter starting at `q` (value null when unknown). */
  priceAt(name, q, now) {
    const date = local(q).date;
    const prices = this.effective(name, date, now);
    const value = prices?.values[(q - localMidnight(date)) / QUARTER];
    return { value: typeof value === 'number' ? value : null, source: prices?.source ?? null };
  }

  /** The levels of the day `date` of `name` (complete days only), else undefined. */
  levelsOn(name, date, now) {
    const prices = this.effective(name, date, now);
    return prices ? levelsOf(prices.values, this.config.cheap, this.config.expensive) : undefined;
  }

  // --- The quarter loop ----------------------------------------------------------------

  async tick() {
    const gen = this.gen;
    if (this.stale(gen)) return;
    // One read of each clock for the whole decision.
    const now = this.now();
    const mono = this.monotonic();
    const today = local(now).date;
    if (today !== this.today) {
      this.today = today;
      this.prune(today);
    }
    await this.publishAll(now);
    if (this.stale(gen)) return;
    await this.announce(now);
    if (this.stale(gen)) return;
    this.startRead(now, mono);
    await this.updateStatus(now, mono);
    if (this.stale(gen)) return;
    const toQuarter = QUARTER - (now % QUARTER) + TICK_LATE;
    this.setTimer('tick', Math.min(TICK, toQuarter), () => this.tick());
  }

  /** The states of every tariff chosen (only what changed since the last publication). */
  async publishAll(now) {
    for (const name of this.config.tariffs) {
      await this.publishTariff(name, now);
      if (this.stopped) return;
    }
  }

  async publishTariff(name, now) {
    const ids = idsOf(this.gladys, name);
    const q = quarterStart(now);
    const today = local(now).date;
    const tomorrow = nextDate(today);
    const todayPrices = this.effective(name, today, now);
    const todayStats = statsOf(todayPrices?.values);
    const tomorrowPrices = this.effective(name, tomorrow, now);
    const tomorrowStats = statsOf(tomorrowPrices?.values);
    const values = {
      price: [this.priceAt(name, q, now).value, q],
      next_price: [this.priceAt(name, q + QUARTER, now).value, q],
      today_min: [todayStats?.min, today],
      today_max: [todayStats?.max, today],
      today_average: [todayStats?.average, today],
      tomorrow_average: [tomorrowStats?.average, tomorrow],
    };
    const states = [];
    const marks = [];
    for (const key of Object.keys(FEATURES)) {
      const [value, when] = values[key];
      // An unknown value stays unknown: nothing is published (never a 0).
      if (typeof value !== 'number' || !Number.isFinite(value)) continue;
      const id = ids.feature(key);
      const mark = `${when}|${value}`;
      if (this.sent.get(id) === mark) continue;
      states.push({ device_feature_external_id: id, state: value });
      marks.push([id, mark]);
    }
    if (states.length === 0) return;
    try {
      await this.gladys.publishStates(states);
      for (const [id, mark] of marks) this.sent.set(id, mark);
    } catch (err) {
      // Not created yet in Gladys, or Gladys busy: tried again at the next tick.
      this.log.debug?.(`States of ${name} not published (${err?.name ?? 'Error'})`);
    }
  }

  /** The instant (ISO) of the next change of level after the quarter `q`, or null. */
  nextChange(name, q, level, now) {
    const today = local(q).date;
    for (const date of [today, nextDate(today)]) {
      const levels = this.levelsOn(name, date, now);
      if (!levels) return null;
      const start = localMidnight(date);
      const from = date === today ? (q - start) / QUARTER + 1 : 0;
      for (let i = from; i < levels.length; i += 1) {
        if (levels[i] !== level) return new Date(start + i * QUARTER).toISOString();
      }
    }
    return null;
  }

  /**
   * The scene events: one per change of level seen from one quarter to a later
   * one (ended first, then started). The first level seen after a start with
   * nothing in /data, or after a gap over EVENT_MAX_AGE, is only recorded.
   */
  async announce(now) {
    const q = quarterStart(now);
    let changed = false;
    for (const name of this.config.tariffs) {
      const date = local(q).date;
      const levels = this.levelsOn(name, date, now);
      // Unknown prices: no level, nothing recorded, nothing announced.
      if (!levels) continue;
      const level = levels[(q - localMidnight(date)) / QUARTER];
      const prev = this.levels[name];
      if (prev && prev.q === q && prev.level === level) continue;
      this.levels[name] = { q, level };
      changed = true;
      if (!prev || prev.q >= q || q - prev.q > EVENT_MAX_AGE || prev.level === level) continue;
      const keys = [];
      if (prev.level === 'cheap') keys.push('low_price_ended');
      if (prev.level === 'expensive') keys.push('high_price_ended');
      if (level === 'cheap') keys.push('low_price_started');
      if (level === 'expensive') keys.push('high_price_started');
      const { value, source } = this.priceAt(name, q, now);
      const data = {
        device: idsOf(this.gladys, name).device,
        price: value,
        level,
        source,
        next_change: this.nextChange(name, q, level, now),
      };
      for (const key of keys) {
        try {
          await this.gladys.publishSceneEvent(key, data);
        } catch (err) {
          this.log.warn(`Scene event ${key} not sent (${err?.name ?? 'Error'})`);
        }
        if (this.stopped) return;
      }
    }
    if (changed) await this.saveSoon();
  }

  // --- Reads ---------------------------------------------------------------------------

  /** The next day to read, `{ name, date, later }`, or undefined. */
  nextJob(now, mono) {
    const t = local(now);
    const dates = [t.date];
    if (t.h > READ_HOUR || (t.h === READ_HOUR && t.mi >= READ_MINUTE)) dates.push(nextDate(t.date));
    const wanted = [];
    for (const name of this.config.tariffs) {
      for (const date of dates) {
        const day = this.days[name]?.[date];
        // A complete day never changes ("once published they do not change").
        // An answer without prices after the deadline: its publication will be too late.
        if (!complete(day) && !this.closed.has(`${name}|${date}`)) wanted.push({ name, date });
        // The standard of tomorrow is read ahead from PREFETCH, shown only from the deadline.
        const ahead = date > t.date && t.h * 60 + t.mi >= PREFETCH_MINUTE;
        if (isDynamic(name) && (now >= deadlineOf(date) || ahead) && !dynamicApplies(day, date)) {
          const standard = TARIFFS[name].standard;
          if (!complete(this.days[standard]?.[date])) wanted.push({ name: standard, date });
        }
      }
    }
    for (const job of wanted) {
      const wait = this.waits.get(`${job.name}|${job.date}`);
      if (!wait || mono >= wait.at) return { ...job, later: job.date > t.date };
    }
    return undefined;
  }

  /** Starts the next read when the lane is free, not paused and spaced. */
  startRead(now, mono) {
    if (this.reading || this.stopped) return;
    if (this.pauseEnd !== undefined && mono < this.pauseEnd) return;
    const job = this.nextJob(now, mono);
    if (!job) return;
    if (mono - this.lastRequest < REQUEST_GAP) {
      this.setTimer('lane', REQUEST_GAP - (mono - this.lastRequest), () => this.tick());
      return;
    }
    const gen = this.gen;
    this.reading = true;
    this.read(job, gen)
      .catch((err) => this.log.error(`Read failed (${err?.name ?? 'Error'})`))
      .finally(() => {
        this.reading = false;
        // The states and the status at once; the next request waits REQUEST_GAP (startRead).
        if (!this.stale(gen)) this.setTimer('tick', 0, () => this.tick());
      });
  }

  async read({ name, date, later }, gen) {
    const key = `${name}|${date}`;
    const previous = this.waits.get(key);
    // The attempt is in /data before the request: a restart does not ask again at once.
    this.waits.set(key, { at: this.monotonic() + RETRY_MIN, delay: previous?.delay ?? 0 });
    await this.saveSoon();
    if (this.stale(gen)) return;
    this.lastRequest = this.monotonic();
    let day;
    try {
      const { data } = await getJson(this.fetchImpl, dayUrl(API_URL, name, date), {
        timeoutMs: REQUEST_TIMEOUT,
        maxBytes: MAX_BYTES,
        now: this.now,
        timers: this.timers,
        signal: this.aborter.signal,
      });
      if (this.stale(gen)) return;
      day = parseDay(data, name, date);
    } catch (err) {
      if (this.stale(gen)) return;
      this.failed(key, err, later);
      await this.saveSoon();
      return;
    }
    this.pause = null;
    this.pauseEnd = undefined;
    this.lastProblem = null;
    const old = this.days[name]?.[date];
    // A day already complete is kept over a later answer that lacks quarters.
    if (!complete(old) || complete(day)) (this.days[name] ??= {})[date] = day;
    if (complete(day)) {
      this.waits.delete(key);
    } else if (isDynamic(name) && this.now() >= deadlineOf(date)) {
      // Not there at the deadline: published late whenever it comes, so never asked again.
      this.waits.delete(key);
      this.closed.add(key);
    } else {
      // Not published yet: asked again later, never sooner.
      const retry = later ? RETRY_TOMORROW : RETRY_TODAY;
      this.waits.set(key, { at: this.monotonic() + retry, delay: 0 });
    }
    await this.saveSoon();
    if (this.stale(gen)) return;
    this.log.info(
      `${name} ${date}: ${day.values.filter((v) => v !== null).length}/${day.values.length} quarters`,
    );
  }

  failed(key, err, later) {
    this.lastProblem = problemOf(err);
    const mono = this.monotonic();
    if (
      err instanceof HttpError &&
      err.code === 'status' &&
      (err.status === 429 || err.status >= 500)
    ) {
      const delay = Math.min(
        PAUSE_MAX,
        Math.max(PAUSE_MIN, err.retryAfter ?? 0, (this.pause?.delay ?? 0) * 2),
      );
      this.pause = { until: this.now() + delay, delay, status: err.status };
      this.pauseEnd = mono + delay;
      // The pause governs: the day is asked again when it ends.
      this.waits.delete(key);
      this.log.warn(`EKZ answered HTTP ${err.status}: paused ${Math.round(delay / 1000)} s`);
      return;
    }
    const max = later ? RETRY_TOMORROW : RETRY_MAX;
    const previous = this.waits.get(key)?.delay ?? 0;
    const delay = Math.min(max, Math.max(RETRY_MIN, previous * 2));
    this.waits.set(key, { at: mono + delay, delay });
    this.log.warn(`${key}: ${this.lastProblem}, again in ${Math.round(delay / 60_000)} min`);
  }

  // --- Devices -------------------------------------------------------------------------

  async scan() {
    const devices = this.config.tariffs.map((name) => buildDevice(this.gladys, name));
    try {
      await this.gladys.publishDiscoveredDevices(devices);
    } catch (err) {
      this.log.warn(`Discovery not published (${err?.name ?? 'Error'})`);
    }
  }

  async onDeviceCreated(device) {
    for (const name of this.config.tariffs) {
      const ids = idsOf(this.gladys, name);
      if (device?.external_id !== ids.device) continue;
      for (const key of Object.keys(FEATURES)) this.sent.delete(ids.feature(key));
      await this.publishTariff(name, this.now());
    }
  }

  // --- Status and Test -----------------------------------------------------------------

  async updateStatus(now, mono) {
    if (this.config.tariffs.length === 0) {
      const parts = [text('noTariff')];
      if (this.config.unknown) parts.push(text('ignored', { count: this.config.unknown }));
      await this.setStatus(false, join(...parts));
      return;
    }
    const today = local(now).date;
    const parts = [];
    let known = 0;
    for (const name of this.config.tariffs) {
      const prices = this.effective(name, today, now);
      if (prices) known += 1;
      if (prices?.source === 'standard') {
        parts.push(text('fallback', { tariff: TARIFFS[name].short, date: today }));
      } else if (!prices) {
        parts.push(text('missing', { tariff: TARIFFS[name].short, date: today }));
      }
    }
    parts.unshift(text('ready', { count: this.config.tariffs.length, known }));
    if (this.pause && this.pauseEnd !== undefined && mono < this.pauseEnd) {
      const time = local(this.pause.until);
      const hm = `${String(time.h).padStart(2, '0')}:${String(time.mi).padStart(2, '0')}`;
      parts.push(text('paused', { status: this.pause.status, time: hm }));
    } else if (this.lastProblem) {
      parts.push(text('problem', { problem: this.lastProblem }));
    }
    if (this.unreadable) parts.push(text('storage'));
    if (this.config.unknown) parts.push(text('ignored', { count: this.config.unknown }));
    await this.setStatus(known > 0, join(...parts));
  }

  async setStatus(connected, message) {
    const key = `${connected}|${message.en}`;
    if (key === this.lastStatus) return;
    this.lastStatus = key;
    try {
      await this.gladys.setConnectionStatus(connected, message);
    } catch (err) {
      this.lastStatus = undefined;
      this.log.warn(`Status not sent (${err?.name ?? 'Error'})`);
    }
  }

  /** The Test button: what is held, never a request. */
  async testConnection() {
    if (this.config.tariffs.length === 0) return text('testNone');
    const now = this.now();
    const q = quarterStart(now);
    const today = local(now).date;
    const unknown = text('unknownValue');
    const show = (v) => (typeof v === 'number' ? v.toFixed(4) : unknown);
    const sources = {
      dynamic: text('sourceDynamic'),
      standard: text('sourceStandard'),
      fixed: text('sourceFixed'),
    };
    const lines = this.config.tariffs.map((name) => {
      const current = this.priceAt(name, q, now);
      const stats = statsOf(this.effective(name, today, now)?.values);
      const tomorrow = statsOf(this.effective(name, nextDate(today), now)?.values);
      return text('testTariff', {
        tariff: TARIFFS[name].short,
        price: show(current.value),
        source: sources[current.source] ?? unknown,
        next: show(this.priceAt(name, q + QUARTER, now).value),
        min: show(stats?.min),
        max: show(stats?.max),
        average: show(stats?.average),
        tomorrow: show(tomorrow?.average),
      });
    });
    lines.push(text('testFoot'));
    return {
      en: lines.map((l) => l.en).join('\n'),
      fr: lines.map((l) => l.fr).join('\n'),
    };
  }
}
