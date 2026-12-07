// Phase 15, "Find a supervisor": the pure part. Papers (from INSPIRE or OpenAlex, already reduced to
// {id, date, cats, authors, text}) are matched to concepts with the site's own matcher, then counted per author.
// Nothing here fetches; crawler/supervisors/inspire.mjs and openalex.mjs feed it, run.mjs writes the files.
import { tokenize } from '../../search/tokenize.js';
import { compileConcepts, makePhraseMatcher, phraseList } from '../../search/concepts.js';
import { sameWord } from '../../search/query.js';

export const YEARS = 5;            // "recent" = papers from the last 5 years
export const MAX_AUTHORS = 10;     // only papers with 10 or fewer authors count
export const MIN_TOPIC = 2;        // listed with at least 2 topic papers
export const MAINLY = 1 / 3;       // "mainly" from one third of their recent papers
export const KEEP_RANKS = new Set(['SENIOR', 'JUNIOR', 'STAFF']);

/** The date the 5-year window starts, as YYYY-MM-DD, for a run on `now`. */
export const windowStart = (now = new Date()) => {
  const d = new Date(now);
  d.setUTCFullYear(d.getUTCFullYear() - YEARS);
  return d.toISOString().slice(0, 10);
};

/**
 * arXiv category gate for a concept: its `fields` without the site's "physics" group (which would admit
 * physics.acc-ph, and superconducting cavities with it). A paper passes when its primary category starts with one
 * of them ("cond-mat" admits "cond-mat.supr-con"); a cross-list does not count (decided 2026-12-02: an astro-ph
 * paper cross-listed to cond-mat is not a localization paper).
 */
export const conceptCategories = (concept) => (concept.fields ?? []).filter((f) => f !== 'physics');
export const categoriesPass = (cats, prefixes) => !prefixes.length || (cats ?? []).some((c) => prefixes.some((p) => c === p || c.startsWith(`${p}.`)));

/**
 * A matcher: paper -> concept ids whose query words appear in its title or abstract and whose fields admit its
 * categories. Uses search/concepts.js and search/tokenize.js, so a concept means the same here as in the job search.
 */
export function makeConceptMatcher(conceptsYaml, variants = {}, only = null, overrides = {}) {
  const compiled = compileConcepts(conceptsYaml, variants);
  const ids = Object.keys(compiled).filter((id) => !only || only.includes(id));
  const phrases = makePhraseMatcher(phraseList(compiled));
  // config/supervisors.yaml `concepts.<id>.categories` replaces the gate for the supervisor lists only (the job
  // search keeps the concept file's fields): "localization" in hep-th is supersymmetric localization.
  const gates = Object.fromEntries(ids.map((id) => [id, overrides[id]?.categories ?? conceptCategories(compiled[id])]));
  // A one-word query entry matches its own form, a plural, or a curated variant (search/query.js sameWord, the job
  // search's literal tier), never a form only Porter stemming joins to it: "localization" and "local" share the stem
  // "local", and "local quench" is not a localization paper. Phrases match on their stems, as in the job search.
  const entries = Object.fromEntries(ids.map((id) => [id, compiled[id].query.map((q) => ({
    key: q.key,
    phrase: q.terms.length > 1,
    form: tokenize(q.surface, { variants }).find((t) => t.term === q.key)?.form ?? q.key,
  }))]));
  // The profile subject check (Phase 16) uses the concept file's own fields, "physics" included: an author profile's
  // categories are few and often old, so the stricter paper gate would drop Subir Sachdev (hep-th) from localization.
  const fields = Object.fromEntries(ids.map((id) => [id, compiled[id].fields ?? []]));
  // concepts/physics.yaml `except:` (supervisor lists only): a query hit inside one of these phrases doesn't count
  // ("superconducting qubit" is not a superconductivity paper). Compiled like phrases, matched on stems.
  const excepts = Object.fromEntries(ids.map((id) => [id, (conceptsYaml?.[id]?.except ?? [])
    .map((x) => tokenize(String(x), { variants }).map((t) => t.term)).filter((t) => t.length > 1)]).filter(([, l]) => l.length));
  const exceptPhrases = Object.fromEntries(Object.entries(excepts).map(([id, l]) => [id, makePhraseMatcher(l)]));
  // True when some query hit (a one-word entry by form, or a phrase) lies outside every `except` phrase. Phrase hits
  // carry character offsets (search/concepts.js), so coverage is by offsets.
  const hitOutside = (id, toks) => {
    const ranges = exceptPhrases[id](toks).map((h) => [h.start, h.end]);
    const inside = (start, end) => ranges.some(([s0, e0]) => start >= s0 && end <= e0);
    for (const e of entries[id]) {
      if (e.phrase) {
        if (phrases(toks).some((h) => h.term === e.key && !inside(h.start, h.end))) return true;
      } else if (toks.some((t) => !t.joined && t.term === e.key && sameWord(e.form, t.form) && !inside(t.start, t.end))) return true;
    }
    return false;
  };
  return {
    compiled,
    ids,
    gates,
    fields,
    excepts,
    match(paper) {
      const toks = tokenize(paper.text ?? '', { variants });
      const forms = new Map(); // term -> the surface forms it appears in
      for (const t of toks) (forms.get(t.term) ?? forms.set(t.term, new Set()).get(t.term)).add(t.form);
      const phraseHits = new Set(phrases(toks).map((h) => h.term));
      const hit = (e) => (e.phrase ? phraseHits.has(e.key) : [...(forms.get(e.key) ?? [])].some((f) => sameWord(e.form, f)));
      const primary = paper.primary ? [paper.primary] : [];
      return ids.filter((id) => categoriesPass(primary, gates[id]) && entries[id].some(hit)
        && (!excepts[id] || hitOutside(id, toks)));
    },
  };
}

/**
 * Count topic papers per author for one concept, and every recent paper per author (the share's denominator).
 * @param {{id, date, authors: string[], concepts: string[]}[]} papers  already matched; dates YYYY-MM(-DD)
 * @returns {Map<string, {n, latest}>} author -> topic papers and the newest one's date
 */
export function countTopic(papers, concept) {
  const out = new Map();
  for (const p of papers) {
    if (!p.concepts?.includes(concept)) continue;
    const lead = new Set(p.lead ?? []);
    for (const a of new Set(p.authors)) {
      const e = out.get(a) ?? { n: 0, latest: '', lead: 0, th: 0, ex: 0 };
      e.n++;
      if ((p.date ?? '') > e.latest) e.latest = p.date ?? '';
      // Phase 17: last or corresponding author (OpenAlex), and the paper's approach cues (`ap`: t theory, e experiment).
      if (lead.has(a)) e.lead++;
      if (p.ap?.includes('t')) e.th++;
      if (p.ap?.includes('e')) e.ex++;
      out.set(a, e);
    }
  }
  return out;
}
export function countAll(papers) {
  const out = new Map();
  for (const p of papers) for (const a of new Set(p.authors)) out.set(a, (out.get(a) ?? 0) + 1);
  return out;
}

/** "mainly" or "partly", from the topic papers over all recent papers. */
export const share = (n, total) => (total > 0 && n / total >= MAINLY - 1e-9 ? 'mainly' : 'partly');

/** Sort: topic papers, then the latest topic paper (newest first), then name. Citations never enter. */
export const byTopicThenRecency = (a, b) => b.n - a.n || (b.latest ?? '').localeCompare(a.latest ?? '') || (a.name ?? '').localeCompare(b.name ?? '');

// Phase 16 (supervisor list accuracy). A current student position rules a person out even beside a current JUNIOR one
// (INSPIRE records keep old PhD positions marked current); a current POSTDOC rules out the "rank not recorded" rule.
export const STUDENT_RANKS = new Set(['PHD', 'MASTER', 'UNDERGRADUATE']);
export const REVIEW_TOTAL = 150; // more recent papers (<= 10 authors) than this: a likely merged record, for review

const current = (rec) => (rec?.positions ?? []).filter((p) => p.current);
export const currentStudent = (rec) => current(rec).some((p) => STUDENT_RANKS.has(p.rank));

/** INSPIRE author record -> the current SENIOR/JUNIOR/STAFF position, or null (also null for a current student). */
export function keptPosition(rec) {
  if (currentStudent(rec)) return null;
  return current(rec).find((p) => KEEP_RANKS.has(p.rank)) ?? null;
}

/**
 * The position a person is listed with: a kept one, or else (Phase 16) a current position with no rank when the
 * record has an earlier POSTDOC position and no current student or postdoc position: listed as "rank not recorded"
 * (`norank: true`). Many Indian faculty records look like that (Subhash Mahapatra, NIT Rourkela).
 */
export function listedPosition(rec) {
  return listedPositions(rec)[0] ?? null;
}

/** Has the record a current position that rules faculty out (a postdoc, a student)? */
export const knownNotFaculty = (rec) => {
  const cur = current(rec).filter((p) => p.rank);
  return currentStudent(rec) || (cur.length > 0 && !cur.some((p) => KEEP_RANKS.has(p.rank)));
};

/**
 * Profile subject check (Phase 16): when the author record lists arXiv categories, at least one must be in the
 * concept's fields (concepts/physics.yaml, matcher.fields; "physics" admits a profile listing "physics"). A record whose papers are another author's (Jing-Xiu Wang, astro-ph only, under quantum chaos) is
 * caught here. A record listing no categories passes. Prefixes either way: "cond-mat" admits "cond-mat.dis-nn".
 */
// The site's "physics" group admits every physics.* profile, detector and accelerator work included (decided
// 2026-12-03: their topic papers already have to be primary cond-mat/quant-ph, so these are experimental
// superconductivity and quantum-device people: SRF cavities, superconducting nanowires, quantum logic). With
// `strict` (a record with more than 150 recent papers, likely merged), physics.ins-det and physics.acc-ph don't.
const DETECTOR_ACCELERATOR = new Set(['physics.ins-det', 'physics.acc-ph']);
export const profilePass = (cats, gate, { strict = false } = {}) => !cats?.length || !gate?.length
  || cats.some((c) => gate.some((p) => c === p || (c.startsWith(`${p}.`) && !(strict && p === 'physics' && DETECTOR_ACCELERATOR.has(c))) || p.startsWith(`${c}.`)));

/**
 * Theory fields next to every topic (decided 2026-12-03): a theorist who moved into condensed matter keeps a profile
 * in their old field (Subir Sachdev, hep-th, on superconductivity; Masatoshi Sato, hep-th, topological
 * superconductivity; Heng Fan, gr-qc, superconducting quantum computing). Profiles only in experimental or
 * phenomenology fields (hep-ex, hep-ph, astro-ph, nucl-ex, physics.ins-det, ...) still fail.
 */
export const THEORY_FIELDS = ['hep-th', 'gr-qc', 'math-ph', 'nucl-th', 'quant-ph'];

/**
 * The profile subject check for one person and topic:
 *  - skipped for someone with at most REVIEW_TOTAL recent papers of which a third or more are on the topic (their
 *    profile is only out of date: Antonio Garcia-Garcia, nucl-th, 12 of 25 on quantum chaos);
 *  - passes with a topic field or a neighbouring theory field (THEORY_FIELDS);
 *  - over REVIEW_TOTAL recent papers (a likely merged record), only the topic's own fields count, and the exception
 *    never applies (Jing-Xiu Wang 402, Hong-Hao Zhang 321, Xin-Yang Wang 263).
 */
/** The profile check without the "mainly" exception: do the profile's own categories pass the topic? */
export function profileOwnPass(rec, fields, total) {
  if (total > REVIEW_TOTAL) return profilePass(rec?.cats, fields, { strict: true });
  return profilePass(rec?.cats, [...new Set([...(fields ?? []), ...THEORY_FIELDS])]);
}

export function profileOk(rec, fields, n, total) {
  if (total > REVIEW_TOTAL) return profilePass(rec?.cats, fields, { strict: true });
  if (share(n, total) === 'mainly') return true;
  return profilePass(rec?.cats, [...new Set([...(fields ?? []), ...THEORY_FIELDS])]);
}

/** "Rank not recorded" is listed only at these INSPIRE institution types, and with at least 5 recent papers. */
export const RESEARCH_TYPES = new Set(['University', 'Research Center']);
export const MIN_NORANK_PAPERS = 5;

/**
 * Each listable author's topic papers with an affiliation, per concept: author -> concept -> [{id, date, ids}] (newest
 * first), from the papers' `aff` (author id -> institution record ids) and `concepts`. Replaces Phase 16's "two latest
 * papers overall" (decided 2026-12-05): an INSPIRE record for a common name mixes people, and their latest papers
 * overall may be someone else's (Masatoshi Sato: quantum diagonalization at RIKEN, a supernova, attention as lattice
 * gauge theory), so the institution comes from the papers that put the person on the list.
 */
export function topicAffiliations(papers, who) {
  const out = new Map();
  for (const p of papers) {
    if (!p.aff || !p.concepts?.length) continue;
    for (const [a, ids] of Object.entries(p.aff)) {
      if (!who.has(a) || !ids?.length) continue;
      const by = out.get(a) ?? out.set(a, {}).get(a);
      for (const c of p.concepts) (by[c] ??= []).push({ id: p.id, date: p.date ?? '', ids });
    }
  }
  for (const by of out.values()) for (const l of Object.values(by)) l.sort((x, y) => y.date.localeCompare(x.date));
  return out;
}

/**
 * The most frequent institute on a person's topic papers ({id, date, ids}, newest first), whenever there is one
 * (corrected 2026-12-06: no minimum). Each paper counts for every institute the person gives on it (decided 2026-12-07:
 * Iadecola's papers list Ames Laboratory before Penn State), except that an INFN section, HBNI or AcSIR gives way to a
 * university or institute on the same paper (`rank`). Records of one institute (`same`) count together.
 * The profile wins a tie (`profile`: the current positions' institutes, see profileInstitutes): when the winner is not one
 * of them and one of them is on as many of the papers, counted even where it gave way (Millis: Columbia, not NYU;
 * Marquardt: the Max Planck institute, not Erlangen; Nucciotti: his INFN section, shown as
 * its host university).
 * Other ties: on two papers or more, the institute on the newer papers (Iadecola: 7 each, Penn State); on one paper, or
 * between two current positions, the one with more papers in `wide` (the 5 years, when `list` is the last 2), then the one
 * listed first more often, then the newer. Returns {inst, n} or null when no paper has an affiliation.
 */
export function topicInstitute(list = [], same = (a, b) => a === b, rank = () => 1, wide = [], profile = []) {
  const all = countInstitutes(wide, same, rank);
  const over = (x) => all.find((y) => same(y.inst, x.inst) === true)?.n ?? 0;
  const best = countInstitutes(list, same, rank).map((x) => ({ ...x, wide: over(x), cur: profile.some((inst) => same(inst, x.inst) === true) }))
    .sort((a, b) => b.n - a.n || b.cur - a.cur || (a.n > 1 && !a.cur ? newer(a.at, b.at) : 0) || b.wide - a.wide || b.lead - a.lead || a.first - b.first)[0];
  if (!best) return null;
  if (best.cur) return { inst: best.inst, n: best.n };
  const papers = [...new Map(list.filter((p) => p.ids?.length).map((p, i) => [p.id ?? i, p])).values()];
  const mine = profile.map((inst) => ({ inst, n: papers.filter((p) => p.ids.some((id) => same(id, inst) === true)).length }))
    .sort((a, b) => b.n - a.n || rank(b.inst) - rank(a.inst))[0];
  return mine && mine.n >= best.n ? mine : { inst: best.inst, n: best.n };
}

/** Of two equal-sized lists of paper indices (0 the newest), the one holding the newest paper the other lacks is first. */
const newer = (a, b) => {
  const i = a.findIndex((x, k) => x !== b[k]);
  return i < 0 ? 0 : a[i] - b[i];
};

/** topicInstitute's counts: [{inst, n, at (its papers' indices), lead (papers listing it first), first (its newest paper)}]. */
function countInstitutes(list, same, rank) {
  const reps = [];
  const seen = new Set();
  list.forEach((p, i) => {
    if (p.id && seen.has(p.id)) return;
    if (p.id) seen.add(p.id);
    if (!p.ids?.length) return;
    const top = Math.max(...p.ids.map(rank));
    const ids = p.ids.filter((id) => rank(id) === top);
    const counted = new Set();
    for (const id of ids) {
      let r = reps.find((x) => same(x.inst, id) === true);
      if (!r) reps.push(r = { inst: id, n: 0, at: [], lead: 0, first: i });
      if (counted.has(r)) continue;
      counted.add(r);
      r.n++;
      r.at.push(i);
      if (id === ids[0]) r.lead++;
    }
  });
  return reps;
}

/**
 * One institute per person: all their topic papers together, whatever the concept (corrected 2026-12-06: a concept's
 * own few papers could be a mixed record's, Masatoshi Sato showed a RIKEN record for superconductivity and YITP for
 * topological phases). `concept` is kept for the callers; it no longer narrows the papers.
 * The papers since `recentFrom` (recentFrom(now): the last 2 years) decide when any of them has an affiliation, else
 * the whole 5 years (decided 2026-12-07: David Schuster moved from Chicago to Stanford in 2023, and five years of papers
 * still gave Chicago). One recent paper each at two places: the one with more over the 5 years (Masaki Oshikawa: ISSP, not
 * Ohio State).
 */
export function personInstitute(byConcept = {}, concept, same, rank, from = '', profile = []) {
  const all = Object.values(byConcept).flat().sort((x, y) => y.date.localeCompare(x.date));
  return topicInstitute(all.filter((p) => p.date >= from), same, rank, all, profile) ?? topicInstitute(all, same, rank, [], profile);
}
export const RECENT_YEARS = 2;
/** The day RECENT_YEARS before `now`, YYYY-MM-DD. */
export const recentFrom = (now = new Date()) => {
  const d = new Date(now);
  d.setUTCFullYear(d.getUTCFullYear() - RECENT_YEARS);
  return d.toISOString().slice(0, 10);
};

/** The positions a person may be listed with, most to least preferred (kept ranks first, then "rank not recorded"). */
export function listedPositions(rec) {
  if (currentStudent(rec)) return [];
  const cur = current(rec);
  const kept = cur.filter((p) => KEEP_RANKS.has(p.rank)).map((pos) => ({ pos, norank: false }));
  if (kept.length) return kept;
  if (cur.some((p) => p.rank === 'POSTDOC') || !(rec.past ?? []).includes('POSTDOC')) return [];
  return cur.filter((p) => !p.rank).map((pos) => ({ pos, norank: true }));
}

/**
 * The institutes of the positions a person may be listed with, for the tie rule in topicInstitute: record ids, without
 * companies and without a body that is no institute (an umbrella itself, ranked 0).
 */
export const profileInstitutes = (rec, { instOf, rank, umbrellaOnly }) => listedPositions(rec).map((x) => x.pos)
  .filter((p) => p.inst && instOf(p)?.type !== COMPANY && !(rank(p.inst) === 0 && umbrellaOnly(instOf(p)?.name)))
  .map((p) => p.inst);

/** INSPIRE institution type of a company (decided 2026-12-05: a company-only current position is not listed). */
export const COMPANY = 'Company';

/**
 * Where and how a person is listed for one concept (Phase 16, corrected 2026-12-05):
 *  - company: when every current position is at a company (Rigetti), the person is not listed, whatever the rank; a
 *    company post beside an academic or research one is passed over;
 *  - the institution: the most frequent one on their topic papers (`topic`, from personInstitute: the last 2 years
 *    first), whenever they give
 *    one (corrected 2026-12-06: Calabrese at SISSA, not his profile's Pisa; Yang Qi at Fudan). When it is one of
 *    the current positions, that position is used (Devoret: Yale and UC Santa Barbara, papers at Yale). When the
 *    profile names it only in the past, the person has moved back or the profile is stale: it is shown "from recent
 *    papers" with the rank not recorded (Sato: Nagoya now, papers at YITP, Kyoto U. his PhD institute). When the
 *    profile never names it (current or past), the person goes to the review file (`mixed`) and (decided 2026-12-06,
 *    after the branch run flagged 25): if the profile's categories pass the topic on their own (`ownProfile`), it is
 *    a move INSPIRE hasn't recorded, shown "from recent papers" (David Schuster: Chicago in the profile, Stanford on
 *    his papers; Piet Brouwer: Cornell, Freie Universitat Berlin); if they pass only through the "mainly" exception,
 *    the topic papers are probably someone else's on a mixed record, and the person is not listed for the topic
 *    (Jonathan Hays: QMUL hep-ex, superconductivity papers at MIT);
 *  - "rank not recorded" only at a University or Research Center, and with at least MIN_NORANK_PAPERS recent papers.
 * @param topic   {inst, n} or null; instOf: position -> {name, country, type}; same: two record ids -> true/false/null;
 *                ownProfile: the profile's categories pass the topic without the "mainly" exception (profileOwnPass)
 * @returns {{pos, inst, rank, norank, moved, mixed}} or {skip: 'position' | 'company' | 'mixed' | 'type' | 'papers'}
 *          ({skip: 'mixed'} carries `mixed`, the papers' institute, for the review file)
 */
export function placePerson(rec, { topic = null, total, instOf, same, ownProfile = true }) {
  if (!listedPositions(rec).length) return { skip: 'position' };
  const isCompany = (pos) => instOf(pos)?.type === COMPANY;
  const cur = current(rec);
  if (cur.every(isCompany)) return { skip: 'company' };
  // Company posts passed over: the person is judged on their academic or research ones.
  const cands = listedPositions({ ...rec, positions: (rec.positions ?? []).filter((p) => !(p.current && isCompany(p))) });
  if (!cands.length) return { skip: 'company' };
  let base = cands[0], moved = null, mixed = null;
  if (topic) {
    const here = cands.find((c) => c.pos.inst && same(c.pos.inst, topic.inst) === true);
    if (here) base = here;
    else {
      const known = [...cur.map((p) => p.inst), ...(rec.pastInst ?? [])].filter(Boolean);
      const verdicts = known.map((k) => same(k, topic.inst));
      if (verdicts.includes(true)) moved = topic.inst;
      // No judgement when a record's name is unknown (null): nothing moved, nothing flagged.
      else if (verdicts.length && verdicts.every((v) => v === false)) {
        if (!ownProfile) return { skip: 'mixed', mixed: topic.inst };
        moved = mixed = topic.inst;
      }
    }
  }
  const inst = moved ? instOf({ inst: moved }) : instOf(base.pos);
  const norank = Boolean(moved) || base.norank;
  if (norank && !RESEARCH_TYPES.has(inst?.type)) return { skip: 'type' };
  if (norank && total < MIN_NORANK_PAPERS) return { skip: 'papers' };
  return { pos: base.pos, inst, rank: norank ? null : base.pos.rank, norank, moved, mixed };
}

/**
 * Review file (Phase 16, rule 4): anyone who would be listed (a listed position) with more than REVIEW_TOTAL recent
 * papers (<= 10 authors): a likely merged record. Report only: nobody is removed for it; `removedByProfile` names the
 * concepts the profile subject check already removed them from.
 * @param authors  id -> reduced INSPIRE record; totals: id -> recent papers; topics: concept -> Map(id -> {n});
 *                 fields: concept -> the concept's fields (matcher.fields)
 */
export function reviewList({ authors, totals, topics, fields }) {
  const ids = new Set(Object.values(topics).flatMap((m) => [...m.keys()]));
  const out = [];
  for (const a of ids) {
    const rec = authors[a];
    const total = totals.get(a) ?? 0;
    if (!rec?.name || total <= REVIEW_TOTAL || !listedPosition(rec)) continue;
    const concepts = Object.keys(topics).filter((id) => (topics[id].get(a)?.n ?? 0) >= MIN_TOPIC);
    if (!concepts.length) continue;
    out.push({ inspire: a, name: rec.name, total, cats: rec.cats ?? [], concepts, removedByProfile: concepts.filter((id) => !profileOk(rec, fields[id], topics[id].get(a).n, total)) });
  }
  return out.sort((x, y) => y.total - x.total || x.inspire.localeCompare(y.inspire));
}

/**
 * Phase 17, the stricter faculty signals for an OpenAlex author (on top of Phase 15's): the last known institution an
 * education or facility, >= 5 works in 5 years, a first paper at least 10 years ago, >= 3 topic papers, and a lead
 * author (one of the last two, or corresponding: openalex.mjs paperOf) on at least STRICT.lead of those topic papers
 * (0.25, fixed before the hand-checked sample was drawn, decided 2026-12-05/06).
 * @param a  the reduced author record (openalexSignals: instType, recent, works, inWindow, first); e: {n, lead}
 * @returns {{ok: boolean, fails: string[], share: number}}
 */
export const STRICT = { recent: 5, topic: 3, lead: 0.25, firstYears: 10 };
export function strictFaculty(a, e, { lead = STRICT.lead, now = new Date() } = {}) {
  const fails = [];
  if (!['education', 'facility'].includes(a?.instType)) fails.push('institution');
  if (!((a?.recent ?? 0) >= STRICT.recent)) fails.push('recent');
  // The first year with works, or (a record giving only recent years) works beyond their sum.
  const early = (a?.first != null && a.first <= now.getUTCFullYear() - STRICT.firstYears) || (a?.works ?? 0) > (a?.inWindow ?? 0);
  if (!early) fails.push('first-paper');
  if (!((e?.n ?? 0) >= STRICT.topic)) fails.push('topic');
  const share = e?.n ? (e.lead ?? 0) / e.n : 0;
  if (!(share >= lead - 1e-9)) fails.push('lead');
  return { ok: fails.length === 0, fails, share };
}
/** An OpenAlex author record -> the fields the signals need (kept in openalex/authors.json). */
export function openalexSignals(author, now = new Date()) {
  const years = (author.counts_by_year ?? []).filter((c) => (c.works_count ?? 0) > 0);
  const inWindow = years.reduce((n, c) => n + c.works_count, 0);
  const first = years.length ? Math.min(...years.map((c) => c.year)) : null;
  return { instType: author.last_known_institutions?.[0]?.type ?? null, recent: openalexRecent(author, now), works: author.works_count ?? 0, inWindow, first };
}

/**
 * Phase 17 approach filter: "theory", "experiment", both, or neither, per person and topic. The INSPIRE profile's
 * categories decide first (hep-th, gr-qc, math-ph, nucl-th lean theory; hep-ex, nucl-ex, physics.ins-det,
 * physics.acc-ph lean experiment). When they don't (cond-mat or quant-ph only, both kinds, none, or an OpenAlex
 * person), the topic papers' cues do (`config/approach.yaml` on title and abstract; computational counts as theory): the
 * kind on more papers, both when equal, neither when no paper has a cue.
 */
export const THEORY_CATS = ['hep-th', 'gr-qc', 'math-ph', 'nucl-th'];
export const EXPERIMENT_CATS = ['hep-ex', 'nucl-ex', 'physics.ins-det', 'physics.acc-ph'];
export function personApproach(cats = [], e = {}) {
  const th = cats.some((c) => THEORY_CATS.includes(c)), ex = cats.some((c) => EXPERIMENT_CATS.includes(c));
  if (th !== ex) return th ? ['theory'] : ['experiment'];
  const t = e.th ?? 0, x = e.ex ?? 0;
  if (!t && !x) return [];
  return t > x ? ['theory'] : x > t ? ['experiment'] : ['theory', 'experiment'];
}
/**
 * Phase 17's hand-checked sample: k people drawn at random from a list, the same draw for the same seed and list
 * (mulberry32 over the list sorted by key, then a partial Fisher-Yates shuffle). Fewer than k: all of them.
 */
export function drawSample(list, k, seed) {
  let t = seed >>> 0;
  const rnd = () => { t = (t + 0x6D2B79F5) >>> 0; let r = Math.imul(t ^ (t >>> 15), 1 | t); r ^= r + Math.imul(r ^ (r >>> 7), 61 | r); return ((r ^ (r >>> 14)) >>> 0) / 4294967296; };
  const a = [...list].sort((x, y) => String(x.key).localeCompare(String(y.key)));
  const n = Math.min(k, a.length);
  for (let i = 0; i < n; i++) { const j = i + Math.floor(rnd() * (a.length - i)); [a[i], a[j]] = [a[j], a[i]]; }
  return a.slice(0, n);
}

/**
 * Phase 17: is an OpenAlex person already in this topic's INSPIRE list? The same ORCID, or the same name (nameKey) and
 * country. Returns a predicate over {orcid, name, country}.
 */
export function inInspireList(list) {
  const orcids = new Set(list.map((p) => p.orcid).filter(Boolean));
  const names = new Set(list.map((p) => `${nameKey(p.name)}|${p.country ?? ''}`));
  return (r) => Boolean((r.orcid && orcids.has(r.orcid)) || names.has(`${nameKey(r.name)}|${r.country ?? ''}`));
}

/** One paper's approach cues, from the job search's tagger: "t", "e", "te" or "" (high or medium confidence only). */
export function paperApproach(tagger, { title = '', abstract = '' }) {
  const tags = tagger({ title, body: abstract }).filter((x) => x.confidence !== 'low').map((x) => x.approach);
  return `${tags.some((x) => x === 'theory' || x === 'computational') ? 't' : ''}${tags.includes('experimental') ? 'e' : ''}`;
}

export const openalexRecent = (author, now = new Date()) => (author.counts_by_year ?? []).filter((c) => c.year > now.getUTCFullYear() - YEARS).reduce((a, c) => a + (c.works_count ?? 0), 0);

// No email address, ever: dropped from any string field, and a homepage that is a mailto: link is not kept.
const AT = /@/;
export const safeUrl = (u) => (typeof u === 'string' && /^https?:\/\//i.test(u) && !AT.test(u) ? u : null);
export function scrubPerson(p) {
  const out = {};
  for (const [k, v] of Object.entries(p)) {
    if (v == null || v === '') continue;
    if (typeof v === 'string' && AT.test(v)) continue;
    out[k] = v;
  }
  return out;
}

/**
 * Every file the weekly read writes goes through this (crawler/supervisors/run.mjs writeJson): any string with an "@",
 * as a value or as a key, is dropped, with the object entry or array item holding it. Source data is not clean (an
 * INSPIRE position's institution "… U.someone@host", an OpenAlex author named "email: …@…"), and the data branch is
 * public. Returns the cleaned value and how many were dropped; check-emails --supervisors stays the hard gate.
 */
export function scrubAt(value) {
  let dropped = 0;
  const has = (s) => typeof s === 'string' && s.includes('@');
  const walk = (v) => {
    if (Array.isArray(v)) return v.filter((x) => (has(x) ? (dropped++, false) : true)).map(walk);
    if (v && typeof v === 'object') {
      const out = {};
      for (const [k, x] of Object.entries(v)) {
        if (has(k) || has(x)) { dropped++; continue; }
        out[k] = walk(x);
      }
      return out;
    }
    return v;
  };
  return { value: walk(value), dropped };
}

const norm = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z ]+/g, ' ').trim();
/** "Shenker, Stephen H." / "Stephen H. Shenker" -> "shenker s": surname and first initial, for name matching. */
export function nameKey(name) {
  const s = String(name ?? '');
  const [last, first] = s.includes(',') ? s.split(',').map((x) => x.trim()) : [s.trim().split(/\s+/).at(-1), s.trim().split(/\s+/).slice(0, -1).join(' ')];
  const l = norm(last).split(' ').at(-1) ?? '';
  return `${l} ${norm(first).charAt(0)}`.trim();
}
