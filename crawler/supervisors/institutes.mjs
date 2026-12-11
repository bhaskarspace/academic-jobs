// "Is this the same institute?" for Find a supervisor (Phase 16): the open positions joined at a person's institute
// (tools/supervisors.mjs) and the stale-profile check (crawler/supervisors/run.mjs: does a person's recent papers'
// affiliation differ from their profile's current position?).
import { GENERIC, words } from '../lib/dedupe.mjs';

// A comma part that names a unit inside an institute, not the institute: dropped before matching.
const UNIT = /\b(department|dept|school|faculty|division|group|section|chair|lehrstuhl|cluster|programme|program|fachbereich|fakultat|abteilung|faculte|departement|dipartimento|departamento|facultad|facolta)\b|^\s*(center|centre) for\b/i;
// Accents folded before the test ("Département", "Fakultät").
const isUnit = (part) => UNIT.test(part.normalize('NFD').replace(/[\u0300-\u036f]/g, ''));
const same = (a, b) => a.size === b.size && [...a].every((x) => b.has(x));
// Generic institution words (dedupe's list) less "state": Penn State is not the University of Pennsylvania. Plus the
// filler of "Università degli Studi di …": Milano is not Milano Bicocca, La Sapienza is not Tor Vergata (2026-12-07).
const DULL = new Set([...[...GENERIC].filter((x) => x !== 'state'), 'degli', 'studi', 'della', 'dell']);

/**
 * Institute matcher for "open positions here" (Phase 16): a posting matches at the person's own institute, never only
 * at an umbrella body or a university system. Both names lose their unit parts ("…, Department of Physics"); then they
 * match when the alias table (config/institutions.yaml) gives both the same canonical name, when the remaining parts
 * are the same set ("Institute of Physics, Chinese Academy of Sciences" = "Chinese Academy of Sciences, Institute of
 * Physics"), or when most distinctive words agree (Jaccard >= 0.6 over words of 4+ letters that aren't generic).
 * "Chinese Academy of Sciences, Institute of High Energy Physics" therefore no longer matches the Institute of
 * Theoretical Physics, and "University of California" (campus not recorded) matches no campus.
 */
export function makeInstitutionMatch(aliases = {}, umbrellas = []) {
  const norm = (x) => words(x).join(' ');
  const umbrella = new Set(umbrellas.map(norm));
  const alias = new Map();
  for (const [canon, vs] of Object.entries(aliases)) for (const v of [canon, ...vs]) alias.set(norm(v), norm(canon));
  const isUmbrella = (part) => umbrella.has(alias.get(norm(part)) ?? norm(part));
  // The comma parts that name the institute: unit parts dropped, except a "Center for …" directly under a body that is
  // not a university ("RIKEN, Center for Emergent Matter Science"): there the centre is the institute (2026-12-07).
  const partsOf = (name) => {
    const raw = name.split(',').map((x) => x.trim()).filter(Boolean);
    const parts = raw.filter((x) => !isUnit(x));
    if (!parts.length || !parts.every((x) => isUmbrella(x) && !/universi/i.test(x))) return parts;
    return raw.filter((x) => !isUnit(x) || /^cent(er|re) for\b/i.test(x));
  };
  const one = (name) => {
    const parts = partsOf(name);
    const whole = norm(parts.join(', '));
    // The words of an umbrella part ("Istituto Nazionale di Fisica Nucleare, Sezione di Trieste") say nothing about
    // which institute: two INFN sections share them all (2026-12-06). Left out when anything else is named.
    const own = parts.filter((x) => !isUmbrella(x));
    const w = new Set(words((own.length ? own : parts).join(' ')).filter((x) => x.length >= 4 && !DULL.has(x)));
    return { key: alias.get(whole) ?? alias.get(norm(name)) ?? whole, parts: new Set(parts.map((x) => alias.get(norm(x)) ?? norm(x))), w };
  };
  // A name that is only an umbrella body ("University of California", campus not recorded) is no institute.
  const sig = (s) => String(s ?? '').split(';').map((x) => x.trim()).filter(Boolean).map(one).filter((x) => x.key && !umbrella.has(x.key));
  const close = (a, b) => {
    if (a.key === b.key || same(a.parts, b.parts)) return true;
    if (!a.w.size || !b.w.size) return false;
    let n = 0;
    for (const x of a.w) if (b.w.has(x)) n++;
    return n / (a.w.size + b.w.size - n) >= 0.6;
  };
  // Shown at an umbrella body alone: some part names an umbrella and nothing more specific is left. A name made only
  // of unit words ("Colorado School of Mines", "Center for Free-Electron Laser Science") is not an umbrella.
  // umbrellaOf: which umbrella (its normalized name), or null.
  const umbrellaOf = (s) => {
    const all = String(s ?? '').split(';').map((x) => x.trim()).filter(Boolean).map(one).filter((x) => x.key);
    return all.length && all.every((x) => umbrella.has(x.key)) ? all[0].key : null;
  };
  const umbrellaOnly = (s) => umbrellaOf(s) !== null;
  // A part of an umbrella: some comma part names an umbrella beside other parts ("Istituto SPIN, Consiglio Nazionale
  // delle Ricerche", "Istituto Nazionale di Fisica Nucleare, Sezione di Trieste").
  const underUmbrella = (s) => {
    const parts = partsOf(String(s ?? ''));
    return parts.length > 1 && parts.some(isUmbrella);
  };
  // For postings by a body as a whole (config/supervisors.yaml bodyPostings: RIKEN's SPDR): `bareBody` is the umbrella a
  // posting's institution names with nothing beside it, `bodies` the umbrellas named in a person's institution.
  const key = (x) => alias.get(norm(x)) ?? norm(x);
  const bareBody = (s) => (s && isUmbrella(s) ? key(s) : null);
  const bodies = (s) => new Set(String(s ?? '').split(/[,;]/).filter((x) => x.trim() && isUmbrella(x)).map(key));
  return { sig, key, umbrellaOnly, umbrellaOf, underUmbrella, bareBody, bodies, same: (sa, sb) => sa.some((a) => sb.some((b) => close(a, b))) };
}

/**
 * Same institute, by INSPIRE institution record id (the stale-profile check). `insts`: id -> {name, country, parent}.
 * Each record is followed up its curated parent links to the top ("Cornell U., Phys. Dept." -> "Cornell U."); two
 * records with the same top are one institute. When the top is an umbrella body (config/supervisors.yaml umbrellas:
 * the Chinese Academy of Sciences), the level below it is compared instead, so two CAS institutes stay apart; the same
 * again when that level is itself an umbrella (IN2P3 under CNRS), unless it is a university campus. Records
 * without a link fall back to the name matcher (unit parts dropped) in the same country.
 * `hosts` (config/supervisors.yaml hostUniversities): an INFN section is one institute with its host university.
 * Returns true, false, or null when a record's name is unknown (no judgement).
 */
export function makeSameInstitute(insts, im, hosts = {}) {
  const sigs = new Map();
  const sig = (id) => sigs.get(id) ?? sigs.set(id, im.sig(insts.get(id)?.name ?? '')).get(id);
  const umbrella = (id) => Boolean(insts.get(id)?.name) && sig(id).length === 0;
  const top = (id) => {
    const chain = [id];
    for (let x = insts.get(id)?.parent; x && insts.has(x) && !chain.includes(x) && chain.length < 6; x = insts.get(x).parent) chain.push(x);
    let i = chain.length - 1;
    if (i > 0 && umbrella(chain[i])) i--;
    while (i > 0 && umbrella(chain[i]) && insts.get(chain[i])?.type !== 'University') i--;
    return chain[i];
  };
  return (a, b) => {
    const [x, y] = [hosts[a] ?? a, hosts[b] ?? b];
    if (x === y) return true;
    if (!insts.get(x)?.name || !insts.get(y)?.name) return null;
    const [tx, ty] = [top(x), top(y)];
    if (tx === ty) return true;
    if (insts.get(tx)?.country !== insts.get(ty)?.country) return false;
    return im.same(sig(tx), sig(ty));
  };
}

/**
 * How much a paper affiliation says where a person is (decided 2026-12-06): 0 for an umbrella body itself (INFN, HBNI
 * beside IMSc, AcSIR beside a CSIR lab: a top record named only as an umbrella), for a part of one that is not a
 * university (an INFN section, a CNRS lab, CNR-SPIN: its parent chain reaches an umbrella, or its name has an umbrella
 * part), and for a company; else 1. A campus under a university system ("University of California, Department of
 * Physics", city Berkeley: type University) is an institute: 1 (Zaletel showed LBNL when it ranked 0).
 * The institutes of the bodies in `peers` (config/supervisors.yaml peerBodies: Max Planck, the Chinese Academy of
 * Sciences) are institutes in their own right: 1 (decided 2026-12-07).
 * The body itself, and its degree-granting university (UCAS beside a CAS institute, as HBNI beside IMSc), stay 0.
 * `insts`: id -> {name, type, parent}; im: makeInstitutionMatch(aliases, umbrellas).
 */
export function makeAffiliationRank(insts, im, peers = []) {
  const peerKeys = new Set(peers.map(im.key));
  const memo = new Map();
  return (id) => {
    if (memo.has(id)) return memo.get(id);
    const rec = insts.get(id);
    const chain = [];
    for (let x = rec?.parent; x && insts.has(x) && !chain.includes(x) && chain.length < 6; x = insts.get(x).parent) chain.push(x);
    // The body itself: named as an umbrella, and not a campus or unit record of that same umbrella.
    const self = im.umbrellaOf(rec?.name);
    const top = self !== null && !chain.some((x) => im.umbrellaOf(insts.get(x)?.name) === self);
    const peer = !top && rec?.type !== 'Company' && (chain.some((x) => peerKeys.has(im.umbrellaOf(insts.get(x)?.name))) || (im.underUmbrella(rec?.name) && [...im.bodies(rec.name)].some((b) => peerKeys.has(b))));
    const part = (chain.some((x) => im.umbrellaOnly(insts.get(x)?.name)) || im.underUmbrella(rec?.name) || im.umbrellaOnly(rec?.name)) && rec?.type !== 'University';
    const r = rec?.type === 'Company' || top || (part && !peer) ? 0 : 1;
    memo.set(id, r);
    return r;
  };
}

/** Campus records INSPIRE names by their system and a city that is not the campus's name. */
const CAMPUS_OF_CITY = { 'La Jolla': 'San Diego' };

/**
 * The name shown for a person's institution (decided 2026-12-05: never an umbrella body). INSPIRE names some campus
 * records by the system only: "UC, Santa Barbara" has the hierarchy "University of California, Department of Physics".
 * Following parent links is right for "same institute" checks, but the page must show the most specific institution:
 * when the record's name is only an umbrella body (or its unit parts), the umbrella's name and the record's city
 * ("University of California, Santa Barbara"); with no city, the position's own text (INSPIRE's ICN, "UC, Santa
 * Barbara"). Returns null when nothing specific is known.
 * @param rec  {name, city, icn} institution record; icn: the position's typed name; im: makeInstitutionMatch(...)
 */
export function displayInstitution(rec, icn, im) {
  const name = rec?.name ?? null;
  if (name && im.sig(name).length) return name;
  const base = name ? name.split(',').map((x) => x.trim()).filter((x) => x && !isUnit(x)).join(', ') : '';
  if (base && rec.city && !base.toLowerCase().includes(rec.city.toLowerCase())) return `${base}, ${CAMPUS_OF_CITY[rec.city] ?? rec.city}`;
  if (icn && im.sig(icn).length) return icn;
  // A name that is all unit ("Graduate School of China Academy of Engineering Physics") names a specific place,
  // never an umbrella alone: shown as it is (Chang-Pu Sun was shown with no institution, 2026-12-06).
  if (name && !base) return name;
  // No full name, and no position to name it (shown from their papers): INSPIRE's short name for the record (40 people
  // were shown with no institution on the first full read of #49, 2026-12-07).
  if (!name && rec?.icn && !im.umbrellaOnly(rec.icn)) return rec.icn;
  return null;
}
