// -----------------------------------------------------------------------------
// The pure parts: local time of Zurich, the request of a day, the reading of
// real and hostile answers, the fallback deadline, the levels, the config and
// the HTTP bounds.
// -----------------------------------------------------------------------------

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { normalizeConfig } from '../src/config.js';
import { HttpError, getJson, retryAfterMs } from '../src/http.js';
import { levelsOf, statsOf } from '../src/levels.js';
import {
  AnswerError,
  TARIFFS,
  STANDARDS,
  checkDay,
  complete,
  dayUrl,
  deadlineOf,
  dynamicApplies,
  isDynamic,
  parseDay,
  quartersOf,
} from '../src/tariffs.js';
import { isoLocal, local, localMidnight } from '../src/time.js';
import { USER_AGENT, VERSION } from '../src/constants.js';

const fixture = (name) =>
  JSON.parse(readFileSync(new URL(`./fixtures/${name}.json`, import.meta.url), 'utf8'));

test('local days of Zurich: 96 quarters, 92 in spring, 100 in autumn; ISO with offset', () => {
  assert.equal(quartersOf('2026-12-03'), 96);
  assert.equal(quartersOf('2027-03-28'), 92);
  assert.equal(quartersOf('2026-10-25'), 100);
  assert.equal(isoLocal(localMidnight('2026-12-03')), '2026-12-03T00:00:00+01:00');
  assert.equal(isoLocal(localMidnight('2026-07-01')), '2026-07-01T00:00:00+02:00');
  assert.equal(local(Date.parse('2026-12-03T23:30:00Z')).date, '2026-12-04');
});

test('the request of a day: tariff name and the two local midnights, + encoded', () => {
  const url = new URL(
    dayUrl('https://api.tariffs.ekz.ch/v1/tariffs', 'integrated_400D', '2027-03-28'),
  );
  assert.equal(url.searchParams.get('tariff_name'), 'integrated_400D');
  assert.equal(url.searchParams.get('start_timestamp'), '2027-03-28T00:00:00+01:00');
  assert.equal(url.searchParams.get('end_timestamp'), '2027-03-29T00:00:00+02:00');
  assert.match(url.search, /%2B01%3A00/);
});

test('the User-Agent is the integration own, its version read from package.json', () => {
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  assert.equal(VERSION, pkg.version);
  assert.equal(
    USER_AGENT,
    `gladys-zurich-power-tariffs/${pkg.version} (+https://github.com/LM1LC3N7/gladys-zurich-power-tariffs)`,
  );
});

test('real answers (2026-12-03): 400D complete, tomorrow of Energie Dynamisch unknown', () => {
  const d = parseDay(fixture('integrated_400D'), 'integrated_400D', '2026-12-03');
  assert.equal(d.values.length, 96);
  assert.ok(complete(d));
  assert.equal(d.values[40], 0.2698);
  assert.equal(d.published, Date.parse('2026-12-02T17:49:46+01:00'));
  assert.ok(dynamicApplies(d, '2026-12-03'));
  // The answer of two days gave tomorrow with its monthly fee only.
  const answer = fixture('electricity_dynamic');
  assert.ok(complete(parseDay(answer, 'electricity_dynamic', '2026-12-03')));
  const tomorrow = parseDay(answer, 'electricity_dynamic', '2026-12-04');
  assert.ok(
    tomorrow.values.every((v) => v === null),
    'never a 0 for a missing price',
  );
  const st = parseDay(fixture('integrated_400ST'), 'integrated_400ST', '2026-12-04');
  assert.ok(complete(st));
  assert.ok(st.values.every((v) => v === 0.2428));
});

test('hostile answers: not the API, too many, out of range, off the grid, conflicting', () => {
  assert.throws(() => parseDay(null, 'integrated_400D', '2026-12-03'), AnswerError);
  assert.throws(() => parseDay([], 'integrated_400D', '2026-12-03'), AnswerError);
  assert.throws(() => parseDay({ prices: {} }, 'integrated_400D', '2026-12-03'), AnswerError);
  assert.throws(
    () => parseDay({ prices: new Array(401).fill({}) }, 'integrated_400D', '2026-12-03'),
    AnswerError,
  );
  const q = (start, end, entries, component = 'integrated') => ({
    start_timestamp: start,
    end_timestamp: end,
    [component]: entries,
  });
  const kwh = (value) => [{ unit: 'CHF_kWh', value }];
  const d = parseDay(
    {
      prices: [
        q('2026-12-03T00:00:00+01:00', '2026-12-03T00:15:00+01:00', kwh(0.2)),
        q('2026-12-03T00:15:00+01:00', '2026-12-03T00:30:00+01:00', kwh('0.2')),
        q('2026-12-03T00:30:00+01:00', '2026-12-03T00:45:00+01:00', kwh(-0.1)),
        q('2026-12-03T00:45:00+01:00', '2026-12-03T01:00:00+01:00', kwh(6)),
        q('2026-12-03T01:00:00+01:00', '2026-12-03T01:30:00+01:00', kwh(0.2)),
        q('2026-12-03T01:05:00+01:00', '2026-12-03T01:20:00+01:00', kwh(0.2)),
        q('2026-12-03T01:15:00+01:00', '2026-12-03T01:30:00+01:00', kwh(0.2), 'grid'),
        q('2026-12-03T01:30:00+01:00', '2026-12-03T01:45:00+01:00', kwh(0.21)),
        q('2026-12-03T01:30:00+01:00', '2026-12-03T01:45:00+01:00', kwh(0.22)),
        q('2026-12-03T01:45:00+01:00', '2026-12-03T02:00:00+01:00', [
          { unit: 'CHF_kWh', value: 0.2 },
          { unit: 'CHF_kWh', value: 0.3 },
        ]),
        q('2026-12-03T02:00:00+01:00', '2026-12-03T02:15:00+01:00', [
          ...kwh(0.25),
          { unit: 'CHF_m', value: 3 },
        ]),
        q('2026-12-03T02:15:00+01:00', '2026-12-03T02:30:00+01:00', kwh(-6)),
        q('2026-12-04T00:00:00+01:00', '2026-12-04T00:15:00+01:00', kwh(0.2)),
        q('nope', '2026-12-03T02:15:00+01:00', kwh(0.2)),
        null,
      ],
    },
    'integrated_400D',
    '2026-12-03',
  );
  assert.deepEqual(d.values.slice(0, 9), [0.2, null, -0.1, null, null, null, null, null, 0.25]);
  // A negative price is one down to the bound; below it, not a price.
  assert.equal(d.values[9], null);
  assert.equal(d.published, null);
  assert.ok(!complete(d));
  // A day kept in /data is checked again.
  assert.equal(checkDay({ values: [1] }, '2026-12-03'), undefined);
  assert.deepEqual(
    checkDay({ values: new Array(96).fill(9), published: 'x' }, '2026-12-03').values[0],
    null,
  );
});

test('the deadline: midnight in 2026, 20:00 the day before from 2027', () => {
  assert.equal(deadlineOf('2026-12-31'), Date.parse('2026-12-31T00:00:00+01:00'));
  assert.equal(deadlineOf('2027-01-01'), Date.parse('2026-12-31T20:00:00+01:00'));
  const day = { published: Date.parse('2027-01-14T20:30:00+01:00'), values: [0.2] };
  day.values = new Array(96).fill(0.2);
  assert.ok(!dynamicApplies(day, '2027-01-15'), 'published after 20:00: standard');
  day.published = Date.parse('2027-01-14T17:50:00+01:00');
  assert.ok(dynamicApplies(day, '2027-01-15'));
  day.values[5] = null;
  assert.ok(!dynamicApplies(day, '2027-01-15'), 'incomplete: never');
});

test('every dynamic tariff has a standard counterpart of the same component', () => {
  for (const [name, t] of Object.entries(TARIFFS)) {
    assert.ok(t.short.length <= 30, name);
    if (!isDynamic(name)) continue;
    const standard = TARIFFS[t.standard] ?? STANDARDS[t.standard];
    assert.ok(standard, name);
    assert.equal(standard.component, t.component, name);
  }
});

test('levels: cheapest and dearest of the day, ties to the earlier, flat day all normal', () => {
  assert.equal(statsOf([1, null]), undefined);
  assert.deepEqual(statsOf([0.1, 0.3, 0.2]), { min: 0.1, max: 0.3, average: 0.2 });
  assert.deepEqual(levelsOf([0.3, 0.1, 0.2, 0.1, 0.5], 1, 1), [
    'normal',
    'cheap',
    'normal',
    'normal',
    'expensive',
  ]);
  assert.deepEqual(levelsOf([0.2, 0.2, 0.2], 2, 2), ['normal', 'normal', 'normal']);
  assert.deepEqual(levelsOf([0.1, 0.2], 2, 2), ['cheap', 'expensive']);
  assert.deepEqual(levelsOf([0.1, 0.2, 0.3], 0, 0), ['normal', 'normal', 'normal']);
  assert.equal(levelsOf([0.1, null], 1, 1), undefined);
});

test('config: known tariffs in order, at most 6, quarters bounded', () => {
  assert.deepEqual(normalizeConfig({}), { tariffs: [], cheap: 16, expensive: 16, unknown: 0 });
  const c = normalizeConfig({
    tariffs: ['integrated_400ST', 'bogus', 'integrated_400D', 'integrated_400D'],
    cheap_quarters: '8',
    expensive_quarters: 49,
  });
  assert.deepEqual(c, {
    tariffs: ['integrated_400D', 'integrated_400ST'],
    cheap: 8,
    expensive: 16,
    unknown: 1,
  });
  assert.equal(normalizeConfig({ cheap_quarters: 2.5 }).cheap, 16);
  assert.deepEqual(
    normalizeConfig({ tariffs: 'electricity_dynamic, grid_400D_inclFees' }).tariffs,
    ['electricity_dynamic', 'grid_400D_inclFees'],
  );
  const all = normalizeConfig({ tariffs: Object.keys(TARIFFS) });
  assert.equal(all.tariffs.length, 6);
  assert.equal(all.unknown, Object.keys(TARIFFS).length - 6);
});

test('HTTP: a huge answer is cut while it arrives; Retry-After read; status kept', async () => {
  let pulled = 0;
  const big = new ReadableStream({
    pull(controller) {
      pulled += 1;
      controller.enqueue(new Uint8Array(64 * 1024));
      if (pulled > 100) controller.close();
    },
  });
  await assert.rejects(
    getJson(async () => new Response(big), 'https://x/', { maxBytes: 256 * 1024 }),
    (err) => err instanceof HttpError && err.code === 'too_large',
  );
  assert.ok(pulled < 10, `read ${pulled} chunks`);
  await assert.rejects(
    getJson(
      async () => new Response('busy', { status: 429, headers: { 'retry-after': '120' } }),
      'https://x/',
      {},
    ),
    (err) => err.status === 429 && err.retryAfter === 120_000,
  );
  await assert.rejects(
    getJson(async () => new Response('{"prices": ['), 'https://x/', {}),
    (err) => err.code === 'parse',
  );
  assert.equal(
    retryAfterMs('Thu, 03 Dec 2026 10:00:00 GMT', Date.parse('2026-12-03T09:59:00Z')),
    60_000,
  );
  let headers;
  await getJson(
    async (url, init) => {
      headers = init.headers;
      return new Response('{}');
    },
    'https://x/',
    {},
  );
  assert.equal(headers['User-Agent'], USER_AGENT);
  assert.equal(headers.Accept, 'application/json');
});

test('HTTP: a request that never answers ends at its deadline', async () => {
  const hang = (url, init) =>
    new Promise((resolve, reject) => {
      init.signal.addEventListener('abort', () => reject(new Error('aborted')));
    });
  await assert.rejects(
    getJson(hang, 'https://x/', { timeoutMs: 50 }),
    (err) => err.code === 'timeout',
  );
});
