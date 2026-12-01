// Phase 12: retrieval metrics over graded judgements (2 relevant, 1 partly, 0 not). Pure functions, tested in
// tests/eval.test.mjs. A ranked document that was never judged counts as not relevant (pooled evaluation).
//   P@k       share of the top k judged relevant (grade >= min; strict: 2)
//   nDCG@k    graded gain 2^g - 1, log2 discount, against the ideal ordering of every judged document of the query
//   recall@k  relevant documents in the top k, over all relevant documents in the pool (grade >= min)

/** @param {string[]} ranked  posting ids, best first  @param {Record<string, number>} labels  id -> grade */
export function precisionAt(ranked, labels, k = 10, min = 2) {
  if (!k) return 0;
  let hit = 0;
  for (const id of ranked.slice(0, k)) if ((labels[id] ?? 0) >= min) hit++;
  return hit / k;
}

export function ndcgAt(ranked, labels, k = 10) {
  const gain = (g) => 2 ** g - 1;
  const dcg = (grades) => grades.slice(0, k).reduce((a, g, i) => a + gain(g) / Math.log2(i + 2), 0);
  const ideal = dcg(Object.values(labels).filter((g) => g > 0).sort((a, b) => b - a));
  if (!ideal) return null; // nothing relevant in the pool: the query says nothing about ranking
  return dcg(ranked.map((id) => labels[id] ?? 0)) / ideal;
}

export function recallAt(ranked, labels, k = 50, min = 2) {
  const relevant = Object.entries(labels).filter(([, g]) => g >= min).map(([id]) => id);
  if (!relevant.length) return null;
  const top = new Set(ranked.slice(0, k));
  return relevant.filter((id) => top.has(id)).length / relevant.length;
}

/** Reciprocal-rank fusion of several rankings (k = 60, the usual constant). */
export function rrf(rankings, k = 60, depth = 100) {
  const score = new Map();
  for (const r of rankings) r.slice(0, depth).forEach((id, i) => score.set(id, (score.get(id) ?? 0) + 1 / (k + i + 1)));
  return [...score].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).map(([id]) => id);
}

/** Union of each ranking's top `depth`, without duplicates, in first-seen order. */
export function pool(rankings, depth = 15) {
  const out = [];
  for (const r of rankings) for (const id of r.slice(0, depth)) if (!out.includes(id)) out.push(id);
  return out;
}

const mean = (xs) => { const v = xs.filter((x) => x != null); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; };

/**
 * Per-variant means over the judged queries.
 * @param {Record<string, Record<string, string[]>>} runs   variant -> query id -> ranking
 * @param {Record<string, Record<string, number>>} judged   query id -> labels
 */
export function summarize(runs, judged) {
  const out = {};
  for (const [variant, byQuery] of Object.entries(runs)) {
    const qs = Object.keys(judged).filter((q) => byQuery[q]);
    out[variant] = {
      queries: qs.length,
      p10: mean(qs.map((q) => precisionAt(byQuery[q], judged[q], 10, 2))),
      p10Lenient: mean(qs.map((q) => precisionAt(byQuery[q], judged[q], 10, 1))),
      ndcg10: mean(qs.map((q) => ndcgAt(byQuery[q], judged[q], 10))),
      recall50: mean(qs.map((q) => recallAt(byQuery[q], judged[q], 50, 2))),
      recall50Lenient: mean(qs.map((q) => recallAt(byQuery[q], judged[q], 50, 1))),
    };
  }
  return out;
}

/**
 * The go/no-go bar from PLAN.md ("Matching"): ship embeddings only if pooled recall@50 is at least 10 points above
 * the best non-embedding variant (`base`: one variant, or several, of which the best recall@50 is the baseline).
 */
export function verdict(summary, { base = 'con', candidate = 'emb', points = 10 } = {}) {
  const bases = [base].flat().filter((k) => summary[k]?.recall50 != null);
  const best = bases.sort((x, y) => summary[y].recall50 - summary[x].recall50)[0];
  const b = best ? summary[best].recall50 : null, c = summary[candidate]?.recall50;
  if (b == null || c == null) return { go: false, gain: null, base: best ?? null, reason: 'not enough judged queries' };
  const gain = Math.round((c - b) * 1e6) / 1e4; // points, rounded so float noise can't decide the bar
  return { go: gain >= points, gain, base: best, reason: `recall@50 ${(c * 100).toFixed(1)} vs ${(b * 100).toFixed(1)} (${best}): ${gain >= 0 ? '+' : ''}${gain.toFixed(1)} points (bar: +${points})` };
}
