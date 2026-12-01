#!/usr/bin/env node
// Phase 12: the evaluation report. Ranks every labelled query with each variant over the frozen snapshot, scores them
// against eval/judgements.json and applies the go/no-go bar from PLAN.md. Writes eval/report.md (numbers and query
// strings only, no advert text) and prints it.
//   node tools/eval/report.mjs [--no-embeddings]
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { makeApproachTagger } from '../../search/approach.mjs';
import { loadYaml } from '../../crawler/lib/config.mjs';
import { ndcgAt, precisionAt, recallAt, summarize, verdict } from './metrics.mjs';
import { ROOT, MODEL, loadSnapshot, runAll } from './rank.mjs';
import { loadQueries, readJson, POOL_DEPTH } from './pool.mjs';

const NAMES = { lex: 'v1 lexical', con: 'v1 + concepts', emb: 'embeddings (bge-small)', hyb: 'hybrid: RRF(concepts, embeddings)*' };
const pct = (x) => (x == null ? '–' : (x * 100).toFixed(1));

const snap = await loadSnapshot();
const queries = await loadQueries();
const j = await readJson('eval/judgements.json', { queries: {}, approach: {} });
const judged = {};
for (const q of queries) {
  const l = j.queries?.[q.id];
  if (l?.query === q.query && Object.keys(l.labels ?? {}).length) judged[q.id] = l.labels;
}
const embeddings = !process.argv.includes('--no-embeddings');
const runs = await runAll(queries.filter((q) => judged[q.id]), snap, { embeddings, log: (m) => console.error(m) });
const sum = summarize(runs, judged);
const v = verdict(sum, { base: 'con', candidate: 'emb' });
const vh = runs.hyb ? verdict(sum, { base: 'con', candidate: 'hyb' }) : null;

const lines = [];
lines.push('# Phase 12 evaluation report', '');
lines.push(`Snapshot ${snap.meta.file.replace(/\.json$/, '')} (${snap.meta.postings} postings, built ${snap.meta.built}); ${Object.keys(judged).length} of ${queries.length} queries labelled; pool: top ${POOL_DEPTH} of v1 lexical, v1 + concepts and embeddings.`, '');
lines.push('Relevant = graded 2 for P@10 and recall@50 (lenient columns count "partly" too); nDCG@10 uses gains 3/1/0. Recall@50 is pooled: relevant postings found by any variant in its top 15.', '');
lines.push('| Variant | P@10 | P@10 lenient | nDCG@10 | recall@50 | recall@50 lenient |', '|---|---:|---:|---:|---:|---:|');
for (const [k, s] of Object.entries(sum)) lines.push(`| ${NAMES[k]} | ${pct(s.p10)} | ${pct(s.p10Lenient)} | ${pct(s.ndcg10)} | ${pct(s.recall50)} | ${pct(s.recall50Lenient)} |`);
if (runs.hyb) lines.push('', '\\* not in the pool: its unjudged postings count as not relevant, so its numbers are a lower bound.');
lines.push('', '## Go / no-go', '');
lines.push(`Bar (PLAN.md, Matching): ship embeddings only if recall@50 is at least 10 points above v1 + concepts, enough to justify the ~25 MB model download (${MODEL}, q8: about 34 MB).`, '');
lines.push(`- Embeddings: ${v.reason} → **${v.go ? 'GO' : 'NO-GO'}**`);
if (vh) lines.push(`- Hybrid (lower bound): ${vh.reason} → ${vh.go ? 'clears the bar' : 'does not clear the bar'}`);

lines.push('', '## Per query', '', '| Query | relevant (partly) | P@10 lex / con / emb | recall@50 lex / con / emb |', '|---|---:|---|---|');
for (const q of queries.filter((x) => judged[x.id])) {
  const l = judged[q.id];
  const rel = Object.values(l).filter((g) => g === 2).length, part = Object.values(l).filter((g) => g === 1).length;
  const cell = (f) => ['lex', 'con', 'emb'].filter((k) => runs[k]).map((k) => pct(f(runs[k][q.id], l))).join(' / ');
  lines.push(`| ${q.query}${q.narrow ? ' (narrow)' : ''} | ${rel} (${part}) | ${cell((r, x) => precisionAt(r, x, 10, 2))} | ${cell((r, x) => recallAt(r, x, 50, 2))} |`);
}
// Narrow queries: how many postings graded "not" each variant puts in its top 10.
const narrow = queries.filter((q) => q.narrow && judged[q.id]);
if (narrow.length) {
  lines.push('', '## Narrow queries: off-topic postings in the top 10', '', '| Query | lex | con | emb |', '|---|---:|---:|---:|');
  for (const q of narrow) {
    const off = (k) => (runs[k] ? runs[k][q.id].slice(0, 10).filter((id) => judged[q.id][id] === 0).length : '–');
    lines.push(`| ${q.query} | ${off('lex')} | ${off('con')} | ${off('emb')} |`);
  }
}

// Theory / computational / experimental tag (Phase 2), against the labels.
const tagger = makeApproachTagger(await loadYaml('config/approach.yaml'));
const al = Object.entries(j.approach ?? {});
if (al.length) {
  lines.push('', '## Theory / computational / experimental tag', '', `${al.length} postings labelled.`, '', '| Tag | precision | recall | tagged | labelled |', '|---|---:|---:|---:|---:|');
  for (const tag of ['theory', 'computational', 'experimental']) {
    let tp = 0, fp = 0, fn = 0;
    for (const [id, tags] of al) {
      const p = snap.byId.get(id);
      if (!p) continue;
      const got = tagger({ title: p.title ?? '', body: p.body ?? '', unit: p.institution ?? '' }).map((t) => t.approach).includes(tag);
      const want = tags.includes(tag);
      if (got && want) tp++; else if (got) fp++; else if (want) fn++;
    }
    lines.push(`| ${tag} | ${pct(tp + fp ? tp / (tp + fp) : null)} | ${pct(tp + fn ? tp / (tp + fn) : null)} | ${tp + fp} | ${tp + fn} |`);
  }
}
const md = `${lines.join('\n')}\n`;
await writeFile(path.join(ROOT, 'eval/report.md'), md);
console.log(md);
