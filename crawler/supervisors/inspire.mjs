// Phase 15: INSPIRE literature and author records for "Find a supervisor". Metadata is CC0. Every request goes
// through crawler/lib/http.mjs (project UA, robots.txt, one request per host every 2 s) and names its `fields=`,
// so an author record's email addresses are never even fetched.
import { institutionName } from '../adapters/inspire.mjs';
import { MAX_AUTHORS } from './aggregate.mjs';

const API = 'https://inspirehep.net/api';
const PAPER_FIELDS = 'control_number,titles.title,abstracts.value,arxiv_eprints.categories,earliest_date,authors.record,authors.affiliations.record,authors.affiliations.value';
const AUTHOR_FIELDS = 'control_number,name.value,name.preferred_name,positions.rank,positions.current,positions.institution,positions.record,urls.value,ids,arxiv_categories';
const PAGE = 250;
// Bump when authorOf keeps more of the record: cached records of an older version are read again.
export const AUTHOR_VERSION = 3; // 2: past ranks and arXiv categories (Phase 16); 3: past institutions (2026-12-05)
const CAP = 10_000; // INSPIRE pages stop at 10,000 results: a window bigger than that is split

const recid = (ref) => /\/(\d+)$/.exec(ref ?? '')?.[1] ?? null;

/**
 * An author's affiliations on one paper, as INSPIRE institution record ids. "Unlisted, …" is INSPIRE's placeholder
 * for an institution without a record: it says nothing, so it is left out, as is an affiliation without a record.
 */
export const affIds = (author) => [...new Set((author?.affiliations ?? [])
  .filter((x) => !/^Unlisted\b/i.test(x.value ?? ''))
  .map((x) => recid(x.record?.$ref)).filter(Boolean))];

/** id -> affiliation ids, for the authors of one paper who have any (Phase 16: stale profiles). */
const affOf = (m) => {
  const out = {};
  for (const a of m.authors ?? []) {
    const id = recid(a.record?.$ref);
    const ids = affIds(a);
    if (id && ids.length) out[id] = ids;
  }
  return out;
};

/** One INSPIRE literature hit -> the reduced paper the aggregation needs (no text kept after matching). */
export function paperOf(hit) {
  const m = hit.metadata ?? hit;
  return {
    id: `inspire:${m.control_number}`,
    date: m.earliest_date ?? '',
    cats: [...new Set((m.arxiv_eprints ?? []).flatMap((e) => e.categories ?? []))],
    // INSPIRE lists the arXiv primary category first (checked against arXiv, 2026-12-02).
    primary: m.arxiv_eprints?.[0]?.categories?.[0] ?? null,
    authors: [...new Set((m.authors ?? []).map((a) => recid(a.record?.$ref)).filter(Boolean))],
    aff: affOf(m),
    title: m.titles?.[0]?.title ?? '',
    abstract: m.abstracts?.[0]?.value ?? '',
    text: [m.titles?.[0]?.title, m.abstracts?.[0]?.value].filter(Boolean).join('. '),
  };
}

async function readQuery(http, q, { log, onPage } = {}) {
  let url = `${API}/literature?size=${PAGE}&sort=mostrecent&fields=${PAPER_FIELDS}&q=${encodeURIComponent(q)}`;
  let total = 0, n = 0;
  while (url) {
    const { data } = await http.json(url, { conditional: false });
    total = data.hits.total;
    for (const h of data.hits.hits) { onPage(paperOf(h)); n++; }
    url = data.links?.next ?? null;
  }
  return { total, read: n };
}

/** Months [YYYY-MM-01 .. next month) covering [from, to). */
export function months(from, to) {
  const out = [];
  let d = new Date(`${from.slice(0, 7)}-01T00:00:00Z`);
  while (d.toISOString().slice(0, 10) < to) {
    const next = new Date(d); next.setUTCMonth(next.getUTCMonth() + 1);
    out.push([d.toISOString().slice(0, 10), next.toISOString().slice(0, 10)]);
    d = next;
  }
  return out;
}

/**
 * Every recent paper with <= 10 authors in one date window [from, to), matched to concepts as it is read.
 * A window over 10,000 papers is halved until it fits.
 */
export async function sweepWindow(http, [from, to], match, { log, tag } = {}) {
  const q = `de >= ${from} and de < ${to} and ac 1->${MAX_AUTHORS}`;
  const { data } = await http.json(`${API}/literature?size=1&fields=control_number&q=${encodeURIComponent(q)}`, { conditional: false });
  if (data.hits.total >= CAP) {
    const mid = new Date((Date.parse(from) + Date.parse(to)) / 2).toISOString().slice(0, 10);
    if (mid <= from || mid >= to) throw new Error(`INSPIRE window ${from}..${to} has ${data.hits.total} papers and can't be split`);
    return [...await sweepWindow(http, [from, mid], match, { log, tag }), ...await sweepWindow(http, [mid, to], match, { log, tag })];
  }
  const papers = [];
  await readQuery(http, q, { log, onPage: (p) => { papers.push(compact(p, match, tag)); } });
  log?.(`inspire ${from}..${to}: ${papers.length} papers`);
  return papers;
}
// Only what the aggregation needs is kept: no titles, no abstracts. A matched paper keeps its approach cues (Phase 17,
// `tag`: "t", "e", "te"; see aggregate.paperApproach).
export const compact = (p, match, tag) => {
  const concepts = match(p);
  const ap = concepts.length && tag ? tag(p) : '';
  return { id: p.id, date: p.date.slice(0, 10), authors: p.authors, ...(p.aff && Object.keys(p.aff).length ? { aff: p.aff } : {}), concepts, ...(ap ? { ap } : {}) };
};

/**
 * Subset read (branch tests): each concept's own query (its query words in title or abstract, its arXiv
 * categories) instead of the full sweep; the share's denominator then comes from one count query per listed person.
 */
export async function readConcepts(http, concepts, { since, matcher, log, tag }) {
  const papers = new Map();
  for (const id of concepts) {
    const c = matcher.compiled[id];
    const words = c.query.map((q) => q.surface);
    const text = words.map((w) => { const p = /[\s/-]/.test(w) ? `"${w}"` : w; return `t ${p} or abstracts.value:${p}`; }).join(' or ');
    const cats = matcher.gates[id].map((f) => `arxiv_eprints.categories:${f}*`).join(' or ');
    const base = `(${text})${cats ? ` and (${cats})` : ''} and ac 1->${MAX_AUTHORS}`;
    const onPage = (p) => { if (!papers.has(p.id)) papers.set(p.id, compact(p, matcher.match, tag)); };
    // INSPIRE pages stop at 10,000 results (a "next" link past that answers 400): a concept with more papers than
    // that (quantum information) is read in date windows, halved until each fits, as the full sweep does.
    const until = new Date(Date.now() + 864e5).toISOString().slice(0, 10);
    const read = async (from, to) => {
      const q = `${base} and de >= ${from} and de < ${to}`;
      const { data } = await http.json(`${API}/literature?size=1&fields=control_number&q=${encodeURIComponent(q)}`, { conditional: false });
      if (data.hits.total >= CAP) {
        const mid = new Date((Date.parse(from) + Date.parse(to)) / 2).toISOString().slice(0, 10);
        if (mid <= from || mid >= to) throw new Error(`INSPIRE ${id} ${from}..${to} has ${data.hits.total} papers and can't be split`);
        return (await read(from, mid)) + (await read(mid, to));
      }
      return (await readQuery(http, q, { log, onPage })).read;
    };
    log?.(`inspire ${id}: ${await read(since, until)} papers read`);
  }
  return [...papers.values()];
}

/**
 * One author's recent papers (<= 10 authors), in a subset read: how many (the share's denominator), and the
 * affiliations on the most recent ones that carry one (newest first; Phase 16: stale profiles). One request.
 */
export async function recentOf(http, author, since) {
  const q = `authors.record.$ref:${author} and de >= ${since} and ac 1->${MAX_AUTHORS}`;
  const { data } = await http.json(`${API}/literature?size=10&sort=mostrecent&fields=control_number,earliest_date,authors.record,authors.affiliations.record,authors.affiliations.value&q=${encodeURIComponent(q)}`, { conditional: false });
  const latest = [];
  for (const h of data.hits.hits) {
    const ids = affIds((h.metadata.authors ?? []).find((x) => recid(x.record?.$ref) === String(author)));
    if (ids.length) latest.push({ date: (h.metadata.earliest_date ?? '').slice(0, 10), ids });
  }
  return { total: data.hits.total, latest: latest.slice(0, 2) };
}

/** Author records, 50 per request; only name, positions, urls and ids (never email addresses). */
export async function authorRecords(http, ids, { now = new Date(), log } = {}) {
  const out = new Map();
  for (let i = 0; i < ids.length; i += 50) {
    const chunk = ids.slice(i, i + 50);
    const { data } = await http.json(`${API}/authors?size=50&fields=${AUTHOR_FIELDS}&q=${encodeURIComponent(`control_number:(${chunk.join(' OR ')})`)}`, { conditional: false });
    for (const h of data.hits.hits) out.set(String(h.metadata.control_number), authorOf(h.metadata, now));
  }
  log?.(`inspire: ${out.size} author records read`);
  return out;
}

/** The reduced author record kept in the data branch. */
export function authorOf(m, now = new Date()) {
  const orcid = (m.ids ?? []).find((x) => x.schema === 'ORCID')?.value ?? null;
  return {
    name: m.name?.preferred_name ?? flipName(m.name?.value),
    positions: (m.positions ?? []).filter((p) => p.current).map((p) => ({ rank: p.rank ?? null, current: true, institution: p.institution ?? null, inst: recid(p.record?.$ref) })),
    // Ranks of past positions (Phase 16: an earlier POSTDOC lets a current position with no rank be listed).
    past: [...new Set((m.positions ?? []).filter((p) => !p.current && p.rank).map((p) => p.rank))],
    // Institution records of past positions (2026-12-05): a person's topic papers may give an institute their profile
    // names only in the past (moved back, or a stale profile); one it never names suggests a record mixing people.
    pastInst: [...new Set((m.positions ?? []).filter((p) => !p.current).map((p) => recid(p.record?.$ref)).filter(Boolean))],
    // The arXiv categories on the profile (Phase 16: at least one must be in the concept's fields).
    cats: [...new Set(m.arxiv_categories ?? [])],
    urls: (m.urls ?? []).map((u) => u.value).filter((u) => typeof u === 'string' && !u.includes('@')),
    orcid,
    at: now.toISOString().slice(0, 10),
    v: AUTHOR_VERSION,
  };
}
const flipName = (v) => (v && v.includes(',') ? v.split(',').map((x) => x.trim()).reverse().join(' ') : v ?? null);

const INST_TTL_DAYS = 90;
/**
 * Institution records: full name, country, INSPIRE's institution_type (Phase 16: "rank not recorded" is listed at a
 * University or Research Center only) and the parent record. 100 per request, cached for 90 days under their own key (the jobs adapter's
 * cache entries carry no type).
 */
export async function institutions(http, ids, cache, log, now = new Date()) {
  const out = new Map();
  const missing = [];
  for (const id of ids) {
    const c = await cache.get(`inspire-inst:v5:${id}`);
    if (c && Date.parse(now) - Date.parse(c.at) < INST_TTL_DAYS * 864e5) out.set(id, c); else missing.push(id);
  }
  for (let i = 0; i < missing.length; i += 100) {
    const chunk = missing.slice(i, i + 100);
    try {
      const { data } = await http.json(`${API}/institutions?size=100&fields=control_number,legacy_ICN,institution_hierarchy,institution_type,addresses.country_code,addresses.cities,related_records&q=${encodeURIComponent(`control_number:(${chunk.join(' OR ')})`)}`, { conditional: false });
      for (const h of data.hits?.hits ?? []) {
        const rec = institutionOf(h.metadata, now);
        out.set(String(h.metadata.control_number), rec);
        await cache.set(`inspire-inst:v5:${h.metadata.control_number}`, rec);
      }
    } catch (e) {
      log?.(`institution records unavailable (${e.message})`);
    }
  }
  if (missing.length) log?.(`looked up ${missing.length} institution records`);
  return out;
}
/** One INSPIRE institution record -> {name, country, type, city, parent}. */
export const institutionOf = (m, now = new Date()) => ({
  name: institutionName(m),
  // INSPIRE's short name ("Glasgow U."), shown when the record has no full one (nearly a third of them). Display only: as a
  // name to compare institutes by, it mismatches too often ("Natl. Taiwan U."); see displayInstitution.
  icn: m.legacy_ICN ?? null,
  country: m.addresses?.[0]?.country_code ?? null,
  type: m.institution_type?.[0] ?? null,
  // The city (2026-12-05): a record named only by an umbrella body ("University of California, Department of Physics")
  // is shown with it ("University of California, Santa Barbara"); see displayInstitution.
  city: m.addresses?.[0]?.cities?.[0] ?? null,
  // INSPIRE's curated parent link ("Cornell U., Phys. Dept." -> "Cornell U."): one institute, for stale profiles.
  parent: recid((m.related_records ?? []).find((r) => r.relation === 'parent')?.record?.$ref) ?? null,
  at: now.toISOString(),
});

/**
 * A position with no institution record link ("Princeton U." typed in): look the name up as an ICN; failing that, a
 * free-text institution search gives the country only. One or two requests per distinct name, cached.
 */
export async function institutionsByName(http, names, cache, log) {
  const out = new Map();
  for (const name of names) {
    const key = `inspire-inst-name:v3:${name}`;
    const hit = await cache.get(key);
    if (hit) { out.set(name, hit); continue; }
    const clean = name.replace(/"/g, '');
    const find = async (q) => (await http.json(`${API}/institutions?size=1&fields=control_number,institution_hierarchy,institution_type,addresses.country_code,addresses.cities&q=${encodeURIComponent(q)}`, { conditional: false })).data.hits?.hits?.[0]?.metadata;
    try {
      // The ICN first (exact, full name too); else a free-text search, of which only the country is taken.
      const icn = await find(`legacy_ICN:"${clean}"`);
      const text = icn ? null : await find(clean);
      // The type only from an exact ICN match: a free-text hit may be another institution.
      const rec = icn ? { name: (icn.institution_hierarchy ?? []).map((x) => x.name).filter(Boolean).reverse().join(', ') || name, country: icn.addresses?.[0]?.country_code ?? null, type: icn.institution_type?.[0] ?? null, city: icn.addresses?.[0]?.cities?.[0] ?? null }
        : { name, country: text?.addresses?.[0]?.country_code ?? null, type: null };
      await cache.set(key, rec);
      out.set(name, rec);
    } catch (e) {
      log?.(`institution "${name}" not looked up (${e.message})`);
    }
  }
  if (names.length) log?.(`looked up ${names.length} institutions by name`);
  return out;
}
