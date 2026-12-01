// Build the public search index from .out/postings.json.
//
// What ships (and what doesn't): display records carry title, institution, dates, categories,
// fields, sources, URL and a <=240-char snippet. The ad text itself is NOT shipped: it is
// represented only by an inverted index of stemmed terms with per-field weights and no word
// positions, so the text cannot be reconstructed from it.
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { tokenize, buildVariants } from './tokenize.js';
import { compileConcepts, makePhraseMatcher, phraseList, isPhysicsField } from './concepts.js';
import { makeApproachTagger, APPROACH_SHORT } from './approach.mjs';
import { loadYaml } from '../crawler/lib/config.mjs';
import { stripEmails } from '../crawler/lib/text.mjs';
import { isExpired } from './query.js';
import { makeRegionMapper } from './regions.js';

// Field weights (BM25F-style: weighted term frequency).
// pdf: text of the PDF advert (Indian institutes), indexed but never shipped; a hit there shows
// "in PDF advert".
// ocr: OCR text of a scanned PDF advert (crawler/lib/ocr.mjs): the PDF's bit, at half its weight (misreads), never shipped.
export const FIELDS = { title: { bit: 1, w: 3 }, meta: { bit: 2, w: 2 }, body: { bit: 4, w: 1 }, pdf: { bit: 8, w: 0.7 }, ocr: { bit: 8, w: 0.35 } };
// The PDF and OCR fields ship in a second file (data/index-pdf.json, loaded after the page is usable): see splitIndex.
export const DEFERRED_FIELDS = ['pdf', 'ocr'];
// Bits above the field bits record which surface forms of a term a document used (see `forms`).
export const FORM_SHIFT = 4;
const MAX_FORMS = 7;
const BODY_TERMS_MAX = 150; // per document, by tf-idf; title, meta and concept terms are always kept
// A posting "names no topic" when its title hits no concept and its text hits none, or so many
// that it is an umbrella call (ICTS, Perimeter: "astrophysics, condensed matter, string theory, ...").
const UMBRELLA_CONCEPTS = 4;

const SHORT_CAT = { phd: 'phd', postdoc: 'pd', faculty: 'fac', fellowship: 'fel', other: 'oth' };
const SHORT_CONF = { high: 'h', medium: 'm', low: 'l' };

/**
 * @param {object[]} postings
 * @param {object} [o]
 * @param {object} [o.variants]  {stem: canonicalStem} from buildVariants
 * @param {object} [o.concepts]  the YAML `concepts:` map
 * @param {object} [o.approach]  config/approach.yaml
 */
export function buildIndex(postings, { variants = {}, concepts = {}, approach = {}, regions = {}, built = new Date().toISOString(), deferFields = DEFERRED_FIELDS } = {}) {
  const regionOf = makeRegionMapper(regions);
  const PDF_FIELDS = new Set(deferFields);
  const compiled = compileConcepts(concepts, variants);
  const phrases = makePhraseMatcher(phraseList(compiled));
  // concept key -> concept ids, for "which concepts does this posting mention"
  const keyConcepts = new Map();
  for (const [id, c] of Object.entries(compiled)) {
    for (const e of [...c.query, ...c.members]) keyConcepts.set(e.key, [...(keyConcepts.get(e.key) ?? []), id]);
  }
  const approachOf = makeApproachTagger(approach);

  const docs = [];
  const perDoc = [];   // [Map term -> {cw, pw, cmask, pmask, cforms:Set, pforms:Set}] (core fields / PDF+OCR)
  const df = new Map();
  const formCount = new Map(); // term -> Map(form -> docs)
  const plainTerms = new Set(); // terms seen at least once as a plain word, not only as a joined compound
  for (const p of postings) {
    const fields = {
      // Other sources' titles for the same advert (shown as "Also listed as") are title text too.
      title: [p.title, ...(p.altTitles ?? [])].join(' \n '),
      meta: [p.institution, p.institutionSource, p.institutionAlt, p.subject, p.city, p.region, (p.fields || []).join(' ')].filter(Boolean).join(' \n '),
      body: p.body,
      pdf: p.pdfText ?? '',
      ocr: p.ocrText ?? '',
    };
    const terms = new Map();
    const hitConcepts = { title: new Set(), meta: new Set(), body: new Set(), pdf: new Set(), ocr: new Set() };
    let len = 0, pdfLen = 0;
    for (const [name, text] of Object.entries(fields)) {
      const f = FIELDS[name];
      const pdf = PDF_FIELDS.has(name);
      const toks = tokenize(text, { variants });
      for (const t of [...toks, ...phrases(toks)]) {
        const e = terms.get(t.term) ?? { cw: 0, pw: 0, cmask: 0, pmask: 0, cforms: new Set(), pforms: new Set() };
        if (pdf) { e.pw += f.w; e.pmask |= f.bit; e.pforms.add(t.form); } else { e.cw += f.w; e.cmask |= f.bit; e.cforms.add(t.form); }
        terms.set(t.term, e);
        if (!t.phrase) { if (pdf) pdfLen += f.w; else len += f.w; }
        if (!t.joined && !t.phrase) plainTerms.add(t.term);
        for (const id of keyConcepts.get(t.term) ?? []) hitConcepts[name].add(id);
      }
    }
    // Field tags ("math-ph") are in meta for matching, but they are not the posting naming a topic:
    // a PhD admissions call tagged with every physics subfield is still a general call.
    const tagText = (p.fields || []).join(' ');
    if (tagText) {
      const own = new Set();
      const metaOwn = [p.institution, p.institutionSource, p.institutionAlt, p.subject, p.city, p.region].filter(Boolean).join(' \n ');
      const toks = tokenize(metaOwn, { variants });
      for (const t of [...toks, ...phrases(toks)]) for (const id of keyConcepts.get(t.term) ?? []) own.add(id);
      hitConcepts.meta = own;
    }
    perDoc.push(terms);
    for (const [t, e] of terms) {
      e.wtf = e.cw + e.pw;
      e.mask = e.cmask | e.pmask;
      e.forms = new Set([...e.cforms, ...e.pforms]);
      df.set(t, (df.get(t) ?? 0) + 1);
      const fc = formCount.get(t) ?? new Map();
      for (const form of e.forms) fc.set(form, (fc.get(form) ?? 0) + 1);
      formCount.set(t, fc);
    }
    const bodyConcepts = new Set([...hitConcepts.meta, ...hitConcepts.body, ...hitConcepts.pdf, ...hitConcepts.ocr]);
    const general = hitConcepts.title.size === 0 && (bodyConcepts.size === 0 || bodyConcepts.size >= UMBRELLA_CONCEPTS);
    docs.push({ p, len: len + pdfLen, coreLen: len, pdfLen, general, approach: approachOf({ title: p.title ?? '', body: p.body ?? '', unit: p.institution ?? '' }) });
  }

  // Surface forms: only for terms written in more than one way; the most common first.
  const forms = {};
  const formIndex = new Map(); // term -> Map(form -> bit index)
  for (const [t, fc] of formCount) {
    if (fc.size < 2) continue;
    const list = [...fc].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, MAX_FORMS).map(([f]) => f);
    forms[t] = list;
    formIndex.set(t, new Map(list.map((f, i) => [f, i])));
  }

  // Prune body-only terms to the top N by tf-idf per document. Concept keys always stay.
  const N = postings.length;
  const idf = (t) => Math.log(1 + (N - df.get(t) + 0.5) / (df.get(t) + 0.5));
  for (const terms of perDoc) {
    const textOnly = FIELDS.body.bit | FIELDS.pdf.bit;
    const bodyOnly = [...terms].filter(([t, e]) => (e.mask & ~textOnly) === 0 && !keyConcepts.has(t));
    if (bodyOnly.length <= BODY_TERMS_MAX) continue;
    bodyOnly.sort((a, b) => b[1].wtf * idf(b[0]) - a[1].wtf * idf(a[0]));
    for (const [t] of bodyOnly.slice(BODY_TERMS_MAX)) terms.delete(t);
  }

  // Documents in shipping order: open postings first, then the ones hidden by default (expired or removed from every
  // source as of the build), so the first file can hold exactly the open ones (see `split` below).
  const records = docs.map((d) => displayRecord(d, built, regionOf));
  const builtDay = built.slice(0, 10);
  const order = [...docs.keys()].sort((a, b) => Number(isExpired(records[a], builtDay)) - Number(isExpired(records[b], builtDay)) || a - b);
  const L = order.filter((i) => !isExpired(records[i], builtDay)).length;

  // Inverted index: term -> flat [docDelta, wtf, mask, docDelta, wtf, mask, ...]. Built three ways: the full index; the
  // first file's part (open postings, title/meta/body); and the deferred part (open postings' PDF/OCR terms, and every
  // term of the hidden postings), so that merging the two parts gives the full index exactly.
  const inv = { full: new Map(), core: new Map(), pdf: new Map() };
  const push = (m, t, i, wtf, mask) => {
    if (!m.has(t)) m.set(t, { last: 0, list: [] });
    const x = m.get(t);
    x.list.push(i - x.last, wtf, mask);
    x.last = i;
  };
  order.forEach((orig, k) => {
    for (const [t, e] of perDoc[orig]) {
      const fi = formIndex.get(t);
      const formBits = (set) => { let b = 0; if (fi) for (const form of set) if (fi.has(form)) b |= 1 << (FORM_SHIFT + fi.get(form)); return b; };
      const cm = e.cmask | formBits(e.cforms), pm = e.pmask | formBits(e.pforms);
      push(inv.full, t, k, e.wtf, cm | pm);
      if (k < L) {
        if (e.cw) push(inv.core, t, k, e.cw, cm);
        if (e.pw) push(inv.pdf, t, k, e.pw, pm);
      } else {
        push(inv.pdf, t, k, e.wtf, cm | pm);
      }
    }
  });
  const flat = (m) => { const o = {}; for (const t of [...m.keys()].sort()) o[t] = m.get(t).list; return o; };
  const index = flat(inv.full);
  const shippedForms = {};
  for (const t of Object.keys(forms)) if (index[t]) shippedForms[t] = forms[t];

  const totalLen = docs.reduce((a, d) => a + d.len, 0);
  const idx = {
    v: 3,
    built,
    n: N,
    avgLen: N ? totalLen / N : 0,
    variants,
    concepts: compiled,
    forms: shippedForms,
    docs: order.map((i) => records[i]),
    index,
  };
  // The split for shipping. First file (data/index.json): the open postings (cards and title/meta/body terms), which
  // answer every default search completely. Deferred file (data/index-pdf.json): the open postings' PDF/OCR terms and
  // added lengths, plus the hidden postings (expired, removed) with all their terms. mergePdfIndex (search/query.js)
  // puts them back together in the browser; the result equals `idx` (tested).
  // The first file carries the whole collection's statistics (document count, lengths, average length, and each
  // term's document frequency where the hidden postings or PDF-only hits change it), so a posting scores the same
  // before and after the deferred file arrives, apart from its PDF/OCR terms: no reshuffle when it lands.
  const coreIndex = flat(inv.core), pdfIndex = flat(inv.pdf);
  const live = order.slice(0, L);
  const fullDf = {};
  for (const [t, list] of Object.entries(index)) if (coreIndex[t] && list.length !== coreIndex[t].length) fullDf[t] = list.length / 3;
  Object.defineProperty(idx, 'split', {
    value: {
      core: { ...idx, df: fullDf, docs: live.map((i) => records[i]), index: coreIndex,
        forms: Object.fromEntries(Object.entries(shippedForms).filter(([t]) => coreIndex[t])), pdf: 'data/index-pdf.json' },
      pdf: { v: 3, built, lenAdd: [], docs: order.slice(L).map((i) => records[i]), index: pdfIndex,
        forms: Object.fromEntries(Object.entries(shippedForms).filter(([t]) => !coreIndex[t])) },
    },
    enumerable: false,
  });
  // The most common surface form of every term, for the variant review (not shipped).
  const topForm = new Map();
  for (const [t, fc] of formCount) topForm.set(t, [...fc].sort((a, b) => b[1] - a[1])[0][0]);
  Object.defineProperty(idx, 'topForm', { value: topForm, enumerable: false });
  Object.defineProperty(idx, 'plainTerms', { value: plainTerms, enumerable: false });
  return idx;
}

/**
 * Candidate variant pairs for review: index terms that share a prefix of 6+ characters but stem
 * differently (postdoc / postdoctor). Physics vocabulary (both terms mostly in physics postings)
 * comes first, then pairs where one stem is a prefix of the other, then the rest.
 * @returns {Array<{a, b, dfA, dfB, prefix: boolean, physics: boolean}>} a, b: most common surface forms
 */
export function variantCandidates(idx, { rejected = [], minDf = 2, limit = 400, physicsShare = 0.75 } = {}) {
  const dfOf = (t) => idx.index[t].length / 3;
  const isPhys = idx.docs.map((d) => (d.f ?? []).some(isPhysicsField));
  const share = (t) => {
    const l = idx.index[t];
    let d = 0, n = 0;
    for (let j = 0; j < l.length; j += 3) { d += l[j]; if (isPhys[d]) n++; }
    return n / (l.length / 3);
  };
  const surface = (t) => idx.topForm?.get(t) ?? idx.forms[t]?.[0] ?? t;
  const reject = new Set(rejected.map((pair) => pair.map((w) => w.toLowerCase()).sort().join(' ')));
  const terms = Object.keys(idx.index).filter((t) => /^[a-z]{6,}$/.test(t) && dfOf(t) >= minDf && (!idx.plainTerms || idx.plainTerms.has(t)));
  const byPrefix = new Map();
  for (const t of terms) {
    const k = t.slice(0, 6);
    if (!byPrefix.has(k)) byPrefix.set(k, []);
    byPrefix.get(k).push(t);
  }
  const out = [];
  for (const group of byPrefix.values()) {
    for (let i = 0; i < group.length; i++) {
      for (let j = i + 1; j < group.length; j++) {
        const [x, y] = group[i].length <= group[j].length ? [group[i], group[j]] : [group[j], group[i]];
        const a = surface(x), b = surface(y);
        if (a === b || reject.has([a, b].sort().join(' '))) continue;
        out.push({ a, b, dfA: dfOf(x), dfB: dfOf(y), prefix: y.startsWith(x), physics: Math.min(share(x), share(y)) >= physicsShare });
      }
    }
  }
  out.sort((p, q) => (q.physics - p.physics) || (q.prefix - p.prefix) || (Math.min(q.dfA, q.dfB) - Math.min(p.dfA, p.dfB)) || p.a.localeCompare(q.a));
  return out.slice(0, limit);
}

export function variantCandidatesYaml(cands, built) {
  const line = (c) => `  - [${c.a}, ${c.b}]${' '.repeat(Math.max(1, 34 - c.a.length - c.b.length))}# ${c.dfA} / ${c.dfB} postings`;
  return [
    `# Variant candidates from the build of ${built}.`,
    '# Index terms that share a 6+ letter prefix but stem differently. To approve a pair, move it into',
    '# `variants:` in concepts/physics.yaml (merge with an existing group if it has one); to reject it,',
    '# move it into `notVariants:` so it is not suggested again.',
    `physics:  # both words mostly in physics postings`,
    ...cands.filter((c) => c.physics).map(line),
    'prefix:   # one stem is a prefix of the other',
    ...cands.filter((c) => !c.physics && c.prefix).map(line),
    'shared:   # only a shared prefix: often unrelated words',
    ...cands.filter((c) => !c.physics && !c.prefix).map(line),
    '',
  ].join('\n');
}

function displayRecord({ p, len, general, approach }, built, regionOf = () => []) {
  const rn = regionOf(p);
  const r = {
    id: p.id,
    t: p.title,
    at: p.altTitles?.length ? p.altTitles : undefined,
    i: p.institution || undefined,
    c: p.country || undefined,
    rg: p.region || undefined,
    rn: rn.length ? rn : undefined, // region filter keys (search/regions.js)
    cat: p.categories.map((c) => `${SHORT_CAT[c.category]}:${SHORT_CONF[c.confidence]}`),
    f: p.fields?.length ? p.fields : undefined,
    p: p.posted || undefined,
    d: p.deadline || undefined,
    fs: p.firstSeen?.slice(0, 10),
    u: p.url,
    s: p.sources.map((s) => s.name),
    su: p.sources.length > 1 ? p.sources.map((s) => s.url) : undefined,
    sn: p.snippet || undefined,
    len,
  };
  if (approach.length) r.ap = approach.map((a) => `${APPROACH_SHORT[a.approach]}:${SHORT_CONF[a.confidence]}`);
  if (general) r.gen = 1;
  if (p.gone) {
    r.g = p.gone.slice(0, 10);
    // Off an institute's list page but its deadline is still ahead: stays visible until then.
    if (p.goneSoft && p.deadline && p.deadline >= built.slice(0, 10)) r.ol = 1;
  }
  if (p.rolling) r.roll = 1;
  if (p.rolling && p.reviewFrom) r.rv = p.reviewFrom;
  if (p.rolling && p.until) r.un = p.until;           // a soft board deadline: listed (open) until
  if (p.closed) r.cl = p.closed.from === 'pdf' ? 'l' : 'm'; // the advert says applications are closed
  // A restricted drive: confidence, and 'f' when it is for foreign nationals (else reserved categories).
  if (p.restricted) r.rs = `${SHORT_CONF[p.restricted.confidence]}${p.restricted.to === 'foreign' ? 'f' : ''}`;
  if (p.pdfUrls?.length) r.pdf = p.pdfUrls[0];
  // How the deadline was found, when not from the list/source: kind (w = walk-in, r = relative)
  // and confidence (m/l), and where (page or PDF).
  const di = p.deadlineInfo;
  if (p.deadline && di && di.confidence !== 'high') {
    r.dc = SHORT_CONF[di.confidence];
    r.df = di.from === 'ocr' ? 'ocr' : di.from === 'pdf' ? 'pdf' : 'page';
  }
  if (p.deadline && di?.kind === 'walk-in') r.dk = 'w';
  if (p.deadline && di?.kind === 'relative') r.dk = 'r';
  // Advert facts, each [value, confidence]; age is a list of limits.
  const fx = {};
  for (const [k, short] of [['advt', 'a'], ['pi', 'pi'], ['project', 'pj'], ['funding', 'fu'], ['age', 'ag'], ['ageRelax', 'ar']]) {
    const f = p.facts?.[k];
    if (f) fx[short] = [f.value, SHORT_CONF[f.confidence]];
  }
  if (Object.keys(fx).length) r.fx = fx;
  // Corrigenda/addenda folded into the advert: [title, url], the newest three (titles are list data; no addresses).
  if (p.corrigenda?.length) r.cg = p.corrigenda.slice(-3).map((c) => [stripEmails(c.title).slice(0, 160), c.url ?? null]);
  // 1: a scanned PDF advert; 2: its text was read by OCR (matches in it are "in scanned PDF (OCR)").
  if (p.pdfInfo?.some((i) => i.imageOnly)) r.scan = p.ocrText ? 2 : 1;
  return r;
}

export async function loadVariants() {
  const c = await loadYaml('concepts/physics.yaml');
  return buildVariants(c?.variants ?? []);
}

/** Everything buildIndex needs from the repo's YAML files. */
export async function loadIndexConfig() {
  const [c, approach, rg] = await Promise.all([loadYaml('concepts/physics.yaml'), loadYaml('config/approach.yaml'), loadYaml('config/regions.yaml')]);
  return { variants: buildVariants(c?.variants ?? []), concepts: c?.concepts ?? {}, approach: approach ?? {}, regions: rg?.regions ?? {}, notVariants: c?.notVariants ?? [] };
}

// CLI: node search/build-index.mjs [in=.out/postings.json] [out=.out/index.json]
if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const inFile = process.argv[2] ?? '.out/postings.json';
  const outFile = process.argv[3] ?? '.out/index.json';
  const { built, postings } = JSON.parse(await readFile(inFile, 'utf8'));
  const idx = buildIndex(postings, { ...(await loadIndexConfig()), built });
  await mkdir(path.dirname(outFile), { recursive: true });
  const json = JSON.stringify(idx);
  await writeFile(outFile, json);
  console.error(`${idx.n} docs, ${Object.keys(idx.index).length} terms, ${(json.length / 1e6).toFixed(2)} MB -> ${outFile}`);
}
