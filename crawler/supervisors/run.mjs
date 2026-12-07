#!/usr/bin/env node
// Phase 15, "Find a supervisor": the weekly read. INSPIRE for everyone, OpenAlex for condensed matter and
// mathematical physics (estimated faculty only). Writes the data directory (the `supervisors-data` branch):
//   inspire/papers/YYYY-MM.json   one month of recent papers (id, date, author ids, matched concepts; no text)
//   openalex/papers/YYYY-MM.json  the same for OpenAlex
//   inspire/authors.json          reduced author records (name, current positions, homepage, ORCID; never email)
//   openalex/authors.json         reduced OpenAlex author records
//   institutions.json             INSPIRE institution names and countries
//   out/<concept>.json            the people per concept (read by tools/build.mjs at every daily build)
//   out/report.json               counts, OpenAlex cost, INSPIRE requests
// Usage:
//   node crawler/supervisors/run.mjs [--data .supervisors] [--full] [--concepts chaos,localization] [--no-openalex]
//     default (scheduled): re-read the last 3 months, and any month read with another concept file; reuse the rest
//     --full               re-read every month (the first run, by manual dispatch)
//     --concepts a,b       subset read for branch tests: each concept's own query, nothing stored but out/
//     --since YYYY-MM-DD   a shorter window, for trying the code locally (the lists then cover less than 5 years)
//     --sample DIR         Phase 17: write openalex-sample.json (30 people per OpenAlex concept, drawn at random from
//                          those the strict signals keep) to DIR, never to the data directory; --seed N fixes the draw
import { readFile, writeFile, mkdir, readdir, rm } from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { Http } from '../lib/http.mjs';
import { loadYaml } from '../lib/config.mjs';
import { buildVariants } from '../../search/tokenize.js';
import * as A from './aggregate.mjs';
import * as I from './inspire.mjs';
import { makeInstitutionMatch, makeSameInstitute, makeAffiliationRank, displayInstitution } from './institutes.mjs';
import { OpenAlex, paperOf as oaPaper, worksFilters, shortId, redact, SUBFIELDS, TOPICS } from './openalex.mjs';
import { makeApproachTagger } from '../../search/approach.mjs';

const argv = process.argv.slice(2);
const opt = (n, d) => { const i = argv.indexOf(`--${n}`); return i >= 0 ? argv[i + 1] : d; };
const DATA = opt('data', '.supervisors');
const FULL = argv.includes('--full');
const ONLY = opt('concepts', '')?.split(',').map((s) => s.trim()).filter(Boolean);
const SUBSET = ONLY.length > 0;
const OPENALEX = !argv.includes('--no-openalex');
const RECENT_MONTHS = 3;
const AUTHOR_TTL_DAYS = 28;
const now = new Date();
const today = now.toISOString().slice(0, 10);
const since = opt('since', null) ?? A.windowStart(now);
const log = (m) => console.error(`${new Date().toISOString().slice(11, 19)} ${redact(m)}`);

const readJson = async (f, d) => { try { return JSON.parse(await readFile(path.join(DATA, f), 'utf8')); } catch { return d; } };
// Nothing with an "@" is ever written (the data branch is public): see A.scrubAt.
const writeJson = async (f, v) => {
  const { value, dropped } = A.scrubAt(v);
  if (dropped) log(`${f}: ${dropped} value(s) with "@" dropped`);
  await mkdir(path.dirname(path.join(DATA, f)), { recursive: true });
  await writeFile(path.join(DATA, f), `${JSON.stringify(value)}\n`);
};

const cfg = (await loadYaml('config/supervisors.yaml')) ?? {};
const conceptsYaml = (await loadYaml('concepts/physics.yaml')) ?? {};
const variants = buildVariants(conceptsYaml.variants ?? []);
const matcher = A.makeConceptMatcher(conceptsYaml.concepts, variants, SUBSET ? ONLY : null, cfg.concepts ?? {});
for (const id of ONLY) if (!matcher.compiled[id]) throw new Error(`unknown concept ${id}`);
// A month read with another concept file is matched differently: it is read again.
// MATCH_VERSION: bump when the matching rule changes, so the cached monthly windows are matched again.
const MATCH_VERSION = 5; // 2: primary arXiv category only; 3: one-word query entries by form, not Porter stem;
// 4: papers keep their authors' affiliations (Phase 16: stale profiles), so every month is read again once;
// 5: matched papers keep their approach cues (Phase 17, config/approach.yaml)
const approachCfg = (await loadYaml('config/approach.yaml')) ?? {};
const tagger = makeApproachTagger(approachCfg);
const tag = (p) => A.paperApproach(tagger, p);
const conceptsHash = createHash('sha1').update(MATCH_VERSION + JSON.stringify(conceptsYaml.concepts) + JSON.stringify(conceptsYaml.variants ?? []) + JSON.stringify(cfg.concepts ?? {}) + JSON.stringify(approachCfg)).digest('hex').slice(0, 12);
// OpenAlex months: also the subfields and topics read, and the concepts it is read for.
// OA_VERSION 2 (Phase 17): 3109 and the cold-atom topics read; papers keep their last or corresponding authors.
const OA_VERSION = 2;
const SAMPLE_DIR = opt('sample', null);
const SEED = Number(opt('seed', '20261206'));
const excluded = new Set((cfg.exclude ?? []).map(String));

const http = new Http({ log });
const report = { built: now.toISOString(), mode: SUBSET ? `subset: ${ONLY.join(', ')}` : FULL ? 'full' : 'incremental', since, concepts: {} };

const RESUME_DAYS = 7;

// ---- OpenAlex works: started now, read alongside INSPIRE (a different host, its own 2 s gap) ----
// Phase 17: only the concepts INSPIRE covers poorly (config/supervisors.yaml openalex.concepts).
const oaConcepts = (cfg.openalex?.concepts ?? []).filter((id) => matcher.compiled[id]);
const oaHash = createHash('sha1').update(OA_VERSION + conceptsHash + JSON.stringify(oaConcepts) + JSON.stringify(SUBFIELDS) + JSON.stringify(TOPICS)).digest('hex').slice(0, 12);
const oaOn = OPENALEX && oaConcepts.length > 0 && Boolean(process.env.OPENALEX_API_KEY);
if (OPENALEX && oaConcepts.length && !process.env.OPENALEX_API_KEY) log('OPENALEX_API_KEY not set: OpenAlex skipped');
const oa = oaOn ? new OpenAlex({ http, log }) : null;
let oaPapersPromise = null;
if (oaOn) {
  // Both filters (the subfields; the topics read on their own), one work once.
  const read = async (filters) => {
    const out = new Map();
    for (const f of filters) for await (const w of oa.works(f)) { const p = oaPaper(w); if (!out.has(p.id)) out.set(p.id, p); }
    return [...out.values()];
  };
  const match = (p) => {
    const concepts = matcher.match(p).filter((c) => oaConcepts.includes(c));
    const ap = concepts.length ? tag(p) : '';
    return { id: p.id, date: p.date.slice(0, 10), authors: p.authors, concepts, ...(concepts.length && p.lead.length ? { lead: p.lead } : {}), ...(ap ? { ap } : {}) };
  };
  // Settled into {ok, value | error} so a failure surfaces where it is awaited, not as an unhandled rejection.
  oaPapersPromise = (SUBSET
    ? read(worksFilters({ since, words: oaConcepts.flatMap((c) => matcher.compiled[c].query.map((q) => q.surface)) })).then((ps) => ps.map(match))
    : monthly('openalex/papers', async ([from, to]) => (await read(worksFilters({ since: from, until: new Date(Date.parse(to) - 864e5).toISOString().slice(0, 10) }))).map(match), oaHash)
  ).then((value) => ({ ok: true, value }), (error) => ({ ok: false, error }));
}

// ---- INSPIRE papers ----
async function monthly(dir, read, hash = conceptsHash) {
  const papers = [];
  const recentFrom = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - RECENT_MONTHS + 1, 1)).toISOString().slice(0, 10);
  const windows = I.months(since, new Date(now.getTime() + 864e5).toISOString().slice(0, 10));
  const keep = new Set(windows.map(([f]) => `${f.slice(0, 7)}.json`));
  let reread = 0;
  for (const w of windows) {
    const f = `${dir}/${w[0].slice(0, 7)}.json`;
    const have = await readJson(f, null);
    // Weekly: every month but the last few comes from the cache. Full: a month read in the last week is kept, so a
    // full read cut short (the step's timeout) resumes where it stopped when dispatched again.
    const fresh = have && have.conceptsHash === hash && (FULL ? (Date.parse(today) - Date.parse(have.read)) / 864e5 <= RESUME_DAYS : w[0] < recentFrom);
    if (fresh) { papers.push(...have.papers); continue; }
    const got = await read(w);
    reread++;
    await writeJson(f, { conceptsHash: hash, read: today, window: w, papers: got });
    papers.push(...got);
  }
  // Months that fell out of the 5-year window go.
  for (const f of await readdir(path.join(DATA, dir)).catch(() => [])) if (!keep.has(f)) await rm(path.join(DATA, dir, f));
  log(`${dir}: ${reread} of ${windows.length} months read, ${papers.length} papers`);
  return papers.filter((p) => p.date >= since);
}

const inspirePapers = SUBSET
  ? await I.readConcepts(http, ONLY, { since, matcher, log, tag })
  : await monthly('inspire/papers', (w) => I.sweepWindow(http, w, matcher.match, { log, tag }));
const inspireTotals = SUBSET ? null : A.countAll(inspirePapers);

// ---- INSPIRE authors and institutions ----
const authors = await readJson('inspire/authors.json', {});
const topicBy = Object.fromEntries(matcher.ids.map((id) => [id, A.countTopic(inspirePapers, id)]));
const candidates = new Set();
for (const m of Object.values(topicBy)) for (const [a, e] of m) if (e.n >= A.MIN_TOPIC) candidates.add(a);
const stale = [...candidates].filter((a) => !authors[a] || authors[a].v !== I.AUTHOR_VERSION || (Date.parse(today) - Date.parse(authors[a].at)) / 864e5 > AUTHOR_TTL_DAYS);
for (const [id, rec] of await I.authorRecords(http, stale, { now, log })) authors[id] = rec;
for (const a of stale) if (!authors[a] || authors[a].v !== I.AUTHOR_VERSION) authors[a] = { name: null, positions: [], urls: [], orcid: null, at: today, missing: true, v: I.AUTHOR_VERSION };
if (!SUBSET) await writeJson('inspire/authors.json', authors);

// Subset read: the share's denominator from one query per listable person.
const positionsOf = (a) => A.listedPositions(authors[a]).map((x) => x.pos);
const posOf = (a) => positionsOf(a)[0] ?? null;
const listable = [...candidates].filter((a) => posOf(a) && !excluded.has(`inspire:${a}`));
const subsetTotals = new Map();
if (SUBSET) {
  for (const a of listable) subsetTotals.set(a, (await I.recentOf(http, a, since)).total);
  log(`inspire: ${subsetTotals.size} recent-paper counts`);
}
// The affiliations on each listable person's topic papers, per concept (2026-12-05: the institution shown is the most
// frequent one there, not the one on their latest papers overall).
const listableSet = new Set(listable);
const topicAff = A.topicAffiliations(inspirePapers, listableSet);
const totalsMap = new Map([...candidates].map((a) => [a, (SUBSET ? subsetTotals.get(a) : inspireTotals.get(a)) ?? 0]));

// Institutions: the profiles' current and past ones and those on the topic papers (name, country, type, city).
const instCache = Object.fromEntries(Object.entries(await readJson('institutions.json', {})).filter(([k]) => /^inspire-inst:v5:|^inspire-inst-name:v3:/.test(k)));
const cache = { get: async (k) => instCache[k] ?? null, set: async (k, v) => { instCache[k] = v; } };
// INFN sections: one institute with their host university, which is always the one shown.
const hosts = cfg.hostUniversities ?? {};
const instIds = [...new Set([
  ...listable.flatMap((a) => [...(authors[a].positions ?? []).map((p) => p.inst), ...(authors[a].pastInst ?? [])]),
  ...[...topicAff.values()].flatMap((by) => Object.values(by).flat().flatMap((x) => x.ids)),
  ...Object.values(hosts),
].filter(Boolean))];
const insts = await I.institutions(http, instIds, cache, log);
// Their parents, up the curated links (a few levels at most), for "same institute".
for (let level = 0; level < 4; level++) {
  const up = [...new Set([...insts.values()].map((x) => x.parent).filter((x) => x && !insts.has(x)))];
  if (!up.length) break;
  for (const [k, v] of await I.institutions(http, up, cache, log)) insts.set(k, v);
}
// Umbrella records INSPIRE gives no full name (IBS, UNESP, Academia Sinica): named from config, so their parts are recognised.
for (const [k, name] of Object.entries(cfg.umbrellaRecords ?? {})) if (insts.has(k) && !insts.get(k).name) insts.set(k, { ...insts.get(k), name });
// Positions typed in without a record link, or whose record has no country: by name.
const unlinked = [...new Set(listable.flatMap(positionsOf).filter((p) => !p.inst || !insts.get(p.inst)?.country).map((p) => p.institution).filter(Boolean))];
const byName = await I.institutionsByName(http, unlinked, cache, log);
await writeJson('institutions.json', instCache);
const typedName = (pos) => (hosts[pos?.inst] ? null : pos?.institution);
const instOf = (at) => instAt(hosts[at.inst] ? { inst: hosts[at.inst] } : at);
const instAt = (pos) => (pos.inst && insts.get(pos.inst)?.country ? insts.get(pos.inst) : null) ?? byName.get(pos.institution) ?? insts.get(pos.inst) ?? null;
const instKeys = await loadYaml('config/institutions.yaml');
const im = makeInstitutionMatch(instKeys?.aliases ?? {}, cfg.umbrellas ?? []);
// One institute: the same record, or the matcher on names (unit parts dropped) in the same country.
const sameInst = makeSameInstitute(insts, im, hosts);
const affRank = makeAffiliationRank(insts, im, cfg.peerBodies ?? []);
const instFrom = A.recentFrom(now);

const people = Object.fromEntries(matcher.ids.map((id) => [id, []]));
const orcidToInspire = new Map();
for (const [a, rec] of Object.entries(authors)) if (rec.orcid) orcidToInspire.set(rec.orcid, a);
// Phase 16 counts, per concept: dropped by the profile subject check; kept by its "mainly on the topic" exception;
// dropped as a current student (a kept rank beside it); listed as "rank not recorded"; "rank not recorded" not listed
// (not a university or research center, or under 5 recent papers); moved to their topic papers' institution; only a
// company position (2026-12-05); topic papers at an institute the profile never names (kept, for review).
const accuracy = Object.fromEntries(matcher.ids.map((id) => [id, { profile: 0, profileKept: 0, student: 0, norank: 0, norankType: 0, norankPapers: 0, moved: 0, company: 0, mixed: 0 }]));
const place = (a, id, ownProfile) => A.placePerson(authors[a], { topic: A.personInstitute(topicAff.get(a) ?? {}, id, sameInst, affRank, instFrom, A.profileInstitutes(authors[a], { instOf, rank: affRank, umbrellaOnly: im.umbrellaOnly })), total: totalsMap.get(a) ?? 0, instOf, same: sameInst, ownProfile });
const mixed = [];
for (const id of matcher.ids) {
  for (const [a, e] of topicBy[id]) {
    if (e.n < A.MIN_TOPIC || excluded.has(`inspire:${a}`)) continue;
    const rec = authors[a];
    if (!rec?.name) continue;
    if (A.currentStudent(rec) && (rec.positions ?? []).some((p) => p.current && A.KEEP_RANKS.has(p.rank))) accuracy[id].student++;
    if (!listableSet.has(a)) continue;
    const total = Math.max(e.n, totalsMap.get(a) ?? 0);
    const pl = place(a, id, A.profileOwnPass(rec, matcher.fields[id], total));
    if (pl.skip === 'position') continue;
    if (!A.profileOk(rec, matcher.fields[id], e.n, total)) { accuracy[id].profile++; continue; }
    if (!A.profilePass(rec.cats, matcher.fields[id])) accuracy[id].profileKept++;
    if (pl.skip === 'company') { accuracy[id].company++; continue; }
    // Topic papers at an institute the profile never names, and a profile that passes only as "mainly" on the topic:
    // probably someone else's papers. Not listed; for review.
    if (pl.skip === 'mixed') {
      accuracy[id].mixed++;
      mixed.push({ inspire: a, name: rec.name, concept: id, papersAt: instOf({ inst: pl.mixed })?.name ?? pl.mixed, profile: displayInstitution(instOf(posOf(a)), typedName(posOf(a)), im), listed: false });
      continue;
    }
    if (pl.skip === 'type') { accuracy[id].norankType++; continue; }
    if (pl.skip === 'papers') { accuracy[id].norankPapers++; continue; }
    const { pos, inst, rank, norank, moved } = pl;
    if (norank) accuracy[id].norank++;
    if (moved) accuracy[id].moved++;
    if (pl.mixed) {
      accuracy[id].mixed++;
      mixed.push({ inspire: a, name: rec.name, concept: id, papersAt: instOf({ inst: pl.mixed })?.name ?? pl.mixed, profile: displayInstitution(instOf(pos), typedName(pos), im), listed: true });
    }
    people[id].push(A.scrubPerson({
      key: `inspire:${a}`, src: 'inspire', name: rec.name, rank, norank: norank || null,
      // Never an umbrella body: a campus record named by its system is shown with its city (displayInstitution).
      inst: displayInstitution(inst, moved ? null : typedName(pos), im), country: inst?.country ?? null,
      // Their topic papers give an institute the profile names only in the past (moved back, or a stale profile):
      // that one is shown, and used for the region and the open positions.
      fromPapers: moved ? true : null,
      n: e.n, total, share: A.share(e.n, total), latest: e.latest.slice(0, 10),
      inspire: a, home: A.safeUrl(rec.urls?.[0]), orcid: rec.orcid ?? null,
      // Phase 17 approach filter: from the profile's categories, else the topic papers' cues.
      ap: A.personApproach(rec.cats ?? [], e),
    }));
  }
}
// Review file (Phase 16): anyone listable with more recent papers (<= 10 authors) than REVIEW_TOTAL, a likely merged
// record. Report only: nobody is removed for it (the profile subject check above may already have removed them).
const review = A.reviewList({ authors, totals: totalsMap, topics: topicBy, fields: matcher.fields });
report.accuracy = accuracy;
report.review = review.length;
report.mixed = new Set(mixed.map((m) => m.inspire)).size;
report.moved = Object.values(accuracy).reduce((n, x) => n + x.moved, 0);
report.inspire = { papers: inspirePapers.length, requests: http.stats.requests, authorRecords: Object.keys(authors).length };

// ---- OpenAlex (Phase 17: the concepts INSPIRE covers poorly): authors, once its works (read above) are in ----
// Kept: the strict signals (A.strictFaculty), and not already in this concept's INSPIRE list (same ORCID, or same name
// and country), and not known to INSPIRE as a student or postdoc. Listed in their own section, never in INSPIRE's order.
const OA_AUTHOR_VERSION = 2; // 2: works_count and the signals' fields (Phase 17)
const sample = {};
if (oaOn) {
  const settled = await oaPapersPromise;
  if (!settled.ok) throw settled.error;
  const oaPapers = settled.value;
  const oaAuthors = await readJson('openalex/authors.json', {});
  const oaTopic = Object.fromEntries(oaConcepts.map((id) => [id, A.countTopic(oaPapers, id)]));
  const oaCand = new Set();
  for (const m of Object.values(oaTopic)) for (const [a, e] of m) if (e.n >= A.STRICT.topic) oaCand.add(a);
  const oaStale = [...oaCand].filter((a) => !oaAuthors[a] || oaAuthors[a].v !== OA_AUTHOR_VERSION || (Date.parse(today) - Date.parse(oaAuthors[a].at)) / 864e5 > AUTHOR_TTL_DAYS);
  for (const [id, a] of await oa.authors(oaStale)) {
    const inst = a.last_known_institutions?.[0];
    oaAuthors[id] = {
      name: a.display_name, orcid: a.orcid ? a.orcid.replace(/^https?:\/\/orcid\.org\//, '') : null,
      inst: inst ? { name: inst.display_name, country: inst.country_code ?? null, type: inst.type ?? null } : null,
      ...A.openalexSignals(a, now), at: today, v: OA_AUTHOR_VERSION,
    };
  }
  if (!SUBSET) await writeJson('openalex/authors.json', oaAuthors);
  for (const id of oaConcepts) {
    const listed = A.inInspireList(people[id].filter((p) => p.src === 'inspire'));
    let matched = 0, kept = 0, strict = 0, dup = 0, notFaculty = 0;
    const fails = {};
    const shown = [];
    for (const [a, e] of oaTopic[id]) {
      if (e.n < A.STRICT.topic || excluded.has(`openalex:${a}`)) continue;
      const r = oaAuthors[a];
      if (!r?.name) continue;
      const ins = r.orcid ? orcidToInspire.get(r.orcid) : null;
      if (excluded.has(`inspire:${ins}`)) continue;
      const sig = A.strictFaculty(r, e, { now });
      // Never shown at an umbrella body alone (OpenAlex gives some only "State University of New York"): no place to
      // show, so not listed (decided 2026-12-06, the rule of 2026-12-05 for INSPIRE).
      if (sig.ok && (!r.inst?.name || im.umbrellaOnly(r.inst.name))) { sig.ok = false; sig.fails.push('umbrella'); }
      for (const f of sig.fails) fails[f] = (fails[f] ?? 0) + 1;
      // Information only (Phase 15's proxy): kept people INSPIRE also knows with a rank.
      if (sig.ok && ins && authors[ins]?.positions?.some((p) => p.rank)) { matched++; if (A.keptPosition(authors[ins])) kept++; }
      if (!sig.ok) continue;
      strict++;
      if (listed({ orcid: r.orcid, name: r.name, country: r.inst?.country })) { dup++; continue; }
      if (ins && A.knownNotFaculty(authors[ins])) { notFaculty++; continue; }
      const total = Math.max(e.n, r.recent ?? 0);
      shown.push(A.scrubPerson({
        key: `openalex:${a}`, src: 'openalex', est: true, name: r.name,
        inst: r.inst?.name ?? null, country: r.inst?.country ?? null,
        n: e.n, total, share: A.share(e.n, total), latest: e.latest.slice(0, 10),
        lead: Math.round(sig.share * 100) / 100,
        openalex: a, inspire: ins ?? null, orcid: r.orcid ?? null,
        ap: A.personApproach(ins ? authors[ins]?.cats ?? [] : [], e),
      }));
    }
    people[id].push(...shown);
    if (SAMPLE_DIR) sample[id] = A.drawSample(shown, 30, SEED + id.length);
    report.concepts[id] = { ...(report.concepts[id] ?? {}), openalex: { strict, dup, notFaculty, shown: shown.length, fails, proxy: { matched, kept, precision: matched ? kept / matched : null }, shipped: (cfg.openalex?.ship ?? []).includes(id) } };
  }
  report.openalex = { papers: oaPapers.length, calls: oa.calls, costUsd: Math.round(oa.cost * 1e5) / 1e5, authorRecords: Object.keys(oaAuthors).length };
}
if (SAMPLE_DIR) {
  // Never in the data directory (a public branch): the run's artifact and your machine only.
  await mkdir(SAMPLE_DIR, { recursive: true });
  const people = Object.entries(sample).flatMap(([concept, l]) => l.map((p) => ({ concept, openalex: p.openalex, name: p.name, inst: p.inst, country: p.country, orcid: p.orcid, inspire: p.inspire, n: p.n, total: p.total, lead: p.lead })));
  await writeFile(path.join(SAMPLE_DIR, 'openalex-sample.json'), `${JSON.stringify(A.scrubAt({ built: now.toISOString(), seed: SEED, lead: A.STRICT.lead, perConcept: 30, people }).value, null, 1)}\n`);
  log(`sample: ${people.length} people in ${SAMPLE_DIR}`);
}

// ---- Output ----
for (const id of matcher.ids) {
  // scrubPerson drops any string with an "@": a record whose name was one ("email: …@…") is not listed at all.
  const list = people[id].filter((p) => p.name).sort(A.byTopicThenRecency);
  const c = matcher.compiled[id];
  const ship = (cfg.openalex?.ship ?? []).includes(id);
  report.concepts[id] = {
    ...(report.concepts[id] ?? {}),
    inspire: list.filter((p) => p.src === 'inspire').length,
    openalexEstimated: list.filter((p) => p.src === 'openalex').length,
  };
  await writeJson(`out/${id}.json`, { id, label: c.label, built: now.toISOString(), since, openalexShipped: ship, people: list });
}
// mixed (2026-12-05/06): topic papers at an institute the profile never names, current or past. `listed: true`: shown
// at the papers' institute (the profile passes the topic on its own: an unrecorded move); `listed: false`: not listed
// for the topic (the profile passes only as "mainly": probably someone else's papers, Jonathan Hays).
await writeJson('out/review.json', { built: now.toISOString(), threshold: A.REVIEW_TOTAL, people: review, mixed });
await writeJson('out/report.json', report);
log(`done: ${JSON.stringify(report)}`);
