// -----------------------------------------------------------------------------
// The app on the fake Gladys, a scripted EKZ API and a virtual clock: reads
// (once a day, tomorrow after 18:05, bounded retries, pauses), the fallback
// to the standard tariff, the states (never an unknown value), the scene
// events, /data, the status and the Test button.
// -----------------------------------------------------------------------------

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createMemoryStore } from '../src/store.js';
import { localMidnight } from '../src/time.js';
import { USER_AGENT } from '../src/constants.js';
import {
  DEVICE,
  F,
  HOUR,
  MINUTE,
  NOW,
  QUARTER,
  SECOND,
  STANDARD,
  TODAY,
  TOMORROW,
  apiNet,
  at,
  createNet,
  dayAnswer,
  dynamicPrice,
  json,
  normalDays,
  setup,
} from './helpers/app.js';

const N = 'integrated_400D';
const S = 'integrated_400ST';
// Quarter index of 10:00 on a 96-quarter day.
const Q10 = 40;

test('start: discovery, one read of today, states of now, next and the day, status', async () => {
  const t = await setup();
  await t.run();
  assert.equal(t.net.calls.length, 1);
  const call = t.net.calls[0];
  assert.equal(call.name, N);
  assert.equal(call.start, '2026-12-03T00:00:00+01:00');
  assert.equal(call.end, '2026-12-04T00:00:00+01:00');
  assert.equal(call.headers['User-Agent'], USER_AGENT);
  const [device] = t.gladys.fake.discoveredDevices;
  assert.equal(device.external_id, DEVICE(N));
  assert.equal(device.name, 'EKZ 400D dynamic');
  // 10:07 is in the quarter 10:00 (index 40).
  assert.equal(t.last(F(N, 'price')), dynamicPrice(Q10));
  assert.equal(t.last(F(N, 'next_price')), dynamicPrice(Q10 + 1));
  assert.equal(t.last(F(N, 'today_min')), dynamicPrice(0));
  assert.equal(t.last(F(N, 'today_max')), dynamicPrice(95));
  assert.equal(t.last(F(N, 'today_average')), 0.2475);
  assert.equal(t.last(F(N, 'tomorrow_average')), undefined, 'unknown: never published');
  assert.equal(t.status().connected, true);
  assert.match(t.status().message.en, /1 tariff\(s\) followed/);
  // An hour later: four new prices, still one request.
  await t.advance(HOUR);
  assert.equal(t.net.calls.length, 1);
  assert.equal(t.states(F(N, 'price')).length, 5);
  assert.equal(t.states(F(N, 'today_average')).length, 1, 'the day figures once');
  await t.app.stop();
});

test('tomorrow: never asked before 18:05, then every 30 min until published', async () => {
  const days = normalDays();
  const t = await setup({ net: apiNet(days) });
  await t.run();
  await t.advance(at(TODAY, '18:04') - t.clock.now);
  assert.equal(t.net.count(N, TOMORROW), 0);
  await t.advance(2 * MINUTE);
  assert.equal(t.net.count(N, TOMORROW), 1);
  // Not published yet (monthly fee only): not asked again before 30 minutes.
  await t.advance(28 * MINUTE);
  assert.equal(t.net.count(N, TOMORROW), 1);
  days[N][TOMORROW] = dayAnswer(N, TOMORROW, (i) => 0.3 - i / 1000, {
    published: '2026-12-03T18:40:00+01:00',
  });
  await t.advance(2 * MINUTE);
  assert.equal(t.net.count(N, TOMORROW), 2);
  assert.equal(t.last(F(N, 'tomorrow_average')), 0.2525);
  // Complete: never asked again, the evening and the next day.
  await t.advance(at(TOMORROW, '12:00') - t.clock.now);
  assert.equal(t.net.count(N, TOMORROW), 2);
  assert.equal(t.net.count(S), 0, 'no fallback needed');
  assert.equal(t.last(F(N, 'price')), Math.round((0.3 - 48 / 1000) * 1e5) / 1e5);
  await t.app.stop();
});

test('next quarter at 23:45 with tomorrow unknown: not published, never a 0', async () => {
  const t = await setup({ start: at(TODAY, '23:46') });
  await t.run();
  assert.equal(t.last(F(N, 'price')), dynamicPrice(95));
  assert.equal(t.last(F(N, 'next_price')), undefined);
  await t.app.stop();
});

test('fallback: a day starting without its dynamic prices takes the standard tariff', async () => {
  const days = normalDays(N, S, [TODAY, TOMORROW]);
  delete days[N][TOMORROW];
  const t = await setup({ net: apiNet(days), start: at(TODAY, '23:50') });
  await t.run();
  // The standard of tomorrow is read ahead (no gap at midnight) but not shown before the day.
  assert.equal(t.net.count(S, TOMORROW), 1);
  assert.equal(t.last(F(N, 'price')), dynamicPrice(95), 'before the day, no fallback');
  await t.advance(15 * MINUTE);
  assert.equal(t.net.count(S, TOMORROW), 1);
  assert.equal(t.last(F(N, 'price')), STANDARD);
  assert.match(t.status().message.en, /standard tariff applies/);
  const answer = await t.app.testConnection();
  assert.match(answer.en, /standard tariff, fallback/);
  // Answered without prices after the deadline: too late, never asked again.
  await t.advance(30 * MINUTE);
  const asked = t.net.count(N, TOMORROW);
  assert.ok(asked >= 2, 'asked again before the deadline, then once after');
  await t.advance(6 * HOUR);
  assert.equal(t.net.count(N, TOMORROW), asked);
  assert.equal(t.last(F(N, 'price')), STANDARD);
  await t.app.stop();
});

test('fallback: a day missed by a network error and published in time replaces the standard', async () => {
  const days = normalDays(N, S, [TODAY, TOMORROW]);
  const base = apiNet(days);
  let down = true;
  const net = createNet((url, init) => {
    if (down && new URL(url).searchParams.get('tariff_name') === N && url.includes('12-04T')) {
      throw new TypeError('fetch failed');
    }
    return base.handler(url, init);
  });
  const t = await setup({ net, start: at(TODAY, '23:50') });
  await t.run();
  await t.advance(15 * MINUTE);
  assert.equal(t.last(F(N, 'price')), STANDARD);
  down = false;
  await t.advance(HOUR + MINUTE);
  assert.equal(t.last(F(N, 'price')), dynamicPrice(4));
  assert.doesNotMatch(t.status().message.en, /standard tariff/);
  await t.app.stop();
});

test('fallback: dynamic prices published after the deadline do not count', async () => {
  const days = normalDays(N, S);
  days[N][TODAY] = dayAnswer(N, TODAY, dynamicPrice, { published: '2026-12-03T00:30:00+01:00' });
  const t = await setup({ net: apiNet(days) });
  await t.run();
  assert.equal(t.last(F(N, 'price')), STANDARD);
  assert.equal(t.net.count(N, TODAY), 1, 'a complete day is never asked again');
  await t.advance(3 * HOUR);
  assert.equal(t.net.count(N, TODAY), 1);
  assert.equal(t.net.count(S, TODAY), 1);
  await t.app.stop();
});

test('a day not published: asked again every hour, never sooner, nothing published', async () => {
  const t = await setup({ net: apiNet({}), config: { tariffs: ['integrated_400ST'] } });
  await t.run();
  assert.equal(t.net.count(S, TODAY), 1);
  assert.equal(t.last(F(S, 'price')), undefined);
  assert.equal(t.status().connected, false);
  assert.match(t.status().message.en, /no price for 2026-12-03 yet/);
  await t.advance(59 * MINUTE);
  assert.equal(t.net.count(S, TODAY), 1);
  await t.advance(2 * MINUTE);
  assert.equal(t.net.count(S, TODAY), 2);
  await t.app.stop();
});

test('network errors: retried 5, 10, 20 min apart; a restart does not ask again at once', async () => {
  const store = createMemoryStore();
  const net = createNet(() => {
    throw Object.assign(new Error('offline'), { code: 'ENOTFOUND' });
  });
  const config = { tariffs: [S] };
  const t = await setup({ net, store, config });
  await t.run();
  assert.equal(net.calls.length, 1);
  await t.advance(4 * MINUTE);
  assert.equal(net.calls.length, 1);
  await t.advance(2 * MINUTE);
  assert.equal(net.calls.length, 2);
  await t.advance(8 * MINUTE);
  assert.equal(net.calls.length, 2);
  await t.advance(2 * MINUTE);
  assert.equal(net.calls.length, 3);
  assert.match(t.status().message.en, /Last request failed: network error/);
  await t.app.stop();
  // Restart 1 minute later, same /data: the wait of 20 minutes holds.
  const t2 = await setup({ net, store, config, start: t.clock.now + MINUTE });
  await t2.run();
  assert.equal(net.calls.length, 3);
  await t2.app.stop();
});

test('429: paused for what EKZ asks, kept across a restart, then read', async () => {
  const store = createMemoryStore();
  let busy = true;
  const ok = apiNet(normalDays());
  const net = createNet((url, init) =>
    busy ? json({}, 429, { 'retry-after': '1800' }) : ok.handler(url, init),
  );
  const t = await setup({ net, store });
  await t.run();
  assert.equal(net.calls.length, 1);
  assert.match(t.status().message.en, /EKZ asks to wait \(HTTP 429\): paused until 10:37/);
  assert.equal(store.data.pause.status, 429);
  await t.app.stop();
  busy = false;
  const t2 = await setup({ net, store, start: t.clock.now + 10 * MINUTE });
  await t2.run();
  assert.equal(net.calls.length, 1, 'still paused after the restart');
  await t2.advance(21 * MINUTE);
  assert.equal(net.calls.length, 2);
  assert.equal(t2.last(F(N, 'price')), dynamicPrice(Q10 + 2));
  await t2.app.stop();
});

test('5xx: pause of a minute at least, doubling', async () => {
  const net = createNet(() => json({}, 503));
  const t = await setup({ net, config: { tariffs: [S] } });
  await t.run();
  assert.equal(net.calls.length, 1);
  await t.advance(MINUTE + 10 * SECOND);
  assert.equal(net.calls.length, 2);
  await t.advance(MINUTE + 10 * SECOND);
  assert.equal(net.calls.length, 2, 'second pause is 2 minutes');
  await t.advance(MINUTE);
  assert.equal(net.calls.length, 3);
  await t.app.stop();
});

test('scene events: one per change of level, ended before started, with its data', async () => {
  // Quarter i of today costs 0.20 + i/1000: the 16 cheapest are 00:00-03:45,
  // the 16 dearest 20:00-23:45.
  const t = await setup({ start: at(TODAY, '03:30') });
  await t.run();
  assert.deepEqual(t.events(), [], 'the first level seen is only recorded');
  await t.advance(at(TODAY, '04:01') - t.clock.now);
  assert.deepEqual(
    t.events().map((e) => e.key),
    ['low_price_ended'],
  );
  const [event] = t.events();
  assert.deepEqual(event.data, {
    device: DEVICE(N),
    price: dynamicPrice(16),
    level: 'normal',
    source: 'dynamic',
    next_change: new Date(at(TODAY, '20:00')).toISOString(),
  });
  await t.advance(at(TODAY, '20:01') - t.clock.now);
  assert.deepEqual(
    t.events().map((e) => e.key),
    ['low_price_ended', 'high_price_started'],
  );
  assert.equal(t.events()[1].data.next_change, null, 'tomorrow unknown');
  await t.advance(30 * MINUTE);
  assert.equal(t.events().length, 2, 'one event per transition');
  await t.app.stop();
});

test('scene events: a restart inside a period does not announce it again', async () => {
  const store = createMemoryStore();
  const t = await setup({ store, start: at(TODAY, '19:50') });
  await t.run();
  await t.advance(15 * MINUTE);
  assert.deepEqual(
    t.events().map((e) => e.key),
    ['high_price_started'],
  );
  await t.app.stop();
  const t2 = await setup({ store, start: at(TODAY, '20:40') });
  await t2.run();
  assert.deepEqual(t2.events(), []);
  await t2.app.stop();
  // After a stop longer than 2 hours, the change is no longer news.
  const t3 = await setup({
    store,
    net: apiNet(normalDays(N, S, [TODAY, TOMORROW])),
    start: at(TOMORROW, '01:00'),
  });
  await t3.run();
  assert.deepEqual(t3.events(), []);
  assert.equal(store.data.levels[N].level, 'cheap', 'the new level is recorded');
  await t3.app.stop();
});

test('getConfig() failing in connected: status, retried, then the start', async () => {
  let fail = 1;
  const t = await setup({
    getConfig: async () => {
      if (fail-- > 0) throw new Error('down');
      return { tariffs: ['integrated_400D'] };
    },
  });
  await t.app.connected();
  assert.equal(t.status().connected, false);
  assert.match(t.status().message.en, /configuration could not be read/);
  assert.equal(t.net.calls.length, 0);
  await t.advance(11 * SECOND);
  assert.equal(t.net.calls.length, 1);
  assert.equal(t.status().connected, true);
  await t.app.stop();
});

test('/data unreadable: prices still read, nothing written, said; read again later', async () => {
  const store = createMemoryStore({ keep: 1 });
  store.unreadable = true;
  const t = await setup({ store });
  await t.run();
  assert.equal(t.last(F(N, 'price')), dynamicPrice(Q10));
  assert.equal(store.saves, 0);
  assert.match(t.status().message.en, /\/data unreadable/);
  store.unreadable = false;
  await t.advance(11 * SECOND);
  assert.doesNotMatch(t.status().message.en, /\/data unreadable/);
  await t.app.stop();
});

test('/data that hangs never holds the start', async () => {
  const store = createMemoryStore();
  store.hang = true;
  const t = await setup({ store });
  await t.run(6 * SECOND);
  assert.equal(t.last(F(N, 'price')), dynamicPrice(Q10));
  await t.app.stop();
});

test('/data: days kept, a restart reads nothing again; foreign content ignored', async () => {
  const store = createMemoryStore();
  const t = await setup({ store });
  await t.run();
  await t.app.stop();
  const t2 = await setup({ store, start: NOW + HOUR });
  await t2.run();
  assert.equal(t.net.calls.length, 1);
  assert.equal(t2.net.calls.length, 0);
  assert.equal(t2.last(F(N, 'price')), dynamicPrice(Q10 + 4));
  await t2.app.stop();
  const bad = createMemoryStore({
    days: { [N]: { [TODAY]: { values: 'x' } }, evil: { [TODAY]: { values: [] } } },
    levels: { [N]: { q: NOW + 10 * HOUR, level: 'cheap' } },
    waits: { 'x|y': { next: NOW + 1000 } },
    pause: { until: NOW + 100 * HOUR },
  });
  const t3 = await setup({ store: bad });
  await t3.run();
  assert.equal(t3.net.calls.length, 1);
  assert.equal(t3.last(F(N, 'price')), dynamicPrice(Q10));
  assert.ok(!('evil' in bad.data.days));
  await t3.app.stop();
});

test('config: no tariff, nothing asked; unknown values said; Test makes no request', async () => {
  const t = await setup({ config: { tariffs: ['bogus'] } });
  await t.run();
  assert.equal(t.net.calls.length, 0);
  assert.equal(t.status().connected, false);
  assert.match(t.status().message.en, /Choose your EKZ tariff.*1 chosen value\(s\) ignored/);
  assert.match((await t.app.testConnection()).en, /No tariff chosen/);
  await t.gladys.fake.configUpdated({ tariffs: ['integrated_400D'] });
  await t.advance(SECOND);
  assert.equal(t.net.calls.length, 1);
  const answer = await t.gladys.fake.action('test', {});
  assert.equal(t.net.calls.length, 1);
  assert.match(JSON.stringify(answer), /now 0\.2400 CHF\/kWh \(dynamic\)/);
  await t.app.stop();
});

test('device created after the start: its states are published at once', async () => {
  const t = await setup();
  await t.run();
  const before = t.states(F(N, 'price')).length;
  await t.gladys.fake.deviceCreated(t.gladys.fake.discoveredDevices[0]);
  assert.equal(t.states(F(N, 'price')).length, before + 1);
  await t.app.stop();
});

test('stop: no timer left, the request on the wire cut and its answer unused', async () => {
  let release;
  const net = createNet(
    () =>
      // A fetch that does not honour the abort: its late answer must stay unused.
      new Promise((resolve) => {
        release = () => resolve(json(dayAnswer(N, TODAY, dynamicPrice)));
      }),
  );
  const t = await setup({ net });
  await t.run();
  assert.equal(net.calls.length, 1);
  await t.app.stop();
  release();
  await t.advance(HOUR);
  assert.equal(t.last(F(N, 'price')), undefined);
  assert.equal(t.store.data.days?.[N]?.[TODAY], undefined, 'nothing kept');
  assert.equal(t.pending.size, 0);
});

test('several tariffs with a slow Gladys: each one announced', async () => {
  const days = { ...normalDays(), ...normalDays('electricity_dynamic', 'electricity_standard') };
  const t = await setup({
    net: apiNet(days),
    config: { tariffs: ['electricity_dynamic', 'integrated_400D'] },
    start: at(TODAY, '03:50'),
  });
  const original = t.gladys.publishSceneEvent.bind(t.gladys);
  t.gladys.publishSceneEvent = async (key, data) => {
    await new Promise((r) => setImmediate(r));
    return original(key, data);
  };
  await t.run();
  await t.advance(at(TODAY, '04:00') + 5 * SECOND - t.clock.now);
  assert.deepEqual(
    t
      .events()
      .map((e) => e.data.device)
      .sort(),
    [DEVICE('electricity_dynamic'), DEVICE(N)],
  );
  await t.app.stop();
});

test('a restart during a request that never answered does not ask again at once', async () => {
  const store = createMemoryStore();
  const net = createNet(() => new Promise(() => {}));
  const config = { tariffs: [S] };
  const t = await setup({ net, store, config });
  await t.run();
  assert.equal(net.calls.length, 1);
  await t.app.stop();
  const t2 = await setup({ net, store, config, start: t.clock.now + MINUTE });
  await t2.run();
  assert.equal(net.calls.length, 1, 'the attempt was in /data before the request');
  await t2.app.stop();
});

test('before the deadline of a day, a held standard day is never shown for it', async () => {
  // Tomorrow's standard prices held (read earlier), the dynamic ones not yet published.
  const days = normalDays(N, S, [TODAY, TOMORROW]);
  delete days[N][TOMORROW];
  const store = createMemoryStore();
  const t0 = await setup({ net: apiNet(days), store, config: { tariffs: [S] } });
  await t0.run();
  await t0.advance(at(TODAY, '18:10') - t0.clock.now);
  await t0.app.stop();
  assert.ok(store.data.days[S][TOMORROW]);
  const t = await setup({ net: apiNet(days), store, start: at(TODAY, '19:00') });
  await t.run();
  assert.equal(t.last(F(N, 'tomorrow_average')), undefined);
  assert.equal(t.last(F(N, 'today_average')), 0.2475);
  await t.app.stop();
});

// Prices that encode the quarter index (dynamicPrice(i)) on the days of the change of time.
async function dayOfChange(date, checks) {
  const days = { [N]: { [date]: dayAnswer(N, date, dynamicPrice) } };
  const start = localMidnight(date) + 7 * QUARTER + 5 * MINUTE;
  const t = await setup({ net: apiNet(days), start });
  await t.run();
  for (const [quarter, expected] of checks) {
    const target = localMidnight(date) + quarter * QUARTER + 5 * MINUTE;
    await t.advance(target - t.clock.now);
    assert.equal(t.last(F(N, 'price')), dynamicPrice(expected), `price in quarter ${quarter}`);
    assert.equal(t.last(F(N, 'next_price')), dynamicPrice(expected + 1), `next ${quarter}`);
  }
  await t.app.stop();
}

test('change of time to winter (100 quarters): each quarter has its own price', async () => {
  // 02:05 summer time (8), 02:05 winter time (12), 03:05 (16): the index counts from midnight.
  await dayOfChange('2026-10-25', [
    [7, 7],
    [8, 8],
    [12, 12],
    [16, 16],
    [90, 90],
  ]);
});

test('change of time to summer (92 quarters): each quarter has its own price', async () => {
  // 01:05 (4), 03:05 summer time (8): there is no 02:xx.
  await dayOfChange('2027-03-28', [
    [7, 7],
    [8, 8],
    [12, 12],
    [90, 90],
  ]);
});

test('429 with a huge Retry-After: paused for 6 hours at most', async () => {
  const store = createMemoryStore();
  const net = createNet(() => json({}, 429, { 'retry-after': '7200000' }));
  const t = await setup({ net, store });
  await t.run();
  assert.equal(net.calls.length, 1);
  assert.match(t.status().message.en, /paused until 16:07/);
  assert.ok(store.data.pause.until <= t.clock.now + 6 * HOUR);
  await t.advance(5 * HOUR + 50 * MINUTE);
  assert.equal(net.calls.length, 1);
  await t.advance(30 * MINUTE);
  assert.equal(net.calls.length, 2, 'asked again after the 6 hours');
  await t.app.stop();
});

test('the next tick never comes before the quarter it waits for', async () => {
  const t = await setup({ start: at(TODAY, '10:14') + 59 * SECOND });
  await t.run(100);
  assert.ok(
    [...t.pending.values()].every((timer) => timer.at > t.clock.now),
    'no timer already due',
  );
  assert.equal(t.last(F(N, 'price')), dynamicPrice(Q10));
  await t.advance(3 * SECOND);
  assert.equal(t.last(F(N, 'price')), dynamicPrice(Q10 + 1));
  await t.app.stop();
});

test('/data readable again: what was read meanwhile is written at once', async () => {
  const store = createMemoryStore({ keep: 1 });
  store.unreadable = true;
  const t = await setup({ store });
  await t.run();
  assert.equal(store.saves, 0);
  store.unreadable = false;
  await t.advance(11 * SECOND);
  assert.ok(store.saves >= 1);
  assert.ok(store.data.days?.[N]?.[TODAY], 'the day is in /data');
  await t.app.stop();
});
