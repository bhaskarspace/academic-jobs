# Labelled evaluation (Phase 12)

Measures how well search finds what a physicist means, and decides whether embeddings ship.
The bar is in PLAN.md under Matching: recall@50 at least 10 points above v1 + concepts.

## What is committed here
Only what the repo may hold (it is public):
- `queries.yaml`: the queries and what counts as relevant for each.
- `snapshot.json`: the name, sha256 and counts of the frozen corpus.
- `pool.json`: posting IDs to label.
- `judgements.json`: grades by posting ID.
- `report.md`: the numbers.

The corpus itself has advert text, so it stays outside git, in `~/.cache/academic-jobs/eval/` (set `EVAL_DIR` to move it).
The document vectors and the model are kept there too.

## Steps
1. `npm install --prefix tools/eval`
   - This installs transformers.js for the embedding variant, apart from the crawler's dependencies.
2. `node tools/eval/snapshot.mjs`
   - A dry crawl of every source, using the IDs of the live `state` branch. It freezes `postings.json` into `EVAL_DIR`.
   - It takes 15–25 minutes. `--postings <file>` freezes an existing file instead.
3. Edit `queries.yaml`, then run `node tools/eval/pool.mjs`.
   - This pools the top 15 of each variant per query.
   - The first run downloads the model (about 34 MB) and embeds the corpus (a few minutes).
4. `node tools/eval/label.mjs`, then open http://127.0.0.1:4173/.
   - Keys: `2`/`r` relevant, `1`/`p` partly, `0`/`n` not, `j`/`k` move, `]` next query.
   - The last tab is the theory/computational/experimental check: toggle `t`, `c`, `e`, then press Enter.
   - Every key saves at once to `judgements.json`.
5. `node tools/eval/report.mjs`
   - Writes `report.md`: P@10, nDCG@10 and pooled recall@50 per variant, the per-query table, the narrow-query check, the approach-tag check and the go/no-go.

## Variants
- `lex`: v1 lexical. This is the site's own index and query code with no concepts; spelling variants stay.
- `con`: v1 + concepts, exactly as shipped.
- `emb`: bge-small-en-v1.5 (q8) embeddings, ranked by cosine similarity to the query.
- `hyb`: reciprocal-rank fusion of `con` and `emb`.
  - It is reported, not pooled, so its numbers are a lower bound.

Every ranking includes expired postings and lists the general-calls section after the results.
