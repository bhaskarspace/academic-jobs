// Phase 12: evaluation metrics (tools/eval/metrics.mjs). The rankers and the model run only in tools/eval.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import YAML from 'yaml';
import { precisionAt, ndcgAt, recallAt, rrf, pool, summarize, verdict } from '../tools/eval/metrics.mjs';

const labels = { a: 2, b: 1, c: 0, d: 2, e: 2 };

test('P@k counts only relevant (or, lenient, partly) postings; unjudged ones are not relevant', () => {
  assert.equal(precisionAt(['a', 'b', 'x', 'd'], labels, 4), 0.5);
  assert.equal(precisionAt(['a', 'b', 'x', 'd'], labels, 4, 1), 0.75);
  assert.equal(precisionAt([], labels, 10), 0);
});

test('nDCG@k: 1 for the ideal order, lower otherwise, null when nothing is relevant', () => {
  assert.equal(ndcgAt(['a', 'd', 'e', 'b'], labels, 10), 1);
  const worse = ndcgAt(['b', 'c', 'a', 'd', 'e'], labels, 10);
  assert.ok(worse > 0 && worse < 1);
  assert.equal(ndcgAt(['a'], { a: 0 }, 10), null);
});

test('pooled recall@k is over the relevant postings in the pool', () => {
  assert.equal(recallAt(['a', 'x', 'd'], labels, 50), 2 / 3);
  assert.equal(recallAt(['a', 'b'], labels, 50, 1), 2 / 4);
  assert.equal(recallAt(['a'], { a: 0 }, 50), null);
});

test('pool: each ranking\'s top k, without duplicates; RRF rewards agreement', () => {
  assert.deepEqual(pool([['a', 'b', 'c'], ['b', 'd'], ['e', 'a']], 2), ['a', 'b', 'd', 'e']);
  assert.deepEqual(rrf([['a', 'b', 'c'], ['b', 'c', 'a']]).slice(0, 1), ['b']);
});

test('the go/no-go bar: recall@50 at least 10 points above v1 + concepts', () => {
  const judged = { q1: { a: 2, b: 2, c: 2, d: 2, e: 2, f: 2, g: 2, h: 2, i: 2, j: 2 } };
  const all = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j'];
  const s = summarize({ con: { q1: all.slice(0, 7) }, emb: { q1: all.slice(0, 8) }, hyb: { q1: all.slice(0, 7) }, lex: { q1: all.slice(0, 6) } }, judged);
  assert.deepEqual([verdict(s, { candidate: 'emb' }).go, verdict(s, { candidate: 'emb' }).gain], [true, 10], 'exactly +10 points clears it');
  assert.deepEqual([verdict(s, { candidate: 'hyb' }).go, verdict(s, { candidate: 'hyb' }).gain], [false, 0]);
  assert.equal(verdict(s, { candidate: 'lex' }).go, false);
  assert.equal(verdict({ con: { recall50: null } }).go, false);
  // Against the best non-embedding variant: upward expansion at 0.75 raises the baseline, so +10 over con is not enough.
  const best = { lex: { recall50: 0.5 }, con: { recall50: 0.6 }, up: { recall50: 0.75 }, emb: { recall50: 0.8 } };
  const v = verdict(best, { base: ['lex', 'con', 'up'] });
  assert.deepEqual([v.go, v.base, v.gain], [false, 'up', 5]);
  assert.equal(verdict(best, { base: 'con' }).go, true);
});

test('eval/queries.yaml: about 25 queries with ids, guidance, and narrow ones naming what must not come up', async () => {
  const { queries } = YAML.parse(await readFile(new URL('../eval/queries.yaml', import.meta.url), 'utf8'));
  assert.ok(queries.length >= 20 && queries.length <= 40, String(queries.length));
  assert.equal(new Set(queries.map((q) => q.id)).size, queries.length);
  for (const q of queries) {
    assert.ok(q.query && q.relevant, q.id);
    if (q.narrow) assert.ok(q.not, `${q.id}: a narrow query names what must not come up`);
  }
  assert.ok(queries.filter((q) => q.narrow).length >= 3);
});

test('committed eval files hold IDs, grades and counts only, never advert text (the repo is public)', async () => {
  const read = async (f) => { try { return JSON.parse(await readFile(new URL(`../eval/${f}`, import.meta.url), 'utf8')); } catch { return null; } };
  const pool = await read('pool.json');
  if (pool) {
    for (const q of Object.values(pool.queries)) assert.ok(q.ids.every((id) => typeof id === 'string' && id.length <= 40 && !/\s/.test(id)));
    assert.ok(pool.approach.every((id) => typeof id === 'string' && !/\s/.test(id)));
  }
  const j = await read('judgements.json');
  if (j) {
    for (const q of Object.values(j.queries)) assert.ok(Object.values(q.labels).every((g) => [0, 1, 2].includes(g)) && q.query.length < 120);
    for (const tags of Object.values(j.approach ?? {})) assert.ok(tags.every((t) => ['theory', 'computational', 'experimental'].includes(t)));
  }
  const snap = await read('snapshot.json');
  if (snap) assert.deepEqual(Object.keys(snap).sort(), ['built', 'file', 'note', 'postings', 'sha256', 'sources', 'stateCommit']);
});
