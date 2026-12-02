// Phase 15: the daily half of "Find a supervisor". tools/build.mjs calls it with the weekly data (the
// `supervisors-data` branch, checked out by crawl.yml) and the jobs index it has just built, and writes
// dist/supervisors/<concept>.json and dist/supervisors/index.json:
//   - the exclude list (config/supervisors.yaml) applied again, so a removal is live at the next daily build;
//   - per-concept overrides (our corrections where INSPIRE's record is wrong), checked against the weekly data;
//   - OpenAlex rows (estimated faculty) only when config/supervisors.yaml `openalex.ship` is on (off until Phase 17)
//     and the concept's precision check passed (`openalexShipped`);
//   - region keys (config/regions.yaml) from the institution's country;
//   - the open positions at each person's own institute (not an umbrella body), PhD/postdoc/faculty/fellowship posts in
//     the topic's fields only, from the jobs index (up to 3, and how many in all).
import { readFile, readdir, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { GENERIC, words } from '../crawler/lib/dedupe.mjs';
import { isExpired } from '../search/query.js';
import { makeRegionMapper } from '../search/regions.js';
import { isPhysicsField } from '../search/concepts.js';
import { conceptCategories } from '../crawler/supervisors/aggregate.mjs';

const MAX_JOBS = 3;

// A comma part that names a unit inside an institute, not the institute: dropped before matching.
const UNIT = /\b(department|dept|school|faculty|division|group|section|chair|lehrstuhl|cluster|programme|program)\b|^\s*(center|centre) for\b/i;
const same = (a, b) => a.size === b.size && [...a].every((x) => b.has(x));
// Generic institution words (dedupe's list) less "state": Penn State is not the University of Pennsylvania.
const DULL = new Set([...GENERIC].filter((x) => x !== 'state'));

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
  const one = (name) => {
    const parts = name.split(',').map((x) => x.trim()).filter((x) => x && !UNIT.test(x));
    const whole = norm(parts.join(', '));
    const w = new Set(words(parts.join(' ')).filter((x) => x.length >= 4 && !DULL.has(x)));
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
  return { sig, same: (sa, sb) => sa.some((a) => sb.some((b) => close(a, b))) };
}

const KINDS = /^(phd|pd|fac|fel):/; // PhD, postdoc, faculty, fellowship (never "other": administrative, technical)
/**
 * Postings worth showing next to a supervisor (Phase 16): a PhD, postdoc, faculty or fellowship post in the topic's
 * fields. `gate` is the concept's arXiv fields (the same ones its papers are counted in); a posting with specific
 * fields must share one. A posting tagged only "physics" (its subfield not recorded: an institute's PhD admissions, a
 * physics department's faculty or postdoc advert) counts when the concept's own fields include physics (`general`).
 * No fields at all (a history chair, an administrative post): not shown.
 */
export function topicJob(d, { gate = [], general = false } = {}) {
  if (!(d.cat ?? []).some((c) => KINDS.test(c))) return false;
  const f = d.f ?? [];
  const specific = f.filter((x) => x !== 'physics');
  if (!specific.length) return general && f.includes('physics');
  return !gate.length || specific.some((x) => gate.some((p) => x === p || x.startsWith(`${p}.`) || p.startsWith(`${x}.`)));
}

/** The shipped list for one concept. Pure: tested with fixtures. */
export function shipConcept(raw, { docs, built, exclude = [], overrides = [], regions = {}, aliases = {}, umbrellas = [], openalex = true, topics = {} }) {
  const regionOf = makeRegionMapper(regions);
  const ex = new Set(exclude.map(String));
  const hidden = new Set(overrides.filter((o) => o.concept === raw.id).map((o) => String(o.inspire)));
  const im = makeInstitutionMatch(aliases, umbrellas);
  const day = built.slice(0, 10);
  const open = docs.filter((d) => d.i && !isExpired(d, day) && topicJob(d, topics[raw.id])).map((d) => ({ d, s: im.sig(d.i) }));
  const people = [];
  for (const p of raw.people ?? []) {
    if (ex.has(p.key) || (p.inspire && ex.has(`inspire:${p.inspire}`)) || (p.openalex && ex.has(`openalex:${p.openalex}`))) continue;
    if (p.src === 'openalex' && !(openalex && raw.openalexShipped)) continue;
    if (p.inspire && hidden.has(String(p.inspire))) continue;
    const s = im.sig(p.inst);
    // Same institute, and the same country when both are known (IHEP Protvino is not IHEP Beijing).
    const jobs = p.inst ? open.filter((o) => im.same(s, o.s) && (!p.country || !o.d.c || p.country === o.d.c)).map((o) => o.d) : [];
    // Physics and maths posts first (the people listed are physicists), then the soonest deadline.
    const field = (d) => ((d.f ?? []).some((f) => isPhysicsField(f) || f.startsWith('math')) ? 0 : 1);
    jobs.sort((a, b) => field(a) - field(b) || (a.d ?? '9999').localeCompare(b.d ?? '9999'));
    const rn = regionOf({ country: p.country });
    people.push({
      ...p,
      rn: rn.length ? rn : undefined,
      jobs: jobs.slice(0, MAX_JOBS).map((d) => ({ t: d.t, u: d.u, d: d.d ?? undefined, roll: d.roll ? 1 : undefined })),
      nJobs: jobs.length || undefined,
    });
  }
  return { id: raw.id, label: raw.label, built: raw.built, since: raw.since, openalexShipped: Boolean(openalex && raw.openalexShipped), people };
}

/**
 * Overrides whose INSPIRE record has changed since they were added: the person is no longer in the concept's weekly
 * data (fewer than 2 topic papers now, or no kept position: INSPIRE may have fixed the record), or their topic-paper
 * count differs from the one recorded. Also an override naming a concept with no data. Returns messages; pure.
 */
export function staleOverrides(overrides = [], raws = {}) {
  const out = [];
  for (const o of overrides) {
    const who = `inspire:${o.inspire} (${o.concept})`;
    const raw = raws[o.concept];
    if (!raw) { out.push(`override ${who}: no weekly data for concept "${o.concept}"`); continue; }
    const p = (raw.people ?? []).find((x) => String(x.inspire) === String(o.inspire));
    if (!p) out.push(`override ${who}: no longer in the weekly data (INSPIRE may have fixed the record): check it and remove the override`);
    else if (o.papers != null && p.n !== o.papers) out.push(`override ${who}: the record changed (${o.papers} topic papers when added, ${p.n} now): check whether it is still needed`);
  }
  return out;
}

/** Read every out/<concept>.json from the data directory and write the shipped files. Missing data: an empty index. */
export async function writeSupervisors({ dataDir, outDir, docs, built, config }) {
  await mkdir(outDir, { recursive: true });
  const files = (await readdir(path.join(dataDir, 'out')).catch(() => [])).filter((f) => f.endsWith('.json') && f !== 'report.json' && f !== 'review.json');
  const index = { built: null, concepts: [] };
  const raws = {};
  for (const f of files.sort()) {
    const raw = JSON.parse(await readFile(path.join(dataDir, 'out', f), 'utf8'));
    raws[raw.id] = raw;
    const shipped = shipConcept(raw, { docs, built, ...config });
    await writeFile(path.join(outDir, f), JSON.stringify(shipped));
    index.built = index.built && index.built > raw.built ? index.built : raw.built;
    index.concepts.push({ id: shipped.id, label: shipped.label, n: shipped.people.length });
  }
  await writeFile(path.join(outDir, 'index.json'), JSON.stringify(index));
  // Before the first weekly read there is nothing to compare with. A subset read (branch test) checks its concepts only;
  // after a full read, an override naming a concept with no data is a mistake and is reported.
  const report = JSON.parse(await readFile(path.join(dataDir, 'out', 'report.json'), 'utf8').catch(() => '{}'));
  const subset = /^subset/.test(report.mode ?? '');
  const overrides = (config.overrides ?? []).filter((o) => !subset || raws[o.concept]);
  const warnings = files.length ? staleOverrides(overrides, raws) : [];
  return { ...index, warnings };
}

/** Per concept, the fields "open positions here" are taken from: the papers' gate, and whether general physics counts. */
export function topicFields(concepts = {}, supConcepts = {}) {
  return Object.fromEntries(Object.entries(concepts).map(([id, c]) => [id, {
    gate: supConcepts[id]?.categories ?? conceptCategories(c),
    general: (c.fields ?? []).includes('physics'),
  }]));
}
