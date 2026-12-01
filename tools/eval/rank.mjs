// Phase 12: the ranking variants under evaluation, over a frozen snapshot of postings.json.
//   lex  v1 lexical: the site's own index and query code (search/), with no concepts (spelling variants stay: they are
//        tokenization, applied identically at build and query time)
//   con  v1 + concepts: exactly what the site ships
//   emb  embeddings: bge-small-en-v1.5 (quantized, transformers.js), cosine similarity of the query to each posting
//   site what the site ranks after Phase 12: literal hits first (query words in the concepts' fields, then member-only
//        hits, then query words outside the fields), then the "Related" section for a member term with almost no
//        postings (SYK -> quantum chaos), then general calls
//   hyb  reciprocal-rank fusion of con and emb
// con is the pre-Phase-12 ordering (literalFirst off, no related section), with the current concept file.
// site and hyb are reported, not pooled: their unjudged documents count as not relevant, so they are lower bounds.
// Every ranking includes expired postings (the snapshot is frozen; what matters is matching) and lists the
// general-calls section after the results, as the page shows it.
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildIndex, loadIndexConfig } from '../../search/build-index.mjs';
import { prepare, search } from '../../search/query.js';
import { rrf } from './metrics.mjs';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
// Snapshots, vectors and the model live outside git (the repo is public; postings carry advert text).
export const EVAL_DIR = process.env.EVAL_DIR ?? path.join(os.homedir(), '.cache', 'academic-jobs', 'eval');
export const MODEL = 'Xenova/bge-small-en-v1.5';
const QUERY_PREFIX = 'Represent this sentence for searching relevant passages: ';
export const DEPTH = 50;

/** The frozen snapshot named in eval/snapshot.json, checked against its hash. */
export async function loadSnapshot() {
  const meta = JSON.parse(await readFile(path.join(ROOT, 'eval/snapshot.json'), 'utf8'));
  const file = path.join(EVAL_DIR, meta.file);
  let raw;
  try { raw = await readFile(file); } catch {
    throw new Error(`snapshot ${file} not found: run node tools/eval/snapshot.mjs (or set EVAL_DIR)`);
  }
  const sha = createHash('sha256').update(raw).digest('hex');
  if (sha !== meta.sha256) throw new Error(`snapshot ${file} does not match eval/snapshot.json (sha256 ${sha.slice(0, 12)} vs ${meta.sha256.slice(0, 12)})`);
  const { postings } = JSON.parse(raw);
  return { meta, postings, byId: new Map(postings.map((p) => [p.id, p])) };
}

/** lex and con rankers (the site's code), for one snapshot. */
export async function lexicalRankers(postings, today) {
  const cfg = await loadIndexConfig();
  const built = `${today}T00:00:00Z`;
  const engines = {
    lex: prepare(JSON.parse(JSON.stringify(buildIndex(postings, { ...cfg, concepts: {}, built })))),
    con: prepare(JSON.parse(JSON.stringify(buildIndex(postings, { ...cfg, built })))),
  };
  const rank = (engine, q, site = false) => {
    const r = search(engine, q, { includeExpired: true, today, literalFirst: site, related: site });
    const ids = [...r.results, ...(r.related?.results ?? []), ...(r.general?.results ?? [])].map((x) => x.doc.id);
    return [...new Set(ids)].slice(0, DEPTH);
  };
  return { lex: (q) => rank(engines.lex, q), con: (q) => rank(engines.con, q), site: (q) => rank(engines.con, q, true) };
}

/** What a posting's embedding is computed from: its title, place, subject and the start of its text. */
export function embedText(p) {
  const text = [p.title, p.subject, p.institution, (p.fields ?? []).join(' '), p.body, p.pdfText].filter(Boolean).join('. ');
  return text.replace(/\s+/g, ' ').slice(0, 2000); // the model reads 512 tokens; this is a little more than that
}

async function extractor() {
  let mod;
  try { mod = await import('@huggingface/transformers'); } catch {
    throw new Error('transformers.js is not installed: npm install --prefix tools/eval');
  }
  mod.env.cacheDir = path.join(EVAL_DIR, 'models');
  return mod.pipeline('feature-extraction', MODEL, { dtype: 'q8' });
}

/** emb ranker: document vectors cached per snapshot and model. */
export async function embeddingRanker(postings, sha, { log = () => {} } = {}) {
  const fe = await extractor();
  const embed = async (texts) => (await fe(texts, { pooling: 'cls', normalize: true })).tolist();
  const file = path.join(EVAL_DIR, `vectors-${sha.slice(0, 12)}-${MODEL.split('/').pop()}.json`);
  let vecs;
  try { vecs = JSON.parse(await readFile(file, 'utf8')); } catch { vecs = null; }
  if (!vecs || vecs.ids.length !== postings.length) {
    const t0 = Date.now();
    const ids = postings.map((p) => p.id), out = [];
    for (let i = 0; i < postings.length; i += 32) {
      out.push(...(await embed(postings.slice(i, i + 32).map(embedText))).map((v) => v.map((x) => Math.round(x * 1e5) / 1e5)));
      if (i % 640 === 0) log(`embedded ${i + 32 > postings.length ? postings.length : i + 32}/${postings.length}`);
    }
    vecs = { model: MODEL, ids, vectors: out };
    await mkdir(EVAL_DIR, { recursive: true });
    await writeFile(file, JSON.stringify(vecs));
    log(`embedded ${postings.length} postings in ${((Date.now() - t0) / 1000).toFixed(0)} s`);
  }
  return async (q) => {
    const [qv] = await embed([QUERY_PREFIX + q]);
    const scored = vecs.vectors.map((v, i) => { let s = 0; for (let j = 0; j < v.length; j++) s += v[j] * qv[j]; return [vecs.ids[i], s]; });
    return scored.sort((a, b) => b[1] - a[1]).slice(0, DEPTH).map(([id]) => id);
  };
}

/** Every variant's top-50 for each query: { lex, con, emb, hyb } -> query id -> ids. */
export async function runAll(queries, snap, { log = () => {}, embeddings = true } = {}) {
  const today = snap.meta.built.slice(0, 10);
  const lexical = await lexicalRankers(snap.postings, today);
  const emb = embeddings ? await embeddingRanker(snap.postings, snap.meta.sha256, { log }) : null;
  const runs = { lex: {}, con: {}, site: {}, emb: {}, hyb: {} };
  for (const q of queries) {
    runs.lex[q.id] = lexical.lex(q.query);
    runs.con[q.id] = lexical.con(q.query);
    runs.site[q.id] = lexical.site(q.query);
    if (emb) {
      runs.emb[q.id] = await emb(q.query);
      runs.hyb[q.id] = rrf([runs.con[q.id], runs.emb[q.id]]).slice(0, DEPTH);
    }
  }
  if (!emb) { delete runs.emb; delete runs.hyb; }
  return runs;
}
