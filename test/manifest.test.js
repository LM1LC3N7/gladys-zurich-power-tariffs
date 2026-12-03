// -----------------------------------------------------------------------------
// The manifest is the contract with Gladys and the store: these tests tie it
// to the code (config, action, scene triggers, devices), so
// a key renamed on one side only fails here. No version is pinned: only its
// shape and its agreement across files. When the Gladys clone is on the
// machine, the core's own manifest validation runs on it too.
// -----------------------------------------------------------------------------

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { createFakeGladys } from '@gladysassistant/integration-sdk/testing';
import { ACTIONS } from '../src/constants.js';
import { DEFAULTS, normalizeConfig } from '../src/config.js';
import { buildDevice } from '../src/devices.js';
import { TEXTS } from '../src/i18n.js';
import { TARIFFS } from '../src/tariffs.js';

const CORE = '/home/claude/code/Gladys/server';
const coreRequire = createRequire(import.meta.url);
const UNITS = existsSync(`${CORE}/utils/constants.js`)
  ? coreRequire(`${CORE}/utils/constants.js`).DEVICE_FEATURE_UNITS_BY_CATEGORY
  : { currency: [] };
const normalizeSupportedOptions = existsSync(`${CORE}/utils/normalizeSupportedOptions.js`)
  ? coreRequire(`${CORE}/utils/normalizeSupportedOptions.js`).normalizeSupportedOptions
  : undefined;

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const manifest = JSON.parse(read('gladys-assistant-integration.json'));
const handlers = read('src/handlers.js');
const app = read('src/app.js');
const field = (key) => manifest.config_schema.find((f) => f.key === key);

function* texts(node, path = '') {
  if (Array.isArray(node)) {
    for (const [i, entry] of node.entries()) yield* texts(entry, `${path}[${i}]`);
  } else if (node && typeof node === 'object') {
    if ('en' in node || 'fr' in node) {
      yield [path, node];
      return;
    }
    for (const [key, value] of Object.entries(node)) yield* texts(value, `${path}.${key}`);
  }
}

test('the store basics, the version agreeing everywhere, never pinned', () => {
  assert.equal(manifest.manifest_version, 1);
  assert.equal(manifest.type, 'device');
  assert.equal(manifest.gladys_version, '>=5.3.0', 'countries need 5.3.0');
  const pkg = JSON.parse(read('package.json'));
  const lock = JSON.parse(read('package-lock.json'));
  assert.equal(pkg.name, 'gladys-zurich-power-tariffs');
  assert.equal(lock.name, pkg.name);
  assert.match(pkg.version, /^\d+\.\d+\.\d+$/);
  assert.equal(manifest.version, pkg.version);
  assert.equal(lock.version, pkg.version);
  assert.equal(lock.packages[''].version, pkg.version);
  assert.equal(
    manifest.docker_image,
    `ghcr.io/lm1lc3n7/gladys-zurich-power-tariffs:${manifest.version}`,
  );
  assert.match(
    manifest.cover_image,
    /^https:\/\/raw\.githubusercontent\.com\/LM1LC3N7\/gladys-zurich-power-tariffs\//,
  );
  assert.ok(manifest.name.length <= 30, manifest.name);
  assert.deepEqual(manifest.transports, ['cloud']);
  assert.deepEqual(manifest.categories, ['energy']);
  assert.equal(manifest.keywords, undefined);
  assert.deepEqual(manifest.countries, ['CH']);
  assert.equal(pkg.scripts.test, 'node --test --test-timeout=60000');
  assert.equal(pkg.license, 'Apache-2.0');
  assert.deepEqual(Object.keys(pkg.dependencies).sort(), ['@gladysassistant/integration-sdk']);
  for (const lang of ['en', 'fr']) {
    const length = manifest.description[lang].length;
    assert.ok(length >= 10 && length <= 100, `description.${lang}: ${length} characters`);
    const docs = read(`docs/${lang}.md`);
    assert.ok(docs.length >= 300);
    assert.match(docs, /never been tested with a real|jamais été testée avec un vrai/i);
    assert.match(docs, /EKZ Tariffs/);
  }
  // No version written in the code: read from package.json.
  for (const file of ['src/constants.js', 'src/app.js', 'src/http.js']) {
    assert.doesNotMatch(read(file), /\d+\.\d+\.\d+/, file);
  }
});

test('every text is in English and French; sections within their limits', () => {
  for (const [path, entry] of texts(manifest)) {
    for (const lang of ['en', 'fr']) assert.ok(entry[lang]?.trim(), `${path} needs ${lang}`);
  }
  for (const section of manifest.config_schema.filter((f) => f.type === 'section')) {
    for (const lang of ['en', 'fr']) assert.ok(section.description[lang].length <= 1000);
    assert.ok((section.links ?? []).every((l) => l.url.startsWith('https://')));
  }
});

test('no key starts with gladys_; no secret at all; nothing said encrypted', () => {
  for (const f of manifest.config_schema) {
    assert.doesNotMatch(f.key, /^gladys_/);
    assert.notEqual(f.type, 'secret');
    assert.notEqual(f.type, 'password');
  }
  for (const file of [
    'gladys-assistant-integration.json',
    'docs/en.md',
    'docs/fr.md',
    'README.md',
    'CHANGELOG.md',
    'TODO.md',
    'CLAUDE.md',
    'src/i18n.js',
  ]) {
    assert.doesNotMatch(read(file), /chiffré|chiffrement|encrypt|hachage/i, file);
  }
});

test('the config: the tariffs offered are those of the code, defaults agree', () => {
  const tariffs = field('tariffs');
  assert.equal(tariffs.type, 'multi_select');
  assert.equal(tariffs.required, true);
  assert.equal(tariffs.default, undefined, 'no default tariff');
  assert.deepEqual(
    tariffs.options.map((o) => o.value),
    Object.keys(TARIFFS),
  );
  for (const key of ['cheap_quarters', 'expensive_quarters']) {
    assert.equal(field(key).default, DEFAULTS[key]);
    assert.equal(field(key).min, 0);
    assert.equal(field(key).max, 48);
  }
  const defaults = Object.fromEntries(
    manifest.config_schema.filter((f) => 'default' in f).map((f) => [f.key, f.default]),
  );
  assert.deepEqual(normalizeConfig(defaults), normalizeConfig({}));
});

test('the action and the scene triggers are those the code handles; nothing commanded', () => {
  assert.deepEqual(
    manifest.actions.map((a) => a.key),
    Object.values(ACTIONS),
  );
  assert.ok(handlers.includes('onAction(ACTIONS.TEST'));
  for (const a of manifest.actions) assert.ok(a.timeout_seconds >= 5 && a.timeout_seconds <= 120);
  assert.ok(!handlers.includes('onSetValue'));
  assert.equal(manifest.scene_actions, undefined);
  const keys = manifest.scene_triggers.map((t) => t.key);
  assert.deepEqual(keys, [
    'low_price_started',
    'low_price_ended',
    'high_price_started',
    'high_price_ended',
  ]);
  for (const key of keys) assert.ok(app.includes(`'${key}'`), key);
  for (const trigger of manifest.scene_triggers) {
    assert.deepEqual(
      trigger.fields.map((f) => [f.key, f.source]),
      [['device', 'devices']],
    );
    assert.deepEqual(
      trigger.variables.map((v) => v.key),
      ['price', 'level', 'source', 'next_change'],
    );
  }
});

test('the core accepts the manifest (its own validation, when the clone is here)', (t) => {
  const path = `${CORE}/lib/external-integration/externalIntegration.validateManifest.js`;
  if (!existsSync(path)) {
    t.skip('no Gladys clone');
    return;
  }
  // In a child process with its own directory: loading the core opens a
  // DuckDB file in the current directory.
  const dir = mkdtempSync(join(tmpdir(), 'zpt-core-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const manifestPath = fileURLToPath(
    new URL('../gladys-assistant-integration.json', import.meta.url),
  );
  const script = `const { validateManifest } = require(${JSON.stringify(path)});
    validateManifest(require(${JSON.stringify(manifestPath)})); console.log('VALID');`;
  const out = execFileSync(process.execPath, ['-e', script], {
    cwd: dir,
    encoding: 'utf8',
    timeout: 60_000,
  });
  assert.match(out, /VALID/);
});

test('the devices: units of the core only, read-only, no switch, name of 30 at most', () => {
  const gladys = createFakeGladys({ selector: 'zurich-power-tariffs' });
  for (const name of Object.keys(TARIFFS)) {
    const device = buildDevice(gladys, name);
    assert.ok(device.name.length <= 30, device.name);
    for (const f of device.features) {
      assert.equal(f.read_only, true);
      assert.equal(f.has_feedback, false);
      assert.notEqual(f.category, 'switch');
      assert.ok(!/binary/.test(f.type));
      assert.ok(typeof f.min === 'number' && typeof f.max === 'number');
      if (f.unit) assert.ok(UNITS[f.category].includes(f.unit), f.external_id);
      const options = f.supported_options ?? [];
      for (const o of options) {
        assert.equal(typeof o.label, 'string');
        assert.ok(o.label.trim() === o.label && o.label.length > 0);
      }
      if (normalizeSupportedOptions && options.length) {
        assert.deepEqual(normalizeSupportedOptions(options), options);
      }
    }
  }
});

test('every runtime text exists in both languages, same placeholders', () => {
  for (const [key, entry] of Object.entries(TEXTS)) {
    assert.deepEqual(Object.keys(entry).sort(), ['en', 'fr'], key);
    const names = (text) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
    assert.deepEqual(names(entry.fr), names(entry.en), key);
  }
});
