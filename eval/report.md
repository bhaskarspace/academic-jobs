# Phase 12 evaluation report

Snapshot snapshot-2026-12-01-863fa5f2 (3908 postings, built 2026-12-01T08:06:36.296Z); 11 of 28 queries fully labelled (6 informative); pool: top 15 of v1 lexical, v1 + concepts and embeddings.

Every metric is over the fully labelled queries with at least one relevant or partly relevant posting in the pool: chaos, holography, topological phases, open quantum systems, inflation, localization.
Fully labelled but with nothing relevant in the pool, so left out of every mean: SYK, OTOC, Floquet, Krylov complexity, non-Hermitian. No variant found a relevant posting for them; the snapshot most likely has none.

Relevant = graded 2 for P@10 and recall@50 (lenient columns count "partly" too); nDCG@10 uses gains 3/1/0. Recall@50 is pooled: relevant postings found by any variant in its top 15.

| Variant | P@10 | P@10 lenient | nDCG@10 | recall@50 | recall@50 lenient |
|---|---:|---:|---:|---:|---:|
| v1 lexical | 55.0 | 75.0 | 77.7 | 96.9 | 78.5 |
| v1 + concepts | 48.3 | 73.3 | 77.9 | 100.0 | 85.7 |
| site after Phase 12: literal first + related section* | 55.0 | 75.0 | 82.9 | 100.0 | 82.7 |
| embeddings (bge-small) | 23.3 | 51.7 | 38.3 | 57.5 | 59.8 |
| hybrid: RRF(concepts, embeddings)* | 43.3 | 70.0 | 64.9 | 100.0 | 98.8 |

\* not in the pool: its unjudged postings count as not relevant, so its numbers are a lower bound.

## Go / no-go

Bar (PLAN.md, Matching): ship embeddings only if recall@50 is at least 10 points above the best non-embedding variant (v1 lexical, v1 + concepts, or the site's new ordering), enough to justify the model download (Xenova/bge-small-en-v1.5, q8: about 34 MB).

1. All 6 informative fully labelled queries (chaos, holography, topological phases, open quantum systems, inflation, localization): embeddings recall@50 57.5 vs 100.0 (con): -42.5 points (bar: +10) → **NO-GO**
   - Hybrid (lower bound): recall@50 100.0 vs 100.0 (con): +0.0 points (bar: +10) → does not clear the bar
2. Leaving out the queries where v1 + concepts finds nothing (SYK, OTOC, Floquet; all of them already out above): 6 queries (chaos, holography, topological phases, open quantum systems, inflation, localization); embeddings recall@50 57.5 vs 100.0 (con): -42.5 points (bar: +10) → **NO-GO**
   - Hybrid (lower bound): recall@50 100.0 vs 100.0 (con): +0.0 points (bar: +10) → does not clear the bar

Recall@50 is at its ceiling: v1 + concepts reaches 100.0, so nearly every relevant posting that any variant ranked in its top 15 is already in its top 50. No variant can clear a +10 bar against it; the decision rests on P@10 and nDCG@10, where embeddings are also behind.

Line 2 rests on 6 queries: one query moves recall@50 by about 17 points, so treat it as indicative.

## Per query

| Query | relevant (partly) | P@10 lex / con / site / emb | recall@50 lex / con / site / emb |
|---|---:|---|---|
| chaos (narrow) | 9 (3) | 90.0 / 80.0 / 90.0 / 0.0 | 100.0 / 100.0 / 100.0 / 22.2 |
| SYK | 0 (0) | 0.0 / 0.0 / 0.0 / 0.0 | – / – / – / – |
| OTOC | 0 (0) | 0.0 / 0.0 / 0.0 / 0.0 | – / – / – / – |
| holography (narrow) | 13 (11) | 90.0 / 60.0 / 90.0 / 80.0 | 92.3 / 100.0 / 100.0 / 84.6 |
| topological phases | 7 (21) | 50.0 / 50.0 / 50.0 / 10.0 | 100.0 / 100.0 / 100.0 / 71.4 |
| Floquet | 0 (0) | 0.0 / 0.0 / 0.0 / 0.0 | – / – / – / – |
| Krylov complexity | 0 (0) | 0.0 / 0.0 / 0.0 / 0.0 | – / – / – / – |
| open quantum systems | 2 (2) | 20.0 / 20.0 / 20.0 / 10.0 | 100.0 / 100.0 / 100.0 / 100.0 |
| non-Hermitian | 0 (0) | 0.0 / 0.0 / 0.0 / 0.0 | – / – / – / – |
| inflation (narrow) | 9 (11) | 70.0 / 70.0 / 70.0 / 40.0 | 88.9 / 100.0 / 100.0 / 66.7 |
| localization (narrow) | 1 (2) | 10.0 / 10.0 / 10.0 / 0.0 | 100.0 / 100.0 / 100.0 / 0.0 |

## Narrow queries: off-topic postings in the top 10

The unfiltered "All fields" view: postings graded "not relevant" among the first 10 (unlabelled ones not counted).

| Query | lex | con | site | emb |
|---|---:|---:|---:|---:|
| chaos | 1 | 1 | 1 | 8 |
| holography | 0 | 1 | 0 | 0 |
| inflation | 0 | 0 | 0 | 1 |
| localization | 7 | 6 | 4 | 10 |

## Theory / computational / experimental tag

26 postings labelled: a small sample, so one card moves a number by 10 points or more.

| Tag | precision | recall | tagged | labelled |
|---|---:|---:|---:|---:|
| theory | 69.2 | 90.0 | 13 | 10 |
| computational | 66.7 | 100.0 | 9 | 6 |
| experimental | 69.2 | 81.8 | 13 | 11 |
