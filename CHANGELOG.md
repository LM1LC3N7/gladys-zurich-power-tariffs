# Changelog

All notable changes to this integration are documented in this file. The format
follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project
uses [semantic versioning](https://semver.org/).

Describe each change under `## [Unreleased]` as you make it. The Release
workflow moves that section under the version it ships, and the section becomes
the notes of the version's GitHub Release.

## [Unreleased]

## [0.1.2] - 2026-12-09

### Changed

- Cover: the official logo of EKZ (with its trademark notice)

## [0.1.1] - 2026-12-03

### Added

- EKZ (Zurich) electricity tariffs from the public EKZ Tariffs API, without an
  account or a key: one device per tariff chosen (dynamic 400D, Energie
  Dynamisch, Netz 400D, or the fixed 400ST, 400F, 400WP, EKZ and EKZ
  Einsiedeln) with the price now, the next quarter's, today's lowest, highest
  and average and tomorrow's average, in CHF per kWh without VAT.
- Read once a day: tomorrow's prices after 18:05, asked again every 30 minutes
  until EKZ has published them; 429 and 5xx answers pause the reads.
- Fallback documented by EKZ: when the dynamic prices of a day are not
  published in time, the standard tariff of that day is shown, and said so.
- Scene triggers "EKZ low price started/ended" and "EKZ high price
  started/ended", from the cheapest and dearest quarters of each day.
- Test button: the prices held for each tariff, without a request.

[Unreleased]: https://github.com/LM1LC3N7/gladys-zurich-power-tariffs/compare/v0.1.2...HEAD
[0.1.2]: https://github.com/LM1LC3N7/gladys-zurich-power-tariffs/compare/v0.1.1...v0.1.2
[0.1.1]: https://github.com/LM1LC3N7/gladys-zurich-power-tariffs/releases/tag/v0.1.1
