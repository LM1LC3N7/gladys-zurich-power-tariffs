# CLAUDE.md

Project rules for coding assistants (Claude Code reads this file) and for
human contributors.

## What this is

A Gladys Assistant **external integration** of type `device` (Node.js 22+,
ESM, no build step, sandboxed Docker container, `@gladysassistant/integration-sdk`
0.16). It reads the EKZ (Zurich) electricity tariffs from the public EKZ
Tariffs API (`/v1/tariffs`, no key), one device per tariff chosen, and fires
scene events on the cheapest and dearest quarters. Unofficial. Read-only:
nothing is ever commanded.

## Commands

```bash
npm install
npm test                          # node --test (or gi test)
npm run lint && npm run format:check
memcap node scripts/mutants.mjs   # mutation check, one mutant at a time
```

## Architecture

```
index.js          SDK wiring only (src/handlers.js)
src/app.js        ZurichTariffsApp: lifecycle, reads, fallback, states, events, status, Test
src/tariffs.js    tariffs offered, request of a day, reading of an answer, deadline (pure)
src/levels.js     day figures, cheap/normal/expensive levels (pure)
src/devices.js    the device of a tariff (pure)
src/config.js     configuration normalized (pure)
src/time.js       Europe/Zurich local time (pure)
src/http.js       the only network access (User-Agent, bounds, deadline, Retry-After)
src/store.js      /data file
```

## Rules

- **One read per day and tariff**: tomorrow from 18:05, a complete day never
  read again ("once published they do not change"), retries bounded, 429/5xx
  pause kept in /data. Never more requests to be faster.
- **Never guess a price.** A quarter without a CHF_kWh value is unknown and
  never published (never 0). The standard tariff is shown only after the
  deadline of the day (`deadlineOf`), as EKZ applies it, and always said.
- **The public endpoint does not know the user's metering point**: the user
  chooses the tariff. `/customerTariffs` (OIDC) is out of v1.
- **Keys are forever**: tariff names (device ids, config values), feature
  keys, scene trigger keys.
- **Versions**: read from package.json (`src/constants.js`), never written
  in `src/` or the tests; bumped by the Release workflow only.
- **Attribution**: EKZ as the source, never suggest EKZ endorses it.
- Bilingual texts (en/fr), CHANGELOG `[Unreleased]`.
