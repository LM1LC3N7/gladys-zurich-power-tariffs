# gladys-zurich-power-tariffs

Unofficial [Gladys Assistant](https://gladysassistant.com) integration, not
endorsed by EKZ: the **electricity tariffs of EKZ** (Zurich) for every quarter
of an hour, the dynamic tariff (400D) or a fixed one, read once a day from the
public EKZ Tariffs API (no account, no key). One device per tariff chosen
(price now, next quarter, today's range and average, tomorrow's average) and
scene triggers for the cheapest and dearest quarters of the day. Read-only:
nothing is ever controlled. Never tested with a real EKZ contract: see the
documentation.

- Documentation: [English](docs/en.md), [français](docs/fr.md).
- Data: [EKZ Tariffs API](https://api.tariffs.ekz.ch) (public `/v1/tariffs`),
  Elektrizitätswerke des Kantons Zürich. See
  [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
- Requires Gladys 5.3.0 or later (`countries`).

## Development

```bash
npm install
npm test                          # node --test
npm run lint
npm run format:check
memcap node scripts/mutants.mjs   # mutation check, one mutant at a time
node scripts/cover.mjs cover.png  # the store cover
```

The release (version, image, GitHub Release) is made by the Release workflow
of the template. Licensed under the Apache License 2.0 ([LICENSE](LICENSE)).

EKZ and its logo are trademarks of Elektrizitätswerke des Kantons Zürich (EKZ). This integration is unofficial and is not affiliated with, endorsed or sponsored by Elektrizitätswerke des Kantons Zürich (EKZ).
