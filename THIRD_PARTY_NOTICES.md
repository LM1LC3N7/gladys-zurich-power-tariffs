# Third-party notices

This integration is licensed under the Apache License 2.0 (see `LICENSE`). It
contains no code taken from another project: the client is written for it from
the official OpenAPI description "EKZ Tariffs API" 1.0.0
(<https://api.tariffs.ekz.ch/openapi/swagger_future.yaml>) and the EKZ tariff
documents (dynamic tariff sheet and technical description 2027).

## EKZ tariff data

The tariffs are read from the public `/v1/tariffs` endpoint of the EKZ Tariffs
API (<https://api.tariffs.ekz.ch>), published by Elektrizitätswerke des Kantons
Zürich (EKZ). The API description sets no licence, logo or attribution rule; the
data stays EKZ's. Source: EKZ, <https://www.ekz.ch>. EKZ does not endorse,
support or recommend this integration, and the prices shown are not a bill.

Changes made to the data: only the price per kWh (`CHF_kWh`) of the tariff
chosen is kept; the day's lowest, highest and average are computed; when the
dynamic prices of a day are not published in time, the standard tariff of that
day is shown instead, as EKZ applies it.

## npm dependencies

- `@gladysassistant/integration-sdk` (Apache-2.0).

EKZ and its logo are trademarks of Elektrizitätswerke des Kantons Zürich (EKZ). This integration is unofficial and is not affiliated with, endorsed or sponsored by Elektrizitätswerke des Kantons Zürich (EKZ).
