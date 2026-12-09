# TODO

## Before announcing

- [x] Review r1 (xhigh: energy, cloud data): fixes done (change-of-time and 6 h pause tests, bounded fake clock, negative prices, no useless hourly reads after the deadline, /data written when read again, standard read ahead from 23:30).
- [ ] Turn on "Private vulnerability reporting" (SECURITY.md points there).
- [ ] Add the `gladys-assistant-integration` topic at publication only.
- [ ] Store field not set in the manifest: `keywords` (EKZ, Zürich, dynamic
      tariff, dynamischer Tarif, 400D, Strompreis, Switzerland).

## To watch

- [ ] Not tested with a real EKZ contract or EMS. The API was called for real
      from the VM on 2026-12-03 (fixtures in `test/fixtures`): 96 quarters of
      today, tomorrow given with its monthly fee only before 18:00.
- [ ] Fallback deadline: midnight for 2026 (OpenAPI description), 20:00 the
      day before from 2027 (tariff sheet 2027). Check the 2027 OpenAPI text
      in January.
- [ ] The dynamic grid tariff depends on the "Tarifcluster" of the
      transformer station: the public profile may differ from the bill.
      `/customerTariffs` (OIDC, EMS registration form, compatibility list)
      would give the exact one: out of v1.
- [ ] No published quota: one request at a time, 5 s apart, about 1 to 3
      requests a day per tariff in normal use.
- [ ] Negative prices are accepted down to -5 CHF/kWh (`MIN_PRICE`, `min` of the
      features): the lower bound of EKZ's technical description was not found
      in this repository, to check against the 2027 text.
- [ ] A dynamic day answered without prices after its deadline is asked no
      more (in memory only: asked once more after a restart).
- [ ] Mutants that survive without gravity (a small test each, if wanted): R3
      `published === null` counted in time (`src/tariffs.js`); R4 a wait in
      /data beyond 6 h accepted; R9 a level in /data dated in the future
      accepted; R15 `getConfig()` retry without doubling; R16 /data
      overwriting a day already in memory.
- [ ] Ideas: VAT option, regional fees, an energy contract template
      (delegated pricing) from these prices.

## Decisions

- **Logo (2026-12-09)**: official EKZ logo taken from the header of https://www.ekz.ch (ekz_logo.svg, unmodified); /de/ueber-ekz/rechtliches/nutzungsbedingungen.html only has a general clause (reproducing website elements needs written consent and a source), no rule on the logo or the marks; holder Elektrizitätswerke des Kantons Zürich (EKZ) read in the impressum. Trademark notice added.
- Version 0.1.0 set by hand (package.json, lock, manifest, docker_image).
- Name `gladys-zurich-power-tariffs` (descriptive, EKZ is a public company;
  "EKZ" in the description and docs), lot 27 question 2.
- `gladys_version: ">=5.3.0"`: `countries: ["CH"]` needs 5.3.0.
- Curated list of 11 household tariffs (dynamic 400D all-in, energy only,
  grid only; fixed 400ST, 400F, 400WP; EKZ and Einsiedeln), every name checked
  against the real API on 2026-12-03. No default: a wrong tariff would go
  unnoticed.
- One request per local day and tariff (start and end at the local
  midnights): the publication time is per day, which decides the fallback.
- A dynamic day read complete but published after the deadline: the standard
  tariff (EKZ rule), never read again.
- Levels relative to the day (N cheapest / N dearest quarters), not absolute
  thresholds: Gladys' own "device value" trigger on "price now" does those.
- Scene events only on a change seen between two quarters at most 2 h apart;
  the last level is kept in /data (no repeat after a restart).
- Test button makes no request.
- No widget, no energy contract template in v1.

- Review r2 minor (`_lots/lot27/reviews/zurich-power-tariffs-r2.md`): a mutant moving the deadline one hour earlier survives (`src/app.js:388`): add an assertion "no standard value published between 23:30 and midnight" to the 2026 fallback test.
