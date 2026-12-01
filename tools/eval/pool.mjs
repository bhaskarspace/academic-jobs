#!/usr/bin/env node
// Phase 12: pool the postings to label. For each query in eval/queries.yaml, the top POOL_DEPTH of v1 lexical,
// v1 + concepts and embeddings, without duplicates; plus a small sample for the theory/computational/experimental check.
// Writes eval/pool.json (posting IDs only, no advert text). Labels of a query whose text changed move to `stale`.
//   node tools/eval/pool.mjs [--no-embeddings]
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import YAML from 'yaml';
import { makeApproachTagger } from '../../search/approach.mjs';
import { isPhysicsField } from '../../search/concepts.js';
import { loadYaml } from '../../crawler/lib/config.mjs';
import { pool } from './metrics.mjs';
import { ROOT, loadSnapshot, runAll } from './rank.mjs';

export const POOL_DEPTH = 15;
// Theory/computational/experimental check (Phase 2 tag): postings the tagger marks with each tag, and untagged ones.
const APPROACH_SAMPLE = { theory: 8, computational: 6, experimental: 6, none: 6 };

export async function loadQueries() {
  const { queries, label } = YAML.parse(await readFile(path.join(ROOT, 'eval/queries.yaml'), 'utf8'));
  const ids = new Set();
  for (const q of queries) {
    if (!q.id || !q.query) throw new Error(`eval/queries.yaml: every query needs an id and a query (${JSON.stringify(q)})`);
    if (ids.has(q.id)) throw new Error(`eval/queries.yaml: duplicate id ${q.id}`);
    ids.add(q.id);
  }
  for (const id of label ?? []) if (!ids.has(id)) throw new Error(`eval/queries.yaml: label: names unknown query ${id}`);
  return queries;
}

/** The queries the labelling page shows, in the order of `label:` (all of them when it is absent). */
export async function labelQueries() {
  const queries = await loadQueries();
  const { label } = YAML.parse(await readFile(path.join(ROOT, 'eval/queries.yaml'), 'utf8'));
  return label ? label.map((id) => queries.find((q) => q.id === id)) : queries;
}

export async function readJson(rel, fallback) {
  try { return JSON.parse(await readFile(path.join(ROOT, rel), 'utf8')); } catch { return fallback; }
}
export const writeJson = (rel, v) => writeFile(path.join(ROOT, rel), `${JSON.stringify(v, null, 1)}\n`);

// A seeded shuffle (mulberry32), so the sample is the same for a given snapshot.
function seeded(seedHex) {
  let a = parseInt(seedHex.slice(0, 8), 16) >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

export async function approachSample(postings, sha) {
  const tagger = makeApproachTagger(await loadYaml('config/approach.yaml'));
  const rand = seeded(sha);
  const physics = postings.filter((p) => (p.fields ?? []).some(isPhysicsField) || (p.fields ?? []).includes('physics'));
  const shuffled = physics.map((p) => [rand(), p]).sort((a, b) => a[0] - b[0]).map(([, p]) => p);
  const chosen = new Set();
  for (const [tag, n] of Object.entries(APPROACH_SAMPLE)) {
    let k = 0;
    for (const p of shuffled) {
      if (k >= n) break;
      if (chosen.has(p.id)) continue;
      const tags = tagger({ title: p.title ?? '', body: p.body ?? '', unit: p.institution ?? '' }).map((t) => t.approach);
      if (tag === 'none' ? tags.length === 0 : tags.includes(tag)) { chosen.add(p.id); k++; }
    }
  }
  return [...chosen];
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const snap = await loadSnapshot();
  const queries = await loadQueries();
  const embeddings = !process.argv.includes('--no-embeddings');
  const runs = await runAll(queries, snap, { embeddings, log: (m) => console.error(m) });
  const out = { snapshot: snap.meta.sha256, depth: POOL_DEPTH, variants: ['lex', 'con', 'emb'].filter((v) => runs[v]), queries: {}, approach: [] };
  for (const q of queries) {
    out.queries[q.id] = { query: q.query, ids: pool(['lex', 'con', 'emb'].filter((v) => runs[v]).map((v) => runs[v][q.id]), POOL_DEPTH) };
  }
  out.approach = await approachSample(snap.postings, snap.meta.sha256);
  await writeJson('eval/pool.json', out);

  // Labels follow their query: a reworded query's labels no longer apply.
  const j = await readJson('eval/judgements.json', { snapshot: snap.meta.sha256, queries: {}, approach: {}, stale: {} });
  if (j.snapshot !== snap.meta.sha256) console.error(`warning: eval/judgements.json was labelled on snapshot ${String(j.snapshot).slice(0, 12)}`);
  for (const q of queries) {
    const had = j.queries[q.id];
    if (had && had.query !== q.query) { j.stale[`${q.id}@${had.query}`] = had; delete j.queries[q.id]; console.error(`query ${q.id} changed: its labels moved to stale`); }
  }
  await writeJson('eval/judgements.json', j);
  const n = Object.values(out.queries).reduce((a, q) => a + q.ids.length, 0);
  const todo = Object.entries(out.queries).reduce((a, [id, q]) => a + q.ids.filter((x) => j.queries[id]?.labels?.[x] == null).length, 0)
    + out.approach.filter((x) => j.approach[x] == null).length;
  console.log(`${queries.length} queries, ${n} pooled postings (${(n / queries.length).toFixed(1)} a query), ${out.approach.length} for the approach check; ${todo} still to label`);
}
