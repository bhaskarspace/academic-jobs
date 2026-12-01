// Region filter (Phase 14). Labels and order are shared by the build and the browser; the country lists live in
// config/regions.yaml and are applied at build time (build-index.mjs), so each card ships its region keys (`rn`).
export const REGIONS = [
  ['africa', 'Africa'], ['asia', 'Asia'], ['australasia', 'Australasia'], ['europe', 'Europe'],
  ['middle-east', 'Middle East'], ['north-america', 'North America'], ['south-america', 'South America'], ['india', 'India'],
];
export const REGION_KEYS = REGIONS.map(([k]) => k);
const BY_LABEL = new Map(REGIONS.map(([k, l]) => [l.toLowerCase(), k]));

/**
 * Region keys of a posting: from its country when the country is known (India also gets 'india'), else from
 * INSPIRE's region string ("Europe, Asia"), else none.
 * @param {Record<string, string[]>} table  region key -> ISO country codes (config/regions.yaml `regions`)
 */
export function makeRegionMapper(table = {}) {
  const byCountry = new Map();
  for (const [key, codes] of Object.entries(table)) for (const c of codes ?? []) byCountry.set(String(c).toUpperCase(), [...(byCountry.get(String(c).toUpperCase()) ?? []), key]);
  return ({ country, region } = {}) => {
    const fromCountry = country ? byCountry.get(String(country).toUpperCase()) : null;
    if (fromCountry) return REGION_KEYS.filter((k) => fromCountry.includes(k));
    const fromInspire = String(region ?? '').split(',').map((s) => BY_LABEL.get(s.trim().toLowerCase())).filter(Boolean);
    return REGION_KEYS.filter((k) => fromInspire.includes(k));
  };
}

/** Does a document pass the region filter? Several chosen regions mean any of them. */
export const regionFacet = (d, keys) => !keys?.length || (d.rn ?? []).some((k) => keys.includes(k));
