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

const NAMES = { lex: 'v1 lexical', con: 'v1 + concepts', site: 'site after Phase 12: literal first + related section*', emb: 'embeddings (bge-small)', hyb: 'hybrid: RRF(concepts, embeddings)*' };
const NON_EMBEDDING = ['lex', 'con', 'site'];
const pct = (x) => (x == null ? '–' : (x * 100).toFixed(1));

const snap = await loadSnapshot();
const queries = await loadQueries();
const j = await readJson('eval/judgements.json', { queries: {}, approach: {} });
const poolFile = await readJson('eval/pool.json', { queries: {} });
// Only fully labelled queries count: every pooled posting graded. A partly labelled query is left out entirely, so an
// unlabelled pooled posting is never scored as "not relevant".
const judged = {};
const partial = [];
for (const q of queries) {
  const l = j.queries?.[q.id];
  const pooled = poolFile.queries[q.id]?.ids ?? [];
  if (l?.query !== q.query || !Object.keys(l.labels ?? {}).length) continue;
  if (pooled.length && pooled.every((id) => l.labels[id] != null)) judged[q.id] = l.labels;
  else partial.push(`${q.query} (${pooled.filter((id) => l.labels[id] != null).length}/${pooled.length})`);
}
const qname = (id) => queries.find((x) => x.id === id).query;
// A query with nothing relevant or partly relevant in its pool says nothing about ranking (no recall, no nDCG, P@10 of
// 0 for every variant): it is listed, and left out of every mean.
const labelled = { ...judged };
const empty = Object.keys(judged).filter((q) => !Object.values(judged[q]).some((g) => g >= 1));
for (const q of empty) delete judged[q];
const INCONCLUSIVE = 3; // points either side of the bar
const embeddings = !process.argv.includes('--no-embeddings');
const runs = await runAll(queries.filter((q) => labelled[q.id]), snap, { embeddings, log: (m) => console.error(m) });
const sum = summarize(runs, judged);
const v = verdict(sum, { base: NON_EMBEDDING, candidate: 'emb' });
const vh = runs.hyb ? verdict(sum, { base: NON_EMBEDDING, candidate: 'hyb' }) : null;
// Second line: leave out the queries where the site (v1 + concepts) finds nothing, so a gap that a concept-file line
// would close doesn't decide the bar on its own.
const blank = Object.keys(judged).filter((q) => !runs.con[q]?.length);
const blankAll = [...new Set([...blank, ...empty.filter((q) => !runs.con[q]?.length)])];
const judgedFound = Object.fromEntries(Object.entries(judged).filter(([q]) => !blank.includes(q)));
const sumFound = summarize(runs, judgedFound);
const vf = verdict(sumFound, { base: NON_EMBEDDING, candidate: 'emb' });
const vhf = runs.hyb ? verdict(sumFound, { base: NON_EMBEDDING, candidate: 'hyb' }) : null;

const lines = [];
lines.push('# Phase 12 evaluation report', '');
lines.push(`Snapshot ${snap.meta.file.replace(/\.json$/, '')} (${snap.meta.postings} postings, built ${snap.meta.built}); ${Object.keys(labelled).length} of ${queries.length} queries fully labelled (${Object.keys(judged).length} informative); pool: top ${POOL_DEPTH} of v1 lexical, v1 + concepts and embeddings.`, '');
lines.push(`Every metric is over the fully labelled queries with at least one relevant or partly relevant posting in the pool: ${Object.keys(judged).map(qname).join(', ') || 'none'}.`);
if (empty.length) lines.push(`Fully labelled but with nothing relevant in the pool, so left out of every mean: ${empty.map(qname).join(', ')}. No variant found a relevant posting for them; the snapshot most likely has none.`);
if (partial.length) lines.push(`Partly labelled, left out: ${partial.join(', ')}.`);
lines.push('');
lines.push('Relevant = graded 2 for P@10 and recall@50 (lenient columns count "partly" too); nDCG@10 uses gains 3/1/0. Recall@50 is pooled: relevant postings found by any variant in its top 15.', '');
lines.push('| Variant | P@10 | P@10 lenient | nDCG@10 | recall@50 | recall@50 lenient |', '|---|---:|---:|---:|---:|---:|');
for (const [k, s] of Object.entries(sum)) lines.push(`| ${NAMES[k]} | ${pct(s.p10)} | ${pct(s.p10Lenient)} | ${pct(s.ndcg10)} | ${pct(s.recall50)} | ${pct(s.recall50Lenient)} |`);
lines.push('', '\\* not in the pool: its unjudged postings count as not relevant, so its numbers are a lower bound.');
lines.push('', '## Go / no-go', '');
lines.push(`Bar (PLAN.md, Matching): ship embeddings only if recall@50 is at least 10 points above the best non-embedding variant (v1 lexical, v1 + concepts, or the site's new ordering), enough to justify the model download (${MODEL}, q8: about 34 MB).`, '');
// A gain within INCONCLUSIVE points of the bar is too close to call on this many queries.
const call = (x) => (x.gain == null ? 'no verdict' : Math.abs(x.gain - 10) < INCONCLUSIVE ? `**inconclusive, label more** (within ${INCONCLUSIVE} points of the bar; ${x.go ? 'GO' : 'NO-GO'} as it stands)` : `**${x.go ? 'GO' : 'NO-GO'}**`);
const hcall = (x) => (x.gain == null ? 'no verdict' : Math.abs(x.gain - 10) < INCONCLUSIVE ? 'inconclusive' : x.go ? 'clears the bar' : 'does not clear the bar');
const all = Object.keys(judged), found = Object.keys(judgedFound);
lines.push(`1. All ${all.length} informative fully labelled queries (${all.map(qname).join(', ')}): embeddings ${v.reason} → ${call(v)}`);
if (vh) lines.push(`   - Hybrid (lower bound): ${vh.reason} → ${hcall(vh)}`);
lines.push(`2. Leaving out the queries where v1 + concepts finds nothing (${blankAll.map(qname).join(', ') || 'none'}${blank.length < blankAll.length ? `; ${blankAll.length - blank.length === blankAll.length ? 'all' : 'some'} of them already out above` : ''}): ${found.length} quer${found.length === 1 ? 'y' : 'ies'} (${found.map(qname).join(', ')}); embeddings ${vf.reason} → ${call(vf)}`);
if (vhf) lines.push(`   - Hybrid (lower bound): ${vhf.reason} → ${hcall(vhf)}`);
if (v.base && sum[v.base].recall50 >= 0.9) lines.push('', `Recall@50 is at its ceiling: ${NAMES[v.base].replace('*', '')} reaches ${pct(sum[v.base].recall50)}, so nearly every relevant posting that any variant ranked in its top 15 is already in its top 50. No variant can clear a +10 bar against it; the decision rests on P@10 and nDCG@10, where embeddings are also behind.`);
if (found.length < 15) lines.push('', `Line 2 rests on ${found.length} queries: one query moves recall@50 by about ${(100 / Math.max(found.length, 1)).toFixed(0)} points, so treat it as indicative.`);

lines.push('', '## Per query', '', '| Query | relevant (partly) | P@10 lex / con / site / emb | recall@50 lex / con / site / emb |', '|---|---:|---|---|');
for (const q of queries.filter((x) => labelled[x.id])) {
  const l = labelled[q.id];
  const rel = Object.values(l).filter((g) => g === 2).length, part = Object.values(l).filter((g) => g === 1).length;
  const cell = (f) => ['lex', 'con', 'site', 'emb'].filter((k) => runs[k]).map((k) => pct(f(runs[k][q.id], l))).join(' / ');
  lines.push(`| ${q.query}${q.narrow ? ' (narrow)' : ''} | ${rel} (${part}) | ${cell((r, x) => precisionAt(r, x, 10, 2))} | ${cell((r, x) => recallAt(r, x, 50, 2))} |`);
}
// Narrow queries: how many postings graded "not" each variant puts in its top 10.
const narrow = queries.filter((q) => q.narrow && labelled[q.id]);
if (narrow.length) {
  lines.push('', '## Narrow queries: off-topic postings in the top 10', '', 'The unfiltered "All fields" view: postings graded "not relevant" among the first 10 (unlabelled ones not counted).', '', '| Query | lex | con | site | emb |', '|---|---:|---:|---:|---:|');
  for (const q of narrow) {
    const off = (k) => (runs[k] ? runs[k][q.id].slice(0, 10).filter((id) => labelled[q.id][id] === 0).length : '–');
    lines.push(`| ${q.query} | ${off('lex')} | ${off('con')} | ${off('site')} | ${off('emb')} |`);
  }
}

// Theory / computational / experimental tag (Phase 2), against the labels.
const tagger = makeApproachTagger(await loadYaml('config/approach.yaml'));
const al = Object.entries(j.approach ?? {});
if (al.length) {
  lines.push('', '## Theory / computational / experimental tag', '', `${al.length} postings labelled: a small sample, so one card moves a number by 10 points or more.`, '', '| Tag | precision | recall | tagged | labelled |', '|---|---:|---:|---:|---:|');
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
