// -----------------------------------------------------------------------------
// On a real clock (sped up): the price published every quarter of an hour,
// never faster; tomorrow asked every 30 minutes while not published, never
// faster. Cleanup in t.after: a failing test never leaves the app running.
// -----------------------------------------------------------------------------

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createFakeGladys } from '@gladysassistant/integration-sdk/testing';
import { ZurichTariffsApp } from '../src/app.js';
import { QUARTER, RETRY_TOMORROW } from '../src/constants.js';
import { registerHandlers } from '../src/handlers.js';
import { createMemoryStore } from '../src/store.js';
import { SELECTOR, TODAY, apiNet, at, normalDays } from './helpers/app.js';
import { measurePeriod, realClock, spyOn } from './helpers/realclock.js';

async function start(t, { speed, startAt, net = apiNet(normalDays()) }) {
  const clock = realClock({ speed, start: startAt });
  const gladys = createFakeGladys({ selector: SELECTOR, config: { tariffs: ['integrated_400D'] } });
  await gladys.connect();
  const quiet = () => {};
  const app = new ZurichTariffsApp({
    gladys,
    logger: { info: quiet, warn: quiet, error: quiet, debug: quiet },
    now: clock.now,
    monotonic: clock.monotonic,
    timers: clock.timers,
    fetchImpl: net.fetch,
    store: createMemoryStore(),
  });
  registerHandlers(gladys, app, { error: quiet });
  t.after(async () => {
    await app.stop();
    clock.close();
  });
  return { app, gladys, clock, net };
}

test('real clock: the price published every quarter, never faster', async (t) => {
  const speed = 1000;
  const { app, gladys, clock } = await start(t, { speed, startAt: at(TODAY, '10:07') });
  const calls = spyOn(gladys, 'publishStates', clock);
  await app.connected();
  // The first publication is the start's; then one a quarter.
  await measurePeriod(calls, { count: 3, period: QUARTER, speed, skip: 1 });
  await app.stop();
  assert.equal(clock.pending, 0);
});

test('real clock: tomorrow asked every 30 minutes while not published', async (t) => {
  const speed = 4000;
  const net = apiNet(normalDays());
  const { app, clock } = await start(t, { speed, net, startAt: at(TODAY, '18:00') });
  const calls = [];
  const fetch = net.fetch;
  app.fetchImpl = (url, init) => {
    if (url.includes('start_timestamp=2026-12-04')) calls.push(clock.monotonic());
    return fetch(url, init);
  };
  await app.connected();
  await measurePeriod(calls, { count: 3, period: RETRY_TOMORROW, speed });
});
