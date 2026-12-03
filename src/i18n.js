// -----------------------------------------------------------------------------
// Runtime texts, English and French: the status of the configuration screen
// and the answer of the Test button.
// -----------------------------------------------------------------------------

export const TEXTS = {
  configUnread: {
    en: 'The configuration could not be read from Gladys: trying again.',
    fr: 'La configuration n’a pas pu être lue depuis Gladys : nouvel essai.',
  },
  noTariff: {
    en: 'Choose your EKZ tariff in the configuration (it is on your bill or in myEKZ).',
    fr: 'Choisissez votre tarif EKZ dans la configuration (il figure sur votre facture ou dans myEKZ).',
  },
  ready: {
    en: '{count} tariff(s) followed. Prices of today known for {known} of them.',
    fr: '{count} tarif(s) suivi(s). Prix du jour connus pour {known} d’entre eux.',
  },
  fallback: {
    en: ' {tariff}: the dynamic prices of {date} were not published in time, the standard tariff applies (EKZ rule).',
    fr: ' {tariff} : les prix dynamiques du {date} n’ont pas été publiés à temps, le tarif standard s’applique (règle EKZ).',
  },
  missing: {
    en: ' {tariff}: no price for {date} yet.',
    fr: ' {tariff} : pas encore de prix pour le {date}.',
  },
  problem: {
    en: ' Last request failed: {problem}.',
    fr: ' Dernière requête en échec : {problem}.',
  },
  paused: {
    en: ' EKZ asks to wait (HTTP {status}): paused until {time}.',
    fr: ' EKZ demande d’attendre (HTTP {status}) : pause jusqu’à {time}.',
  },
  storage: {
    en: ' /data unreadable: the prices read are not kept across a restart.',
    fr: ' /data illisible : les prix lus ne sont pas gardés après un redémarrage.',
  },
  ignored: {
    en: ' {count} chosen value(s) ignored (unknown tariff, or more than 6 tariffs).',
    fr: ' {count} valeur(s) choisie(s) ignorée(s) (tarif inconnu, ou plus de 6 tarifs).',
  },

  testNone: {
    en: 'No tariff chosen yet: choose yours in the configuration.',
    fr: 'Aucun tarif choisi : choisissez le vôtre dans la configuration.',
  },
  testTariff: {
    en: '{tariff}: now {price} CHF/kWh ({source}), next quarter {next}; today {min} to {max}, average {average}; tomorrow average {tomorrow}. Without VAT.',
    fr: '{tariff} : maintenant {price} CHF/kWh ({source}), quart d’heure suivant {next} ; aujourd’hui de {min} à {max}, moyenne {average} ; moyenne de demain {tomorrow}. Hors TVA.',
  },
  testFoot: {
    en: 'Makes no request: shows what was read from EKZ (one read a day, after 18:00).',
    fr: 'Ne fait aucune requête : montre ce qui a été lu chez EKZ (une lecture par jour, après 18 h).',
  },
  unknownValue: { en: 'unknown', fr: 'inconnu' },
  sourceDynamic: { en: 'dynamic', fr: 'dynamique' },
  sourceStandard: { en: 'standard tariff, fallback', fr: 'tarif standard, repli' },
  sourceFixed: { en: 'published tariff', fr: 'tarif publié' },
};

/** `{ en, fr }` with `{name}` placeholders filled (a value may itself be `{ en, fr }`). */
export function text(key, values = {}) {
  const fill = (s, lang) =>
    s.replace(/\{(\w+)\}/g, (m, k) => {
      if (!(k in values)) return m;
      const v = values[k];
      return v && typeof v === 'object' ? String(v[lang]) : String(v);
    });
  return { en: fill(TEXTS[key].en, 'en'), fr: fill(TEXTS[key].fr, 'fr') };
}

/** Joins `{ en, fr }` parts. */
export function join(...parts) {
  return {
    en: parts.map((p) => p.en).join(''),
    fr: parts.map((p) => p.fr).join(''),
  };
}
