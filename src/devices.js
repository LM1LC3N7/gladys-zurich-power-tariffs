// -----------------------------------------------------------------------------
// One Gladys device per tariff chosen: the price of a kWh now, the next
// quarter's, today's lowest, highest and average, tomorrow's average (CHF per
// kWh, without VAT). The external id is the API tariff name; keys are forever.
// Nothing is commanded: every feature is read-only. Pure.
// -----------------------------------------------------------------------------

import { DEVICE_FEATURE_CATEGORIES, DEVICE_FEATURE_TYPES } from '@gladysassistant/integration-sdk';
import { MAX_PRICE, MIN_PRICE, TARIFFS } from './tariffs.js';

export const DEVICE_TYPE = 'tariff';

// Feature key -> its name (English, Gladys shows it as given) and history.
export const FEATURES = {
  price: { name: 'Price now (CHF/kWh excl. VAT)', history: true },
  next_price: { name: 'Next quarter (CHF/kWh)', history: false },
  today_min: { name: 'Today lowest (CHF/kWh)', history: false },
  today_max: { name: 'Today highest (CHF/kWh)', history: false },
  today_average: { name: 'Today average (CHF/kWh)', history: true },
  tomorrow_average: { name: 'Tomorrow average (CHF/kWh)', history: false },
};

export const idsOf = (gladys, name) => gladys.externalIds(DEVICE_TYPE, name);

export function buildDevice(gladys, name) {
  const ids = idsOf(gladys, name);
  return {
    name: TARIFFS[name].short,
    external_id: ids.device,
    params: [{ name: 'TARIFF', value: name }],
    should_poll: false,
    features: Object.entries(FEATURES).map(([key, f]) => ({
      name: f.name,
      category: DEVICE_FEATURE_CATEGORIES.CURRENCY,
      type: DEVICE_FEATURE_TYPES.CURRENCY.DECIMAL,
      external_id: ids.feature(key),
      read_only: true,
      has_feedback: false,
      keep_history: f.history,
      min: MIN_PRICE,
      max: MAX_PRICE,
    })),
  };
}
