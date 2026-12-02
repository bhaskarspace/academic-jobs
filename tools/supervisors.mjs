// Phase 15: the daily half of "Find a supervisor". tools/build.mjs calls it with the weekly data (the
// `supervisors-data` branch, checked out by crawl.yml) and the jobs index it has just built, and writes
// dist/supervisors/<concept>.json and dist/supervisors/index.json:
//   - the exclude list (config/supervisors.yaml) applied again, so a removal is live at the next daily build;
//   - OpenAlex rows (estimated faculty) only when config/supervisors.yaml `openalex.ship` is on (off until Phase 16)
//     and the concept's precision check passed (`openalexShipped`);
//   - region keys (config/regions.yaml) from the institution's country;
//   - the open positions at each person's institution, from the jobs index (up to 3, and how many in all).
import { readFile, readdir, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { makeInstitutionKey, GENERIC, words } from '../crawler/lib/dedupe.mjs';
import { isExpired } from '../search/query.js';
import { makeRegionMapper } from '../search/regions.js';
import { isPhysicsField } from '../search/concepts.js';

const MAX_JOBS = 3;

/**
 * Institution matcher for "open positions at this institution": the same alias table as dedupe (a canonical key
 * match), or most of the distinctive words in common (Jaccard >= 0.6 over words of 4+ letters that aren't generic).
 */
export function makeInstitutionMatch(aliases = {}) {
  const key = makeInstitutionKey(aliases);
  const sig = (s) => {
    const parts = String(s ?? '').split(';').map((x) => x.trim()).filter(Boolean);
    return parts.map((p) => ({ keys: key(p).keys, w: new Set(words(p).filter((x) => x.length >= 4 && !GENERIC.has(x))) }));
  };
  const close = (a, b) => {
    for (const k of a.keys) if (b.keys.has(k)) return true;
    if (!a.w.size || !b.w.size) return false;
    let n = 0;
    for (const x of a.w) if (b.w.has(x)) n++;
    return n / (a.w.size + b.w.size - n) >= 0.6;
  };
  return { sig, same: (sa, sb) => sa.some((a) => sb.some((b) => close(a, b))) };
}

/** The shipped list for one concept. Pure: tested with fixtures. */
export function shipConcept(raw, { docs, built, exclude = [], regions = {}, aliases = {}, openalex = true }) {
  const regionOf = makeRegionMapper(regions);
  const ex = new Set(exclude.map(String));
  const im = makeInstitutionMatch(aliases);
  const day = built.slice(0, 10);
  const open = docs.filter((d) => d.i && !isExpired(d, day)).map((d) => ({ d, s: im.sig(d.i) }));
  const people = [];
  for (const p of raw.people ?? []) {
    if (ex.has(p.key) || (p.inspire && ex.has(`inspire:${p.inspire}`)) || (p.openalex && ex.has(`openalex:${p.openalex}`))) continue;
    if (p.src === 'openalex' && !(openalex && raw.openalexShipped)) continue;
    const s = im.sig(p.inst);
    const jobs = p.inst ? open.filter((o) => im.same(s, o.s)).map((o) => o.d) : [];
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

/** Read every out/<concept>.json from the data directory and write the shipped files. Missing data: an empty index. */
export async function writeSupervisors({ dataDir, outDir, docs, built, config }) {
  await mkdir(outDir, { recursive: true });
  const files = (await readdir(path.join(dataDir, 'out')).catch(() => [])).filter((f) => f.endsWith('.json') && f !== 'report.json');
  const index = { built: null, concepts: [] };
  for (const f of files.sort()) {
    const raw = JSON.parse(await readFile(path.join(dataDir, 'out', f), 'utf8'));
    const shipped = shipConcept(raw, { docs, built, ...config });
    await writeFile(path.join(outDir, f), JSON.stringify(shipped));
    index.built = index.built && index.built > raw.built ? index.built : raw.built;
    index.concepts.push({ id: shipped.id, label: shipped.label, n: shipped.people.length });
  }
  await writeFile(path.join(outDir, 'index.json'), JSON.stringify(index));
  return index;
}
