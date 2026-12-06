// Phase 15/17: OpenAlex for the fields INSPIRE covers poorly (condensed matter, statistical mechanics, cold atoms,
// mathematical physics). Data is CC0.
// The API key (repo secret OPENALEX_API_KEY) is read from the environment only inside the workflow and sent as the
// `api_key` parameter. It is never logged, never in an error message, never written to any file: every URL that is
// logged or put in an error goes through redact() first (tested). One request every 2 s, the project UA, robots.txt
// checked through crawler/lib/http.mjs. The cost OpenAlex reports for each call (meta.cost_usd) is added up.
import { UA } from '../lib/http.mjs';
import { MAX_AUTHORS } from './aggregate.mjs';

const API = 'https://api.openalex.org';
// OpenAlex subfields read whole, and the arXiv-style field each stands for in the concepts' field gates. Phase 17 adds
// Statistical and Nonlinear Physics (3109, statistical mechanics).
export const SUBFIELDS = { 3104: 'cond-mat', 2610: 'math-ph', 3109: 'cond-mat' };
// Topics read from Atomic, Molecular and Optics (3107) without the rest of it (368,000 works in 5 years, mostly
// photonics and quantum computing): cold atoms (Immanuel Bloch's work is here, not in condensed matter).
export const TOPICS = { T10425: 'quant-ph', T11414: 'quant-ph' }; // Cold Atom Physics and BEC; Quantum optics and atomic interactions
const WORK_SELECT = 'id,publication_date,title,abstract_inverted_index,authorships,primary_topic';
// works_count beside counts_by_year: the first year with works (counts_by_year now goes back to the first work; when a
// record gives only recent years, works beyond their sum mean earlier ones).
const AUTHOR_SELECT = 'id,display_name,orcid,last_known_institutions,counts_by_year,works_count';

/** Replace the key in a URL or message with ***. */
export const redact = (s, key = process.env.OPENALEX_API_KEY) => {
  let out = String(s).replace(/([?&]api_key=)[^&\s"']*/gi, '$1***');
  if (key) out = out.split(key).join('***');
  return out;
};

export class OpenAlex {
  constructor({ key = process.env.OPENALEX_API_KEY, http, log = () => {}, gapMs = 2000, fetchImpl = fetch } = {}) {
    if (!key) throw new Error('OPENALEX_API_KEY is not set');
    Object.defineProperty(this, 'key', { value: key, enumerable: false }); // not in JSON.stringify or util.inspect output
    Object.assign(this, { http, log: (m) => log(redact(m, key)), gapMs, fetchImpl, cost: 0, calls: 0, last: 0 });
  }

  async get(path, params) {
    const qs = new URLSearchParams(params);
    const shown = `${API}${path}?${qs}`;
    if (this.http && !(await this.http.isAllowed(shown))) throw new Error(`robots.txt disallows ${redact(shown, this.key)}`);
    qs.set('api_key', this.key);
    for (let attempt = 0; ; attempt++) {
      const wait = this.last + this.gapMs - Date.now();
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
      this.last = Date.now();
      this.calls++;
      let res;
      try {
        res = await this.fetchImpl(`${API}${path}?${qs}`, { headers: { 'user-agent': UA, accept: 'application/json' } });
      } catch (e) {
        if (attempt < 2) continue;
        throw new Error(redact(`OpenAlex ${shown}: ${e.message}`, this.key));
      }
      if ((res.status === 429 || res.status >= 500) && attempt < 3) { await new Promise((r) => setTimeout(r, 5000 * (attempt + 1))); continue; }
      if (!res.ok) throw new Error(redact(`OpenAlex ${res.status} for ${shown}`, this.key));
      const data = await res.json();
      this.cost += Number(data.meta?.cost_usd ?? 0);
      return data;
    }
  }

  /** Every work matching `filter`, by cursor (no 10,000 cap). */
  async *works(filter) {
    let cursor = '*';
    while (cursor) {
      const data = await this.get('/works', { filter, select: WORK_SELECT, per_page: '200', cursor });
      for (const w of data.results ?? []) yield w;
      cursor = data.meta?.next_cursor ?? null;
      if (!data.results?.length) break;
    }
  }

  /** Author records, 100 per call. */
  async authors(ids) {
    const out = new Map();
    for (let i = 0; i < ids.length; i += 100) {
      const chunk = ids.slice(i, i + 100);
      const data = await this.get('/authors', { filter: `openalex:${chunk.join('|')}`, select: AUTHOR_SELECT, per_page: '100' });
      for (const a of data.results ?? []) out.set(shortId(a.id), a);
      // A merged author answers under its new id: keep it under the id the works gave.
      for (const m of data.merged_ids ?? data.meta?.merged_ids ?? []) {
        const to = out.get(shortId(m.merge_into_id));
        if (to) out.set(shortId(m.id), to);
      }
    }
    return out;
  }
}

export const shortId = (u) => String(u ?? '').replace(/^https?:\/\/openalex\.org\//, '');

/** OpenAlex's abstract (an inverted index) back to text. */
export function abstractText(inv) {
  if (!inv) return '';
  const words = [];
  for (const [w, pos] of Object.entries(inv)) for (const i of pos) words[i] = w;
  return words.filter(Boolean).join(' ');
}

/** The arXiv-style field a work stands for: its primary topic (a topic read on its own) or its subfield. */
export function fieldOf(w) {
  const topic = shortId(w.primary_topic?.id);
  const sub = String(w.primary_topic?.subfield?.id ?? '').replace(/\D/g, '');
  return TOPICS[topic] ?? SUBFIELDS[sub] ?? null;
}

/** One OpenAlex work -> the reduced paper the aggregation needs. */
export function paperOf(w) {
  const field = fieldOf(w);
  const ships = w.authorships ?? [];
  return {
    id: `openalex:${shortId(w.id)}`,
    date: w.publication_date ?? '',
    cats: field ? [field] : [],
    primary: field, // the work's primary topic's field
    authors: [...new Set(ships.map((a) => shortId(a.author?.id)).filter(Boolean))],
    // Phase 17: who led it (a faculty signal): one of the last two authors, or a corresponding author. Decided
    // 2026-12-06: physics groups often put two PIs last, and OpenAlex marks few corresponding authors (Immanuel Bloch:
    // last on 1 of 23 cold-atom papers, corresponding on 1, one of the last two on 21).
    lead: [...new Set(ships.filter((a, i) => i >= ships.length - 2 || a.is_corresponding).map((a) => shortId(a.author?.id)).filter(Boolean))],
    title: w.title ?? '',
    abstract: abstractText(w.abstract_inverted_index),
    text: [w.title, abstractText(w.abstract_inverted_index)].filter(Boolean).join('. '),
  };
}

/**
 * The works filters: recent, <= 10 authors, in the subfields; and the same in the topics read on their own (OpenAlex
 * filters are ANDed, so these are two reads). A subset read adds the concepts' words.
 */
export function worksFilters({ since, until, words }) {
  const base = [`from_publication_date:${since}`, `authors_count:<${MAX_AUTHORS + 1}`];
  if (until) base.push(`to_publication_date:${until}`);
  if (words?.length) base.push(`title_and_abstract.search:${words.map((w) => w.replace(/[,|:]/g, ' ')).join('|')}`);
  return [
    [...base, `primary_topic.subfield.id:${Object.keys(SUBFIELDS).join('|')}`].join(','),
    [...base, `primary_topic.id:${Object.keys(TOPICS).join('|')}`].join(','),
  ];
}
/** The first filter alone (kept for callers that read the subfields only). */
export const worksFilter = (o) => worksFilters(o)[0];
