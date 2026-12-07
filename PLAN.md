<!-- Status: plan approved 2026-11-22 with amendments to Phases 1 and 2 (folded in below). Phase 1 shipped 2026-11-22 (PRs #1, #2). Phase 2 shipped 2026-11-22 (PR #4; email hotfix #3). Phase 3 shipped 2026-11-22 (PR #6). Phase 4 shipped 2026-11-22 (PR #7). Phase 5 shipped 2026-11-23 (PR #8). Phase 6 shipped 2026-11-23 (PR #10). Phase 7 shipped 2026-11-24 (PR #11). Phase 8 shipped 2026-12-01 (PR #14). Phase 9 shipped 2026-12-01 (PR #16). Old Phase 10 (Mac fallback) dropped 2026-12-01. Phase 10 (NITs) shipped 2026-12-01 (PR #17). Phase 11 (OCR, notice and health follow-ups) shipped 2026-12-01 (PR #21; fix-ups #18, #20). Phase 12 (evaluation) shipped 2026-12-01 (PR #22): NO-GO for embeddings; ranking fixes folded in. Phase 13 (main-site link) shipped 2026-12-01 (PR #23; bhaskarspace.github.io PR #1). All 13 phases shipped. Fix PRs after Phase 13: #24 (index split, rolling-call dedupe), first-load cache #25 (expired postings in the second index file, service worker). Phase 14 (region filter) shipped 2026-12-01 (PR #26). Phase 15 (find a supervisor) shipped 2026-12-02 (PR #31; fix PRs #32 overrides, #33 resumable full read, #34 "@" scrub; first full read run 46879004052, 2 h 25 min). Phase 16 (supervisor list accuracy) shipped 2026-12-02 (PR #38; fix PRs #41, #42 theory-field profiles, #43 superconducting hardware, #49 institution from topic papers, no umbrella or company-only entries). Fix PR #48 (TLS: RapidSSL intermediate for IIT Goa). Phase 17 (OpenAlex supervisors, approach filter; AJO and MathJobs to link-outs) in review 2026-12-06. Update this line as phases land. -->

# Academic job search on codebpr.com/academic-jobs/: plan

## Context
Finding a theory postdoc today means checking INSPIRE, AJO, MathJobs and a dozen other boards, plus the recruitment pages of about 60 Indian institutes. Many of those institute ads exist only as PDFs. This tool collects all of them on a schedule into one schema, and a static page searches them in the browser by research concept rather than literal substring. A search for "chaos" should find OTOC, scrambling, RMT and MBL postdocs in both hep-th and cond-mat groups.

The site is static (GitHub Pages project site, the same pattern as `../moksha-patam`), and collection runs in GitHub Actions. **No backend is needed.** The only piece that might need to run somewhere other than Actions is crawling Indian sites, if GitHub's runners can't reach them. The fallback for that is your Mac (launchd), which pushes results to a branch. That fallback costs nothing to host.

Decisions already made with you:
- The User-Agent is `academic-jobs/0.1 (+https://github.com/bhaskarspace/academic-jobs/issues)`. No email address goes in it.
- robots.txt is obeyed strictly.
  - A site that disallows everything becomes a "check this page" link-out.
  - Where only PDFs are disallowed, the crawler indexes the list-page text and links to the PDF without fetching it.
  - A per-source `permission:` field (with the date and the webmaster's reply) overrides robots.txt only after written consent.

## What the audits found (2026-11-22, run from your Mac)
- **Three boards give clean, open data: INSPIRE, AJO and MathJobs.** Together that's about 2,500 open postings.
- **EURAXESS can't be included.** Its WAF returns 403 for any query or RSS URL, and it has no API. It becomes a link-out.
- **jobs.ac.uk's subject RSS feeds are gone (404).** It's also link-out only.
- **Physics Today and APS have working RSS, but their ToS forbid automated harvesting.** Nature Careers' robots.txt disallows `/jobsrss/`. All three become link-outs.
- **AcademicPositions, FindAPostDoc, FindAPhD, HigherEdJobs, Indeed and LinkedIn are behind Cloudflare/Imperva or forbid scraping.** They become link-outs or are excluded.
- **Many institute postdoc programmes already post through AJO** (Perimeter, ICTS, KIAS, YMSC, YITP and the Joint European HEP postdoc). AJO also has the Condensed Matter and QCMT subjects, so cond-mat coverage comes mainly from AJO, not INSPIRE (INSPIRE has only 32 cond-mat postings).
- **The total index is small, roughly 3–6k documents.** That shapes the search design below.

## Source audit

### Job boards
| Source | Access | robots / ToS | Fields | Category mapping | Volume (open) | Verdict |
|---|---|---|---|---|---|---|
| INSPIRE-HEP | REST `inspirehep.net/api/jobs?q=status:open&sort=mostrecent&size=…`; `/api/jobs/facets` | Job paths allowed. Metadata is CC0. Limit 15 requests per 5 s. Bulk email collection is forbidden, so drop `contact_details` | position, institutions, deadline_date, arxiv_categories, ranks, regions (no country), description HTML, urls | ranks: PHD → phd; POSTDOC → postdoc; JUNIOR/SENIOR/STAFF → faculty; VISITOR, MASTER → other (high confidence) | 388 (hep-th 168, math-ph 43, cond-mat 32) | **Include** |
| AcademicJobsOnline | JSON `academicjobsonline.org/ajo/public_job_boards?limit=500&page=N` (gzip) | Crawl-delay 5. `/ajo` allowed. No ToS found; the feed invites reuse | name, univ, unit, subject, type, country/city, open/close/deadline, description, qualifications, url | type: Postdoctoral → postdoc; TT/NTT faculty → faculty; Fellowship or award → fellowship; Student programs → phd (check the title). `deadline_raw` is often `0000-00-00`, so fall back to `close_date` | 1,109 (about 460 physics-ish) | **Include** |
| MathJobs (AMS) | JSON `mathjobs.org/jobs/public_job_boards?…` (same software) | Same as AJO | Same as AJO | Same as AJO. Validate `type`: 20 records say "BEGIN" | about 1,007 | **Include** |
| EURAXESS | HTML only; any query string returns 403 | Content is CC BY 4.0, but the WAF blocks access | (R1–R4 profile on job pages) | R1 → phd, R2 → postdoc, R3/R4 → faculty | Unmeasurable | **Link-out** `euraxess.ec.europa.eu/jobs/search?keywords={q}` |
| jobs.ac.uk | HTML only; RSS is 404 | ToS behind a bot challenge | n/a | n/a | About 700 physics jobs (unverified) | **Link-out** `jobs.ac.uk/search/?keywords={q}` |
| Physics Today / APS | Madgex RSS works | ToS forbid automated harvesting | Thin: title, blurb, date | n/a | PT 6.7k total | **Link-out** (one each) |
| Nature Careers | Madgex RSS | robots.txt disallows `/jobsrss/` | n/a | n/a | About 375 physics | **Link-out** `/naturecareers/jobs/?keywords={q}` |
| Times Higher Ed Unijobs | Madgex RSS works and robots.txt allows it | ToS not yet read | Thin | Title heuristic | About 300 physics | **Link-out** for now; reconsider in phase 4 after reading the ToS |
| AcademicPositions, FindAPostDoc, FindAPhD | Cloudflare 403 | n/a | n/a | n/a | n/a | **Link-out** |
| ICTP, EMS, physics rumor mill | Timed out | n/a | n/a | n/a | Few | **Static link** |
| HigherEdJobs, Indeed, LinkedIn, AMS EIMS, ScholarshipDb | Bot wall, or ToS forbid scraping | n/a | n/a | n/a | n/a | **Exclude** |

### Indian institutes
Every institute's posting fields are title, a posted date and/or last date, and a PDF link. Category comes from the title regex with medium confidence, or from text found only in the PDF with low confidence (see Normalisation).

| Group | Include (static HTML, robots OK) | Partial (list page only, PDF not fetched) | Link-out (robots `Disallow: /`, WAF or JS-only for now) | Volume |
|---|---|---|---|---|
| **IISERs** | Pune (phase 1). Kolkata: table, `DD.MM.YYYY`, encrypted IDs, so key on PDF URL + title. Mohali: Joomla RSS `?format=feed&type=rss`. TVM: `table.data_table` with ISO dates, paginated. Berhampur: table per advert | Bhopal (`/assets/*` disallowed) | Tirupati: AJAX list; the JS phase may recover it | Pune about 216 rows, Berhampur 86 PDFs |
| **Research institutes** | IISc, ICTS (crawl-delay 10), IMSc (crawl-delay 10, 125 PDFs), IOP (RSS `/feed/?post_type=job_opening`), SINP (236-row table), RRI, S.N. Bose (ISO-8859-1), IACS (483-row table), IUCAA, TIFR-H (RSS), NCRA, CMI, ISI Kolkata, ISI Bangalore, ARIES (very slow; one request hung 18 minutes, so it needs hard timeouts), NCBS | NISER (`/storage/` disallowed), JNCASR (`/sites/default/files/` disallowed), IIA (`*.pdf` disallowed) | TIFR Mumbai, HRI and IPR (`Disallow: /`). PRL: robots.txt itself returns 403; treat as link-out until clarified | IACS, SINP, PRL and IMSc each 100–500 PDFs |
| **IITs** (23; re-audited 2026-11-30, see docs/AUDIT.md) | KGP, B, M (crawl-delay 10), K, D, G, R (URL-encode paths with spaces), BBS (www only), H, J, Indore, Mandi, BHU, Palakkad, ISM, Goa, Dharwad, Bhilai (intermediate CA shipped), Ropar (public JSON API). Several lists come from the public JSON endpoints their pages load (KGP and BBS SRIC, IITM IC&SR, IITD IRD, Ropar) | IITB IRCC refused our plain UA; since Phase 10 its SAP portal is rendered with the Googlebot-style browser UA. KGP faculty/IPDF, IITJ projects (visitor session cookie), IITM PhD (public JSON) were added in Phase 9 | Gandhinagar (Cloudflare), Patna (data under a disallowed `/api/`). Tirupati and Jammu are rendered headless since Phase 9 | IITK DoRD 722 rows, BHU 695, IITD IRD 630, Palakkad 257: cut by date |
| Suggested additions | TIFR-H, NCBS, CMI, ISI Kolkata/Bangalore, IIA, ARIES, NCRA (all above); later: IMSc-affiliated HBNI, which is HTTP only | | | |

Problems the crawler has to handle (all were seen in the audit):
- Bare hosts with bad certificates (`iitkgp`, `iitbbs`), so always use the `www.` host.
- Intermittent connection failures on the first request (KGP, IITB), so retry.
- Hung connections (ARIES), so use a connect timeout, a total timeout and a per-source watchdog.
- Spaces and `&` in PDF URLs.
- Bilingual Hindi/English titles: decode the HTML entities and keep the English after ` / `.
- Several date formats: `Nov 27, 2026`, `DD.MM.YYYY`, ISO, `01 Dec 2026, 05:00 PM`, and free-text walk-in dates.
- PDF handler URLs without a `.pdf` extension (TVM), so sniff the Content-Type.

All of the above was tested from your Mac. **Whether GitHub runners can reach these sites is still unknown, and it's the first task of Phase 1.**

## Architecture
```
GitHub Actions (cron 00:43 and 12:43 UTC, off the busy :00/:30 slots; plus workflow_dispatch;
                concurrency group `crawl`, so a dispatched run never overlaps the cron run)
  crawl: registry → adapters → raw items      (polite HTTP, robots, cache)
  normalise → categorise → extract dates → dedupe/merge → status
  build index (inverted index + display records) → site/dist
  write health.json; open/close issues on zero-streaks
  push state to `state` branch (single force-pushed commit)
  upload-pages-artifact → deploy-pages        (no data in main history)
[safety net] Mac launchd job (mac/, 06:30 and 18:30 IST): dispatches crawl.yml when the newest
           successful run on main is over 14 h old and none is queued; it crawls nothing.
[browser] headless Chromium (Playwright, headless shell only, cached per version) for sources marked
           `adapter: js-rendered`; launched only when one runs. Our UA, robots.txt per request, host rate
           limit, document/script/data requests only, a fresh context per page (Phase 9).
Browser: index.html + app.js (~20 KB) fetch data/index.json(.gz by Pages) → search locally
```

**Stack.** Node 22 ESM, which is moksha-patam's weight class. I'm not adding Python.
- Dependencies:
  - `cheerio` to parse HTML.
  - `fast-xml-parser` for RSS.
  - `robots-parser`.
  - `yaml` for the config and concept files, because YAML allows comments, which you need while curating.
  - `esbuild` to bundle the frontend.
  - `playwright`, added only in the JS-sites phase.
- PDF text comes from poppler's `pdftotext`. It's an apt package on runners and a brew package on the Mac, and it's faster and more robust than pdf.js.
- Tests use `node --test`. Smoke tests use Playwright, as in moksha-patam.
- The frontend is vanilla JS with no framework, bundled into one `app.js`.
- There's one shared `stem.js` (a Porter2 implementation) used both at build time and in the browser, so their tokens always agree.

**Pages.** The repo is public, and Pages is set to deploy from GitHub Actions. That's a different setting from moksha-patam, which serves `main` from `/` with the legacy build. The user site's CNAME automatically makes the project site available at `codebpr.com/academic-jobs/`.

**Persistent state: a `state` branch, rewritten as a single orphan commit each run.**
- The state is the seen-ID map with first-seen and last-seen dates, the per-page link sets used for change detection, ETag/Last-Modified values, zero-run streaks and `health-history.json`. All of it is a few hundred KB.
- Options I considered and rejected:
  - Committing data to `main`, which bloats its history.
  - Actions cache alone, which is evicted after 7 days without use.
  - Workflow artifacts alone, which expire after 90 days.
  - Reading state back from the live site, which is fragile: a bad deploy would lose first-seen dates.
- The run aborts before deploying if it can't read the state branch. It never resets state silently.
- Every run also uploads the state files as a workflow artifact (`state-<run id>`, 90-day retention), so there are rolling snapshots and one buggy run can't overwrite the only copy.
- `crawl.yml` has `concurrency: { group: crawl, cancel-in-progress: false }`, so runs queue rather than race on the state branch.
- The extracted PDF text cache lives in the Actions cache. Losing it only costs refetching.

**The 60-day scheduled-workflow rule.**
- Each run calls `PUT /repos/{repo}/actions/workflows/{id}/enable` with `actions: write`.
- The daily push to `state` also counts as repository activity.
- The status page shows the last run time, so you'll notice if runs stop.

**Search index and copyright trade-off.**
- I recommend a prebuilt inverted index plus display records. The full text is not shipped.
  - Each display record holds the title, institution, country, category, fields, dates, sources, URL and a snippet of at most 240 characters.
  - The index maps each stemmed term (or concept ID) to a list of `[doc, fieldMask, tf]`, with no word positions. Without positions the text can't be reconstructed.
- What this costs:
  - No phrase queries. Multi-word concepts from the concept file ("random matrix", "many-body localization") are indexed as single tokens at build time, which covers the cases that matter.
  - Highlighting only works on the title and snippet. For hidden text the UI shows "matched: *Lyapunov*, *OTOC* (in ad text / PDF)", which still tells you why a job came up.
- Size: about 5k docs × about 150 terms (pruned by tf-idf, keeping every title term and every concept hit) comes to roughly 0.8M postings. Delta-encoded, that's about 1.5 MB raw and about 500 KB gzipped. One file is fine at this volume, and I'll shard by category if it grows past about 2 MB gzipped.

**HTTP etiquette (`crawler/lib/http.mjs`).**
- Requests carry the UA above.
- robots.txt is checked before every path, and its crawl-delay is honoured.
- Each host gets at most one request every 2 s by default, with crawl-delay raising that. Different hosts run concurrently.
- Requests use ETag/If-Modified-Since. On a 304 the cached parse is reused.
- Timeouts are 10 s to connect and 45 s in total, and each source is killed after 10 minutes by default
  (`timeoutMin`). The watchdog aborts the source's queued and in-flight requests, not just its result.
- Failed requests are retried twice with backoff.
- `tls: insecure` is allowed only in a source's config, with a reason, and it's shown in the health report.
- Detail pages and PDFs are fetched only for links not seen before. Known items are just re-checked to update last-seen.

## Normalisation
`Posting` schema:
- `id`: assigned once, at first sight, as a hash of the first URL seen, and stored in state with an alias map (every source URL and source ID → id). Later sightings and merges resolve through the aliases, so the ID never changes when the canonical URL does (for example when INSPIRE picks up an AJO ad). That keeps `firstSeen` and "new since your last visit" stable. When two existing IDs merge, the older one wins and the other becomes an alias.
- `sources[]`: each entry has `{source, url, sourceId}`.
- `url`: the canonical URL.
- `title`, `institution`, `country`.
- `categories`: a set of `{category, confidence}` entries, where category is phd, postdoc, faculty, fellowship or other and confidence is high, medium or low. It's a set because INSPIRE `ranks` is a list (POSTDOC + JUNIOR is common), AJO has "Postdoctoral or Fellowship", and Indian adverts often bundle JRF/SRF/RA in one PDF. The category filter matches if any entry matches.
- `fields[]`: arXiv-style tags such as hep-th, cond-mat or math-ph.
- `posted`, `deadline`, `firstSeen`, `lastSeen`.
- `status`: open, expired, no-deadline or gone-from-source.
- `matchText` (build-time only, never shipped) and `snippet`.

How each part is computed:
- **Category** comes from `config/categories.yaml`.
  - Source-structured mappings come first and give high confidence.
  - Title regexes come next and give medium confidence:
    - JRF/SRF, PhD, Integrated PhD → phd.
    - RA, PDF, NPDF, Post-doctoral, Research Associate → postdoc.
    - Assistant/Associate Professor (Grade I/II), Faculty → faculty.
    - Fellowship, Ramanujan, INSPIRE Faculty → fellowship.
    - Project Assistant/Associate, Project Scientist → other, unless the text says "PhD registration".
  - Body or PDF text comes last and gives low confidence.
  - Every rule that fires adds an entry; nothing overwrites. The UI shows a "category guessed" marker on any entry with medium or low confidence.
- **Fields** come from INSPIRE `arxiv_categories`, the AJO subject (through a mapping table), and concept-file hits (each concept carries default fields).
- **Deadlines** come from a date-extraction module covering the formats listed in the audit. When an ad has several dates, the one near "last date" or "deadline" wins.
  - Past the deadline means expired, which is hidden by default and shown with a toggle.
  - No deadline found gives a `no-deadline` flag. A posting first seen more than 120 days ago gets an extra "possibly stale" tag. Nothing is ever deleted.
- **Dedupe** works in two steps.
  1. Exact canonical-URL match. This includes INSPIRE `urls[]` and `reference_letters` pointing at AJO, and the AJO id.
  2. Otherwise, block by normalised institution (from an alias table in `config/institutions.yaml`), then merge when title token Jaccard is at least 0.8 and the deadlines are within 3 days.
  - A merged posting keeps every source, and the most structured source supplies each field.

## Matching
- **v1 (lexical).** Tokenize, stem, drop stopwords, then BM25F with field weights: title 3, fields/subject 2, snippet and description 1, PDF text 0.7.
  - `concepts/physics.yaml` defines concepts, for example `chaos: [chaos, chaotic, scrambling, OTOC, out-of-time-order, Lyapunov, random matrix, spectral form factor, thermalization, ETH, many-body localization, MBL, nonlinear dynamics, …]`, plus default fields and sub-concepts.
  - At build time every concept hit becomes a `concept:chaos` token.
  - At query time "chaos" expands to the concept token plus its member terms, with an exact hit ranked slightly above an expanded one.
  - The UI shows the matched terms, highlights them in the title and snippet, and puts a "matched via concept *chaos*" chip on the result.
  - Filters are category (primary), field facets (secondary), country, and whether to include expired postings. Sorting is by relevance, deadline or newest. A "new since your last visit" badge uses localStorage.
  - Link-out row: "Also search EURAXESS · jobs.ac.uk · Physics Today · APS · Nature · AcademicPositions · FindAPostDoc/FindAPhD · THE" with the query filled in. Static links cover TIFR, HRI, IPR, ICTP and the rest.
- **Later (semantic, test before committing).** Build a labelled set of about 40 queries × relevant postings (I draft it, you correct it). Measure v1's P@10 and recall@50, then try embeddings: bge-small or MiniLM computed at build time with transformers.js, and the query embedded in the browser.
  - The browser side costs about 25 MB of model download (cached) plus about 1.5 MB of vectors for 5k docs.
  - Ship it only if recall@50 improves by at least 10 points over v1+concepts. If the gain is smaller, a cheaper variant gets the same evaluation: build-time embedding similarity used only to suggest new concept-file terms for you to approve.
  - **Decided 2026-12-01 (Phase 12): no embeddings.** NO-GO agreed: the gap (−42.5 points recall@50, P@10 23 vs 48) is
    far beyond what a 6-query sample could produce by chance. The cheaper variant is **dropped** too: a model this weak
    on our jargon won't suggest good terms, and the variant-pairs review file already covers vocabulary growth.

## Repo layout
```
config/sources.yaml          registry: one entry per source/page {id, adapter, url(s), institution, country,
                             runner: actions|mac, robots override `permission:`, tls, crawlDelay, parse hints}
config/categories.yaml       category rules;  config/institutions.yaml  aliases
config/linkouts.yaml         link-out boards + static links
concepts/physics.yaml        editable concept/synonym file
crawler/run.mjs              CLI: --source <id> | --all | --runner mac  [--dry] [--no-cache]
crawler/adapters/            inspire.mjs, ajo.mjs (AJO+MathJobs), rss.mjs, html-list.mjs (selector-driven),
                             html-table.mjs, wp-json.mjs, (later) js-rendered.mjs
crawler/lib/                 http.mjs, robots.mjs, pdf.mjs, dates.mjs, normalize.mjs, categorize.mjs,
                             dedupe.mjs, changes.mjs, state.mjs, health.mjs
search/                      stem.js, tokenize.js, concepts.js, build-index.mjs, query.js (shared with site)
site/                        index.html, app.js, styles.css, status.html, status.js
tools/                       probe.mjs (reachability), build.mjs (esbuild → dist/), eval/ (labelled evaluation, Phase 12)
tests/                       *.test.mjs + fixtures/ (saved HTML/JSON/PDF per adapter)
docs/AUDIT.md                the source audit table (kept current)
.github/workflows/           crawl.yml (cron+dispatch: crawl→build→deploy), ci.yml (PR tests), probe.yml
mac/                         launchd plist + run-mac.sh (only if the probe requires it)
PLAN.md, CLAUDE.md, README.md
```
Adding a source means one entry in `sources.yaml`, plus a fixture and a test. A new adapter is needed only for a genuinely new kind of page.

## Phases (one PR each)

1. **Thin end-to-end slice.**
   - **First step: the reachability probe.** `probe.yml` runs `tools/probe.mjs` over every institute URL from the audit, from the Actions runner. It records status, time, TLS and robots for each URL in `docs/AUDIT.md` (runner column next to the Mac column).
     - If IISER Pune is unreachable from Actions, the slice uses a reachable IISER (Berhampur or TVM).
     - If every Indian site is blocked, Phase 1 also ships the `inbox-mac` path for that one IISER.
   - Then: the repo scaffold, the schema, `http.mjs` with robots and caching, and three adapters: INSPIRE, AJO, and html-list configured for IISER Pune's openings, academic and postdoctoral pages. Detail pages are parsed, but not PDFs yet.
   - Also: structured category mapping plus the title regex, deadline parsing, plain stemmed BM25F search with field weights and highlighting, the category picker, deadline/newest sort, hiding expired postings, the `state` branch, keepalive, the daily cron and the Pages deploy.
   - Amendments:
     - `categories` is a set with a confidence per entry (see Normalisation).
     - Stable posting IDs: assigned at first sight, stored in state, with an alias map for later URLs (see Normalisation).
     - `crawl.yml` gets a `crawl` concurrency group, uploads the state as a workflow artifact on every run, and runs its cron at 00:47 UTC.
     - Tokenizer tests with physics strings: AdS/CFT, AdS_5, N=4 SYM, SU(N), TTbar, 2+1D, many-body, out-of-time-order, Greek letters (and their spelled-out forms), and holography vs holographic, which Porter2 stems differently. The concept file must list both forms.
   - Acceptance:
     - codebpr.com/academic-jobs/ loads.
     - "holography" + Postdoc returns INSPIRE and AJO hits with highlighted terms.
     - A Pune JRF appears under PhD with a "guessed" marker, and a bundled JRF/SRF/RA advert appears under both PhD and Postdoc.
     - An INSPIRE posting ranked POSTDOC + JUNIOR appears under both Postdoc and Faculty.
     - Sorting by deadline works, and expired postings appear only with the toggle.
     - `docs/AUDIT.md` shows the runner probe results.
     - The Actions tab shows a green scheduled run, the `state` branch holds one commit, and `main` has no data commits.

2. **Concept matching v1.**
   - `concepts/physics.yaml` with about 25 seeded concepts: chaos, holography, black holes, entanglement, topological phases, strongly correlated systems, superconductivity, quantum information, string theory, CFT, integrability, nonequilibrium dynamics, stat-mech, quantum gravity, cosmology, and others.
   - Build-time concept tokens, query expansion, "matched via" chips and field facets.
   - **Field-gated expansion.** A literal hit of the query word counts anywhere. An expanded hit (Lyapunov, random matrix, nonlinear dynamics, thermalization) counts only when the posting's fields overlap the concept's default fields. Otherwise control-engineering jobs on AJO and probability postdocs on MathJobs flood "chaos".
   - **General calls section.** Many strong theory postdocs (ICTS, IMSc, Perimeter, KIAS) and every institute PhD admission call name no topic, so a topic query never matches them. A posting with no concept hits whose fields match the query concept's default fields is listed in a second section under the topic matches, headed e.g. "Open calls in hep-th / cond-mat that don't name a topic".
   - **Variant candidates for review.** At build time, write candidate variant pairs (index terms that share a prefix of 6+ characters but stem differently, e.g. postdoc/postdoctoral) to a review file, so variants are approved in batches instead of being found one search at a time.
   - **Probe obeys robots.txt.** `tools/probe.mjs` checks robots.txt the way the crawler does and skips disallowed paths (Phase 1's probe fetched HRI and IPR pages that robots.txt blocks).
   - **Exact form above stem-only.** The index records which surface forms of a term each posting used (bits above the field bits). A hit on the typed form outranks one that only shares the stem: "topological" ranks a "topological" ad above a "Topology" title.
   - **"Physics" field group.** A one-click facet next to the individual field facets, covering every physics arXiv field (hep-*, gr-qc, cond-mat, quant-ph, math-ph, astro-ph, nucl-*, nlin, physics.*). It drops the MathJobs/AJO maths postings from physics topic queries.
   - **Weak members.** Concept members too broad to count alone (thermalization, Lyapunov, random matrix) count only next to the query word, another member, or a second weak member.
   - **Theory / computational / experimental tag** from text cues (theoretical, numerical, simulation vs experimental, laboratory, fabrication, beamline, cryostat), with confidence, as a filter. Add a few labelled cases of each to the Phase 12 eval set.
   - Acceptance:
     - "chaos" returns at least one posting that never contains the word "chaos" (e.g. an OTOC or MBL ad), and its chip says why.
     - "chaos" doesn't return a control-engineering or probability posting that only matched through an expanded term.
     - "chaos" + Postdoc shows a second "Open calls in hep-th / cond-mat …" section containing at least one topic-less call (e.g. ICTS or Perimeter from AJO).
     - The theory/experiment filter hides an obviously experimental posting.
     - The variant review file lists postdoc/postdoctoral-style pairs, and approving one (moving it into `variants:`) changes the search results after `npm run build`.
     - A probe run reports HRI and IPR pages as "skipped (robots.txt)" without fetching them.
     - Editing the YAML and re-running `npm run build` changes the results.
     - The hep-th and cond-mat facet filters work.
     - "topological" + Postdoc ranks the Leeds, SJTU and Hanyang quantum-matter postdocs above the pure-maths ones (IHES Simons, SDU Quantum Mathematics, Warsaw quantum topology).
     - SYK and Lyapunov: no posting crawled on 2026-11-22 mentions either in its title or full ad text, so "chaos" can't find them yet. Their concept entries are covered by fixture tests, and a real SYK/Lyapunov ad will match "chaos" when one appears.
     - "Show more" appears only when more results exist, and never while "Loading postings…" is up.

3. **Health and change detection.**
   - Per-page link-set diffing gives new-since-last-run counts.
   - Gone-from-source status, `health.json`, a zero-streak counter, and an issue auto-opened after 3 zero runs (auto-closed when the source recovers).
   - `status.html` shows a table of sources: last run, items, new, errors and a streak warning.
   - The health report warns 30 days before any certificate in `config/ca/` expires (and the status page shows it).
   - A suspect run keeps the previous items, marks nothing gone, warns, and counts toward the 3-run issue streak. Suspect means zero items where there were some, or fewer than half of a previous count of 10 or more: a restructure that leaves 3 stray links where there were 216 must not hide 213 postings.
   - Removal depends on the kind of source. On a job board (INSPIRE, AJO, MathJobs), a dropped posting has closed: "removed from source", hidden like an expired posting. On an institute list page (html-list and other HTML kinds), pages trim and paginate adverts that are still open: a dropped posting with a future deadline stays visible until that deadline, marked "no longer on the list page".
   - Dispatching `crawl.yml` on a branch other than main uses `state-test/<branch>` (seeded from `state`), tags its issues with the branch, and doesn't deploy.
   - **robots.txt** is retried like page fetches. When it is still unreachable, the last good copy (kept in state) is used (RFC 9309 permits a cached copy); disallow-all only when there is no copy. The health report shows "skipped: robots.txt unreachable" separately from "skipped: robots.txt disallows". Test cases: IIT Kharagpur and NCBS (the probe keeps its own copies in the Actions cache).
   - **Approach tags: explicit theory cues win.** A group/unit/department name with Theory/Theoretical, or "theoretical … physics" in the title or first ~300 characters, gives Theory with high confidence. A high-confidence Theory posting gets Experimental only from an explicit experimental phrase. Fixtures: UCSD theoretical cond-mat, Academia Sinica Quantum Matter Theory Group, IHES "Postdoctoral position in Physics", Florida theoretical/computational QI.
   - The "Matched:" label leads the match line even when every hit came through a concept.
   - Acceptance: the status page lists every source. Pointing one source at a bad selector on a test branch opens an issue after 3 dispatched runs.

4. **MathJobs, cross-source dedupe and link-outs.**
   - The MathJobs adapter (shared with AJO), the institution alias table, merging duplicates, and the link-out row plus static links.
   - Read the Times Higher Ed ToS and decide whether to include it.
   - **Description similarity.** Title similarity misses some duplicates: the Oxford posting with Mezei, Schafer-Nameki and Sparks appears as INSPIRE "Three Postdoc Positions" and AJO "Postdoctoral Research Associate in Mathematical Physics", both with deadline 30 Nov. Within the institution block, also merge on description similarity (shingles over the first ~300 words) together with the deadline check. Alias "U. Oxford (main)" to "University of Oxford", and use this pair as a test fixture.
   - **Full institution names.** Show INSPIRE institutions by their full names instead of ICN abbreviations like "Bergische U., Wuppertal (main)".
   - Acceptance:
     - A postdoc listed on both INSPIRE and AJO shows once, with both source badges.
     - The Oxford INSPIRE/AJO pair above merges into one posting.
     - A second fixture: NYU's Feinberg fellowship appears as AJO "Postdoctoral Asscociate / Carl Feinberg Institute Fellow" (NYU CCPP) and INSPIRE "Feinberg Postdoctoral Prize Fellowship" (New York U. (main)), both closing 1 Dec. Description shingles merge it the same way as the Oxford pair.
     - The link-out buttons open each board's search with the query already filled in.
   - **How the merge works** (`crawler/lib/dedupe.mjs`).
     - Institutions must agree: the alias table in `config/institutions.yaml`, or a shared distinctive word ("Universität Hamburg" / "University of Hamburg").
     - Deadlines must be within 3 days.
     - Word 3-shingles over the first 300 words must reach a containment of 0.5. That's the share of the smaller set found in the larger, so a trimmed copy of a longer advert counts.
     - Postings merge only across sources, at most one per source per group, best pair first. Title similarity breaks ties, so an institution's near-identical assistant/associate/full-professor ads each pair with their own counterpart.
     - **Templated ads.** When both titles name a subject and the subjects share no word, the texts must be near-identical (0.9). This keeps Caltech's physics and maths searches apart (0.70) and Duke Kunshan's economics and maths searches apart.
     - The merge is recomputed each run and never rewrites IDs; the merged posting keeps the ID seen first. `notDuplicates` in `config/institutions.yaml` blocks a wrong merge.
     - On the 2026-11-22 data it merges 60 pairs. Most are AJO/MathJobs cross-posts, and about 25 are INSPIRE/AJO pairs that share no URL.
   - **Merged titles.** Prefer the one title that names a subject: any `config/fields.yaml` pattern or concept-file term (`search/subject.mjs`). When no title, or more than one, names a subject, the source-priority title stays. The other titles stay searchable (indexed as title text) and show as "Also listed as". Oxford reads "Postdoctoral Research Associate in Mathematical Physics"; NYU stays "Feinberg Postdoctoral Prize Fellowship".
   - **INSPIRE names** come from its institution records: one bulk API request per 100 institutions, cached for 90 days. That gives the full name and the country (INSPIRE jobs have no country). The ICN stays searchable.
   - **Times Higher Education** stays a link-out. Its Website Terms of Use (07 Jul 2026, §10) prohibit "data mining, robot, spider, scraping or similar automated data gathering … for any purpose", and the root robots.txt disallows `/unijobs/jobsrss/*`.
   - **Remembered filters.** The field facet and the approach filter are saved in localStorage, because MathJobs adds about 1,000 maths postings and a physicist should only need to pick Physics once. URL parameters, when present, override the stored choice.
   - **Status page.** A summary line ("5 OK · 1 link-out · 0 warnings · 0 failing"), failing and suspect rows first, each institution's pages grouped under one name, and Last OK kept on one line.
   - **Empty results.** When a search finds nothing, the link-out boards take the result list's place, with the query filled in.

5. **PDF extraction and Indian text heuristics.**
   - `pdftotext` with Content-Type sniffing and the PDF-text cache. Category, deadline and field extraction from the PDF text, with confidence levels.
   - "Image-only PDF" is detected and flagged, ready for OCR later.
   - Acceptance: a Pune ad whose research area appears only in the PDF (e.g. "condensed matter") is found by that keyword, and its result says "matched in PDF".
   - Folded in (2026-11-23):
     - **Schedule.** The 00:47 UTC cron had never fired: 0 `schedule` runs, workflow `active`, Actions enabled, not archived. No cause was confirmed. Changes: a second daily slot 12 h after the first; the keepalive re-enables the workflow only when its state isn't `active` (re-enabling an active workflow on every run was the one suspect found); a "data is N hours old" banner on the search and status pages when the last successful crawl is over 26 h old. Likely cause (found by Bhaskar): GitHub runs a schedule as the user who last committed the cron line, and those commits were authored as `bhaskar@Bhaskars-MacBook-Air.local`, which no account owns. The cron lines were recommitted under the account's noreply address and moved to minute 43 (00:43 and 12:43 UTC).
       Confirmed 2026-11-24: the first scheduled run (#15) fired, about 11.7 h after its 12:43 slot. Decision: keep the two
       slots and no external trigger; revisit only if the status page shows a gap over 26 h in the week to 1 Dec. Any
       commit touching the cron lines must be authored under the linked identity (CLAUDE.md).
       Revisited 2026-11-30 (Phase 8): runs #19–#31 fired every slot, 7.5–10 h late, with no gap over 26 h. An external
       trigger was added anyway as a safety net: a launchd agent on the Mac (`mac/`) dispatches crawl.yml at 06:30 and
       18:30 IST only when the newest successful run on main is over 14 h old and no run is queued. The cron lines stay.
     - **Legacy Hindi fonts.** `crawler/lib/garble.mjs` drops lines whose words are mostly not English (`config/words-en.txt`, generated by `tools/make-wordlist.mjs` from board postings) and that show the Kruti Dev signature (punctuation or a capital inside a word, a capital + "k" matra, a high share of "k"). Applied to PDF text and institute page bodies. Fixture `tests/fixtures/pdf/krutidev.txt`.
     - **Deadlines from text.** `extractDeadlineInfo`: "last date for receipt of applications", "on or before", walk-in dates (the last date in the window), and "within N days of publication" from the posted date at low confidence. Precedence: list/source (high) > page text (medium) > PDF (medium, or low when relative). Cards say "Walk-in interview" and mark text-derived dates with "?".
     - **Snippets** start at the post description ("invites applications", "may attend walk-in interviews", "Post Name"), skipping the letterhead, Advt. No. and date lines and the institute blurb. A one-line page summary is followed by the PDF's description.
     - **Card facts** (`crawler/lib/advert.mjs`), each with a confidence: Advt. No. (also a weak alias `advt:<institution>:<number>` within a source, used only when unique and only for numbers with a year or office code), PI, project title and funding agency, upper age limit(s) with the relaxation sentence.
     - **Caps.** PDFs over 15 MB are skipped (Content-Length or counted while streaming), at most 10 pages are read, at most 3 PDFs per posting and 120 new PDFs per source per run (the rest wait for the next run). Skipped, truncated, image-only and deferred files are in `health.json` (`pdfs`, and `sources.<id>.pdf`) and on the status page.
     - **Result notices** (selected/shortlisted candidates) are recognised and their text is never indexed: it names people, not a position.
     - The PDF text is a fourth index field (`pdf`, bit 8, weight 0.7; `FORM_SHIFT` 4), never shipped. First Pune run: 92 PDFs in 3.5 min, 36 result notices, 1 scan.

6. **All IISERs.** Kolkata, Mohali (RSS), TVM (paginated), Berhampur, Bhopal (partial) and Tirupati (link-out for now), each with a fixture test.
   - Acceptance: the status page shows each IISER as green or as an explicit link-out, and searching "JRF physics" + PhD returns results from at least four IISERs.
   - Folded in (2026-11-23):
     - **PhD / integrated-PhD admissions pages** for every IISER (`admissions: true` sources): PhD category, fields from the departments the call covers ("physics" expands to its subfields), so the calls appear in the general-calls section of a physics topic search. Field tags no longer count as a posting naming a topic. `emptyOk`: an admissions page between rounds is not a breakage, as long as its list markup still matched.
     - **Pagination** (`pages:` in `crawler/lib/listing.mjs`): read until a page has no open advert. A posting missing from a partial read (or aged out of an RSS feed) that is older than the oldest row read is carried forward, not marked gone.
     - **Acceptance** split: "JRF physics" + PhD counts expired postings for the four-IISER check, and separately "physics" + PhD shows at least one open IISER posting.
     - **Smoke checks that depend on what is currently posted** are warnings, not failures, on live runs (`--url`), so a quiet month between admission rounds doesn't turn the smoke test red. Local-build runs and fixture tests stay strict.
     - **Status page:** a source whose PDF backlog exceeds the 120-per-run cap shows "Backfilling, N waiting".
     - Bhopal is a full include (its adverts are under `/assets_external/`, which robots.txt allows), and Tirupati is included through its server-rendered `/jobs/?selected_category=` pages.
     - New adapters: `html-table` (columns by header), `rss`; `html-list` gained blocks with labelled headers ("Advertisement Number: … Last Date: …"), joined titles, filters; `html-page` gained `sections` (one posting per round on a stacked page).

7. **Research institutes.**
   - IISc, ICTS, IOP, SINP, RRI, Bose, IUCAA, TIFR-H, NCRA, ISI Bangalore and ARIES.
   - NISER, JNCASR and IIA are partial. TIFR, HRI, IPR, PRL, IACS, IMSc, ISI Kolkata, CMI and NCBS are link-outs.
   - Acceptance: an IMSc or ICTS postdoc call is searchable, and ARIES' slowness doesn't stall the run (it's watchdog-killed and reported).
   - Folded in (2026-11-24):
     - **Sources as found** (docs/AUDIT.md "Research institutes (Phase 7)"): IOP through its RSS feed (no wp-json adapter);
       ICTS as one source (its postdoc page repeats the opportunities list); ISI Bangalore from its homepage list;
       NISER's real adverts at /career/staff/ft/cr; TIFR-H as small tables, not RSS.
     - **Link-outs:** IACS (robots.txt names its job pages in invalid full-URL `Disallow:` lines; the intent is followed),
       IMSc (Cloudflare challenges Node but not curl on other_positions, and 403'd the postdoc and faculty pages in the
       branch crawl), ISI Kolkata (runner timeouts, like NCBS), CMI (connection refused on 24 Nov). The IMSc and ISI
       Kolkata crawl configs stay in the registry with `enabled: false`, fixture-tested, for when they answer. TIFR, HRI, IPR and PRL moved from static links to `link-out` sources, so the status page lists them.
     - **Per-source headers:** `headers:` may set Accept, Accept-Language and Accept-Encoding only. SINP needs
       `Accept-Encoding: identity`; its server returns 500 to gzip/deflate.
     - **ARIES:** the missing GlobalSign GCC R46 AlphaSSL intermediate in config/ca/; a 5-minute watchdog that now aborts
       the source's requests; a "Last date" in a list title dates the row, so expired rows skip their detail page.
     - **Categories:** Visiting Fellow/Scientist → postdoc (medium); INSPIRE VISITOR → postdoc at an Indian research
       institute or when the text says postdoctoral (`conditional:`); Reader-F, Fellow-E/F/G, Scientific Officer → faculty;
       N-PDF also → fellowship; INSPIRE Faculty → fellowship only.
     - **Rolling calls:** "throughout the year", "all year round", "on a rolling basis", "no last date", "apply … at any
       time" (not the "may be cancelled at any time" small print). A list or board deadline wins; an explicit "last date"
       in the same text wins; otherwise the call is rolling and walk-in or relative dates are ignored. Rolling calls never
       show "possibly closed". `rollingTables` marks a whole table as standing calls (IUCAA).
       Exception (review, 24 Nov): a date that only starts the review ("review of applications will begin on …", "first/full
       consideration", "priority deadline") of a call that runs "until filled" keeps it rolling; the card shows "Rolling
       call · review from <date>". A separate closing date still wins, and a board's deadline field always wins.
     - **Display names:** `display:` in config/institutions.yaml shows a generic name with its city ("Institute of Physics,
       Bhubaneswar") when the ICN, AJO city or country matches; applied after dedupe, the source name stays searchable.
     - **Aliases** for every institute, from INSPIRE's records (name + ICN) and AJO's spellings; dedupe also keys on the
       ICN. IOP's INSPIRE name is plain "Institute of Physics", so only its ICN is aliased (and `display:` adds the city). Commas in aliases are quoted:
       three older entries (ITP-CAS, Caltech, WUSTL) had been split by the YAML flow list, making "Beijing" and
       "St. Louis" aliases on their own.
     - **Smoke:** the Phase 7 listing and the ARIES timing are strict; posting-dependent checks (an ICTS/IMSc postdoc is
       searchable, the ICTS INSPIRE+AJO+ICTS merge, a rolling call) warn on the live site.

8. **IITs.** All 23, re-audited 2026-11-30: per IIT the recruitment page, the sponsored-research office's project
   positions and PhD admissions. 19 included (KGP, Bombay, Madras and Jodhpur each with one page as a link-out); Patna,
   Gandhinagar, Tirupati and Jammu are link-outs.
   - Acceptance: every IIT on the status page shows green, partial or link-out, none in an unknown state, and "Assistant Professor Grade I" maps to faculty.
   - **New adapter `json-api`** for lists a page's own JavaScript loads from a public endpoint (GET, or a read-only POST
     query): KGP and BBS SRIC, IITM IC&SR, IITD IRD, Ropar. Same UA, robots, delays; no cookies. This moved Ropar
     out of Phase 9.
   - **Rules.** IPDF → postdoc + fellowship; Assistant Professor Grade I/II, contract faculty and "teaching position" →
     faculty ("on contract" alone is not); Project/Research Scientist whose advert asks for a PhD → postdoc (medium).
     Rolling faculty adverts read their whole text for departments, so one listing Physics lands in "Open calls".
     A closed cue ("Online application is closed", "Portal is closed", "application window closed on …") expires an
     advert, rolling or not. Special recruitment drives get a "Reserved categories only" badge (medium from the title
     or list text, "?" when only the PDF says so); drives for foreign nationals get "Foreign nationals only". Never
     filtered out.
   - **Large one-page archives** (IITK DoRD, BHU, IITD IRD, Palakkad) are cut with `maxExpiredDays`/`maxAgeDays`/
     `skipOld`; detail pages and PDFs are fetched only for new, open rows, and the 120-PDF cap shows as "Backfilling".
   - Folded in (2026-11-30):
     - **AJO/MathJobs soft deadlines.** A board deadline without AJO's "deadline enforced" star, followed by a later
       "listed until" date, is a review date: the card reads "Rolling call · review from <date> · listed until <date>"
       and the posting expires at listed-until. The star is read once per new job page (at most 150 or 10 minutes per run, since
       AJO's crawl-delay is 5 s; the watchdog is 12 min so the budget ends the read; physics postings first, then the
       soonest upcoming deadline, then past deadlines; the rest backfill; cached in the Actions cache). Text saying review begins on the deadline and runs until filled gives the same
       result before the page is read. MathJobs pages use the same markup.
     - **"Open calls" order** (decided 2026-12-01): deadlines within the next 30 days, then rolling calls, then later
       deadlines, then undated calls; expired last. Sorting rolling calls after every dated call had buried IITB's L-10.
     - **"On contract"** counts as faculty only next to a faculty title (confirmed 2026-12-01).
     - **Mac dispatch safety net** (`mac/`; see Phase 5's schedule note).
     - **Actions on current majors:** checkout v7, setup-node v7, cache v6, upload-artifact v7, upload-pages-artifact v5,
       deploy-pages v5.
     - **Empty by design.** NISER fixed-term (header-only table) and IISER Bhopal (the whole listing commented out)
       get `emptyOk`; issues #12 and #13 close on the next run.

9. **JS-rendered sites.** (In review, 2026-12-01.)
   - **JSON first.** IIT Madras PhD admissions come from the portal's public `api/site-assets` (json-api with
     `single: true`: one object, one posting per admission cycle). No browser.
   - **New adapter `js-rendered`** (`crawler/lib/browser.mjs`): renders the list page in headless Chromium, then hands
     the HTML (or, with `render.capture`, the page's own data response) to an existing parser (`parse:` html-list,
     html-table, html-page or json-api). Detail pages and PDFs stay plain HTTP. Rules:
     - Chromium's headless shell only, installed in the crawl job and cached per Playwright version; launched only when
       a `js-rendered` source runs.
     - Our User-Agent, never HeadlessChrome's. robots.txt is checked for the page and for every script and data request
       it makes (a disallowed request is aborted).
     - Only the document, scripts and xhr/fetch load; images, fonts, media, stylesheets and analytics are blocked.
       The page load runs in the host's queue (per-host gap, crawl-delay).
     - A fresh browser context per page: no cookies or storage kept, no logins. An ordinary visitor cookie lives only
       for that page load. A bot challenge is an error (`BOT_CHALLENGE`) and makes the site a link-out.
   - **Sources.** IIT Tirupati (projects table, faculty advert, MS/PhD admissions: data compiled into the bundle),
     IIT Jammu (faculty, contract/project staff, PhD), IIT Kharagpur faculty and IPDF (the list call needs the session
     cookie the page gives every visitor), IIT Jodhpur project staff (same; empty today, `emptyOk`).
   - **IITB IRCC (checked first) stays a link-out.** `ep.iitb.ac.in/jobsearch` answers HTTP 500 "This browser is not
     supported" to our UA in headless Chromium too; it serves only clients claiming a browser's User-Agent.
   - Folded in: an extension written next to a deadline ("Closing Date 09.05.2026 … Extended to 29.05.2026") now wins
     over the original date (IIT Tirupati faculty; IIT Goa's special drive moves from 31 Mar to 15 Apr 2026).
   - Acceptance: postings from those sites appear, every IIT on the status page is OK, backfilling or a link-out, and
     the crawl stays under 20 minutes.

10. **NITs.** All 31 National Institutes of Technology (31 per the Ministry of Education and the
    NITSER Act's First Schedule, and in JoSAA 2026; no new NIT found on 2026-12-01. Recheck at the start of the phase): Agartala, Allahabad (MNNIT), Andhra Pradesh, Arunachal Pradesh, Bhopal
    (MANIT), Calicut, Delhi, Durgapur, Goa, Hamirpur, Jaipur (MNIT), Jalandhar, Jamshedpur, Karnataka (Surathkal),
    Kurukshetra, Manipur, Meghalaya, Mizoram, Nagaland, Nagpur (VNIT), Patna, Puducherry, Raipur, Rourkela, Sikkim,
    Silchar, Srinagar, Surat (SVNIT), Tiruchirappalli, Uttarakhand, Warangal.
    - Per NIT: the recruitment page (faculty), project positions (sponsored research / R&D office) and PhD admissions,
      audited for robots.txt, ToS and access method in `docs/AUDIT.md`, using the Phase 9 browser where a site needs it.
    - **Announcement-noise filter.** NIT recruitment pages mix adverts with tenders, quotations, GeM/e-procurement
      notices, EOIs, interview schedules and result lists. A shared filter drops them (title and list-text cues), with
      fixtures for each kind.
    - **Corrigenda and addenda.** A notice that extends or changes a deadline ("Corrigendum", "Addendum", "Extension of
      last date") updates its original advert (matched by advert number, else by title and institution) instead of
      becoming a new posting. Applied to the existing IIT and IISER sources too (e.g. KGP's `facAppAddendumJson.htm`).
    - **IITB IRCC** (decided 2026-12-01): pages loaded in Chromium send a Googlebot-style User-Agent that keeps our
      name and the bundled Chrome version (never for Node fetches). IRCC serves it, so `iit-b-ircc` is crawled from
      this phase on (read-only "Start" search; its SAP script needs its stylesheet).
    - Acceptance (Phase 8 style): every NIT on the status page shows OK, backfilling or link-out, none unknown.
      NIT-specific category fixtures and tender-filter fixtures are strict; live-posting checks warn.
    - Outcome (2026-12-01): still 31 NITs (IIEST Shibpur is not one). 62 sources: 27 NITs crawled (jobs lists for
      all 27, PhD pages for 26); link-outs: Hamirpur (deliberate: its robots.txt evidently means to block all crawlers, though `*A` is not
      the RFC 9309 wildcard), Patna (`/api/` disallowed), Manipur and Uttarakhand
      (Cloudflare 403 to GitHub's runners). Jamshedpur and Delhi
      read public JSON; Warangal, Jalandhar and Puducherry are rendered. Andhra Pradesh's careers rows are all inside
      an HTML comment today (`emptyOk`). New: `postedFromUrl: uniqid` (Silchar), `pdf: '@next1'` (Nagaland),
      Unix-millisecond dates in json-api, KGP addenda captured from the same page load (`addenda:`).

11. **OCR for scanned PDFs, plus the notice and health follow-ups from Phase 10.**
    - OCR (`tesseract`, English only) on image-only PDFs. Hindi pages are detected (script detection) and skipped: the
      tokenizer drops Devanagari anyway, and bilingual adverts carry an English page. Pages are rendered at 300 dpi with
      `pdftoppm`. At most the first 3 pages of a PDF and about 40 PDFs per run, scanned NIT adverts first. Cached by URL
      like the pdftotext output. OCR text is indexed at low confidence and never shipped.
    - Corrigenda that match no advert on their own page are matched across all of the institution's sources (Advt. No.
      first, then title) before being dropped from search. Unmatched notices stay in state and are listed on the status
      page. Corrigenda show on their advert's card.
    - Health: one failed run (a timeout, previous postings kept) shows as "Warning"; "Failed" only after 3 failed runs
      in a row, matching the health-issue trigger.
    - Acceptance: a known scanned NIT or IIT advert becomes searchable by a word that appears only in the scan (strict
      fixture test; the live check warns).
    - Outcome (2026-12-01): `crawler/lib/ocr.mjs`. First branch run read 30 scans in 385 s (2 Hindi pages skipped,
      2 result notices dropped), crawl 9.2 min in all; 10 corrigenda matched an advert on another page of their
      institution. OCR deadlines are low confidence and never before the posting date; OCR categories come from the
      scan's opening only, at most two. Found on the way: NIT Karnataka's detail pages carried 9 site-wide menu PDFs
      (fixed; `detail.v` re-reads cached detail pages); the full crawl opened ~180 sources at once and slow hosts
      missed undici's connect timeout (PR #18: 16 at a time, slowest first); html-list didn't treat a commented-out
      list as empty by design (PR #20).

12. **Labelled evaluation and the semantic-matching experiment.**
    - `tools/eval/` (snapshot, pool, label, report; its own package.json for transformers.js) and `eval/` (queries,
      snapshot record, pool, judgements, report; IDs and numbers only). About 25 queries (your areas, condensed matter,
      Indian-style, narrow ones), pooled from the top 15 of v1 lexical, v1 + concepts and embeddings (bge-small, q8);
      a local labelling page (keys 2/1/0) that saves to `eval/judgements.json`; the corpus snapshot frozen outside git
      (`~/.cache/academic-jobs/eval`). Report: P@10, nDCG@10, pooled recall@50 per variant, plus the
      theory/computational/experimental check as a separate small table. An RRF hybrid is scored on the same labels but
      not pooled (a lower bound). The go/no-go is against the best non-embedding variant, reported twice: on every
      labelled query, and leaving out the queries where v1 + concepts finds nothing (decided 2026-12-01).
    - **Outcome (2026-12-01, `eval/report.md`): NO-GO for embeddings.** 11 queries fully labelled (281 judgements with
      the approach check); 6 informative (SYK, OTOC, Floquet, Krylov complexity and non-Hermitian had nothing relevant
      in the pool: the snapshot has no such postings). Over those 6: P@10 lexical 55.0 / concepts 48.3 / upward 48.3 /
      embeddings 23.3; nDCG@10 77.7 / 76.0 / 78.2 / 38.3; recall@50 96.9 / 100.0 / 100.0 / 57.5 (hybrid 100.0, lower
      bound). Both go/no-go lines: embeddings −42.5 points against v1 + concepts. Recall@50 is at its ceiling, so the
      decision rests on precision, where embeddings are also far behind; on "chaos" they put 8 off-topic postings in the
      top 10 (concepts: 1). NO-GO agreed and the cheaper variant dropped (see Matching).
      Approach tag on 26 postings: theory P 69 / R 90, computational 44 / 57, experimental 62 / 80.
      (Upward expansion mixed into the results was measured too and replaced by the related section below.)
    - **Folded in after the labels (2026-12-01), each scored on the same labels (`eval/report.md`, variant `site`):**
      - Literal hits first (`search/query.js` tiers): 0 the typed word itself (exact form, a plural, or a curated
        variant; not a Porter-only conflation like local/localization) in its concepts' fields, ordered as plain
        lexical; 1 hits in the concept's sense (other query words, members); 2 the typed word outside the fields;
        3 the rest. P@10 48.3 → 55.0 (lexical's level), holography 60 → 90, chaos 80 → 90, nDCG@10 77.9 → 82.9,
        recall@50 unchanged at 100 (lenient recall@50 85.7 → 82.7).
      - "localization" is a concept query word (Anderson, MBL, localized states). Off-topic postings in the unfiltered
        top 10: 6 → 4; in-field hits now rank first, then robot/sensor/source localization, then stem-only "local"
        hits. The corpus has only about 6 physics localization postings, so the top 10 can't be cleaner.
      - Related section instead of upward expansion: a concept member with fewer than 3 postings (SYK, OTOC, Floquet,
        Krylov complexity) gets "No postings mention SYK. Related: quantum chaos" as its own section, like Open calls;
        never mixed into the results. `upward` mixing is removed.
      - Computational tag: method cues (code development, scientific software, tensor-network methods, first
        principles, GPU, machine learning, quantum/numerical algorithms) and an `ignore:` list in `config/approach.yaml`
        (resource sentences, unit names: never from a department name). On the same 26: P 44 → 67, R 57 → 86
        (small sample). The 26 cards are a trimmed fixture (`tests/fixtures/approach/labelled.json`). One label was a
        slip (the analog quantum simulator advert is fabrication work: experimental only, relabelled 2026-12-01); with
        it computational is P 67 / R 100 and experimental P 69 / R 82. No further tuning against these 26 cards: with
        this few it would only memorise them. Three documented disagreements remain in the fixture test.
      - "Missing: Krylov" on results when a word matches nothing (display only).
    - Acceptance: you can see the eval report. Embeddings ship only if they clear the bar.

13. **Main-site link.** One line in the homepage header (`_layouts/homepage.html` in `bhaskarspace.github.io`), directly
    under the games link and in its style: "🔎 I also built a search engine for PhD, postdoc and faculty positions, try
    it here →" to `/academic-jobs/`. No separate page. The search and status pages get a footer link back to
    codebpr.com (smoke-checked).
    - Acceptance: codebpr.com shows the link and it opens the search.

14. **Region filter.** Regions as INSPIRE groups them (Africa, Asia, Australasia, Europe, Middle East, North America,
    South America), plus India as its own option (also within Asia).
    - `config/regions.yaml` maps ISO country codes to regions, following INSPIRE's own country/region pairs where its
      feed shows them: Russia → Europe, Israel → Middle East, Turkey → Europe and Middle East (INSPIRE postings give it
      as either). With no country, INSPIRE's region(s) are used as given; a posting with neither (AJO's "VarLoc" or
      "UKWN") appears only under "All regions". The build warns about country codes with no region.
    - Each card ships its region keys (`rn`, computed at build time by `search/regions.js`); several chosen regions
      match any of them; counts per region under the other filters.
    - Multi-select chips, URL parameter `rg=europe,india`, remembered in localStorage like the field filter (the URL,
      even an empty `rg=`, wins).
    - Acceptance: fixture tests for the mapping (Israel, Russia, Turkey, Lebanon, Mexico, an INSPIRE posting with a
      region but no country, "VarLoc"); strict smoke check that India alone shows only Indian postings.
15. **Find a supervisor** (plan approved 2026-12-01 with the decisions below; code starts once the OpenAlex secret is
    confirmed). A page per concept in `concepts/physics.yaml` listing people
    who publish on it now and hold a permanent or faculty-track position, built weekly from INSPIRE (CC0 metadata),
    with OpenAlex evaluated for condensed matter and maths.
    - **What was measured (2026-12-01, project UA, one request every 2 s, 751 requests).** INSPIRE, title or abstract
      matching the concept's query words, earliest date from 2021-12-01, 10 or fewer authors; authors kept when their
      INSPIRE record has a current position ranked SENIOR, JUNIOR or STAFF:

      | Concept | Papers | Authors | Kept | ≥ 2 topic papers | ≥ 3 | SENIOR / JUNIOR / STAFF | With a homepage |
      |---|---:|---:|---:|---:|---:|---|---:|
      | quantum chaos | 2,991 | 5,434 | 692 | 261 | 139 | 491 / 221 / 17 | 349 |
      | holography | 5,742 | 6,192 | 1,330 | 801 | 568 | 922 / 457 / 37 | 651 |
      | many-body localization | 423 | 917 | 71 | 19 | 9 | 42 / 27 / 3 | 36 |
      | topological phases | 2,538 | 4,737 | 409 | 182 | 97 | 283 / 129 / 11 | 190 |
      | superconductivity | 9,877 | 21,293 | 1,571 | 793 | 492 | 1,135 / 415 / 92 | 716 |

      (A person can hold more than one current rank, so the rank columns can add up to more than "Kept".)
      - Most authors have no current rank at all in INSPIRE: 78 % (chaos), 55 % (holography), 87 % (MBL), 86 %
        (topological phases), 89 % (superconductivity). The career filter is reliable where INSPIRE curates people
        (hep-th, gr-qc) and thin elsewhere, which is the case for OpenAlex below.
      - Superconductivity on INSPIRE is mostly accelerator work (superconducting cavities and magnets): restricting to
        arXiv cond-mat* cuts 9,877 papers to 2,106. Every concept is therefore restricted to its `fields` (as arXiv
        categories); the counts above are before that, so the real lists are shorter for cond-mat concepts.
      - Share of a person's recent papers on the topic (20 kept people per concept, spread over the ranking): the
        median is 0.06–0.25; at most 4 of 20 reach one half. "Mainly" at ≥ 50 % would label almost no one.
    - **Data flow.**
      1. One sweep of all recent INSPIRE literature instead of a query per concept and per person: 303,322 papers
         (last 5 years, ≤ 10 authors), read in monthly windows (about 6,000 a month; INSPIRE pages stop at 10,000
         results), 250 per request with `fields=` limited to control number, titles, abstracts, arXiv categories,
         earliest date and author records: about 1,220 requests. It gives each author's total recent papers (the share's
         denominator) for free; the per-person count query would cost one request per person (over 4,000 for the five
         sample concepts alone).
      2. Concepts are matched locally with the site's own matcher (`search/concepts.js`, the concept's query words in
         title or abstract, within the concept's fields), so "holography" means the same here as in the job search.
      3. Author records for people with ≥ 2 topic papers in some concept, 50 per request (`control_number:(… OR …)`),
         `fields=` limited to name, positions, urls and ids. **Author records carry email addresses: the request never
         asks for them, and the build fails if any output file contains an "@"** (`tools/check-emails.mjs` gets a
         `--supervisors` mode).
      4. Institution of the current position → country (INSPIRE institution record, the cache the jobs adapter
         already keeps) → region (`config/regions.yaml`).
    - **Requests and rate limits.** INSPIRE allows 15 requests per 5 s; the project rule is one per host every 2 s,
      which this keeps (decided 2026-12-01). First run: about 1,220 sweep requests plus about 800 author batches ≈ 2,000 requests ≈ 70 min.
      **Measured on the first full read (2026-12-02):** INSPIRE answered in about 5 s per 250-paper page, not 2 s, so
      the sweep alone took 99 min (303,315 papers) and the run hit its 120-minute step limit before the author records.
      Now: the job allows 350 min (GitHub's limit is 360); OpenAlex is read alongside INSPIRE; a cut-short read still
      pushes the months it read, and a full read reuses months read in the last 7 days, so dispatching again resumes.
      First full read ≈ 3 h.
      Weekly after that: re-read the last 3 months (new papers and late metadata, about 75 requests) and a quarter of
      the author records on a rolling cycle (about 200), ≈ 10 min. Responses use conditional requests where INSPIRE
      sends an ETag. Watchdog 90 min; a run that stops part-way keeps the previous week's files.
    - **Schedule.** `supervisors.yml` runs weekly at night UTC (Sunday 01:17; the cron line is committed under the linked
      account, see CLAUDE.md). The first full read is a manual dispatch (`full: true`); scheduled runs are incremental.
      GitHub's scheduler is unreliable here, so the `mac/` agent also dispatches `supervisors.yml` when its newest
      successful run is more than 8 days old (and none is queued or running); like the crawl check, it only dispatches.
    - **Where it lives.** The weekly workflow writes raw per-concept JSON to
      an orphan `supervisors-data` branch (one force-pushed commit, like `state`; never main). The daily `crawl.yml`
      reads that branch and writes `dist/supervisors/<concept>.json`, so the open-positions links and removals are
      always as fresh as the jobs (≤ 12 h). No API call from the browser.
    - **The page** (`supervisors.html?c=holography`, linked from the search page when the query names a concept):
      - each person: name, current institution, region, the numbers ("5 of 14 recent papers on this topic"), "mainly"
        (at least one third of their recent papers) or "partly", the date of their latest topic paper, and links to
        the INSPIRE profile and the homepage (when the record has one). Listed only with ≥ 2 topic papers;
      - order: topic papers, then the latest topic paper's date. Never citations (not fetched at all);
      - the region filter of Phase 14 (same chips, same remembered choice);
      - a toggle "Only institutions with open positions now", from the jobs index (same match as the links below);
      - next to each person, the open positions at their institution from the jobs index (matched with the dedupe
        institution matcher and `config/institutions.yaml` aliases): up to 3 titles, and "N more" linking to the job
        search;
      - a "Request removal" link to a GitHub issue form (label `supervisor-removal`), and `config/supervisors.yaml`
        `exclude:` (INSPIRE author ids), applied both weekly and at every daily build;
      - a line saying where the data comes from and what "kept" means (current SENIOR/JUNIOR/STAFF in INSPIRE).
    - **OpenAlex evaluation** (part of this phase, before shipping it for any concept). For superconductivity,
      topological phases, strongly correlated systems and mathematical physics: works from the last 5 years with
      ≤ 10 authors, restricted to the OpenAlex subfield (Condensed Matter Physics; Mathematical Physics), authors
      aggregated the same way. OpenAlex has no career stage, so "estimated faculty" = a last known institution of type
      education or facility, a first publication at least 8 years ago and ≥ 5 works in the last 5 years; every such
      person carries an "estimated" label. Measured: how many people it adds over INSPIRE per concept, and the
      precision of "estimated faculty" on 30 hand-checked people per concept (homepage says faculty or permanent
      staff). It ships for a concept only if that precision is at least 80 %. The free key (openalex.org/settings/api)
      goes in the repo secret `OPENALEX_API_KEY` (you create it): read only inside `supervisors.yml` as an environment
      variable, sent as the `api_key` parameter, never printed, never in an error message, a URL in a log, a cached
      file name, an artifact or any output (request URLs are logged with the key replaced by `***`; a test checks the
      logger). OpenAlex is read the cheap way: whole subfields (Condensed Matter Physics 3104, Mathematical Physics
      2610) with plain filters, $0.0001 a call, concepts matched locally; search filters would cost $0.001 a call.
      - **Estimated OpenAlex cost** (measured counts, 200 works a call; authors 100 a call):
        - First full read: condensed matter about 250,000 works in 5 years (12,837 in the last 3 months) and
          mathematical physics 92,961 → about 1,720 calls, plus about 200 author calls ≈ **$0.19**.
        - Weekly run: the last 3 months of both subfields (about 90 calls) plus a quarter of the author records
          (about 50 calls) ≈ **$0.015**.
        - The key's allowance is $1 a day. At one call every 2 s the first read takes about an hour, alongside INSPIRE
          (a different host).
    - Acceptance: the five sample concepts have pages; no output file contains an "@"; an excluded INSPIRE id never
      appears; order ignores citations; a person at an institution with open postings shows them; the OpenAlex
      report (people added, estimated-faculty precision) is in the PR.
    - **Found while building (2026-12-01):** in hep-th and math-ph "localization" is mostly supersymmetric
      localization; a trial read listed string theorists first. `config/supervisors.yaml` restricts the localization
      list to cond-mat and quant-ph (the job search keeps the concept file's fields).
    - **Decided 2026-12-01:**
      1. Numbers on every entry ("5 of 14 recent papers on this topic"); "mainly" from one third, "partly" below; only
         people with ≥ 2 topic papers; sorted by topic papers, then recency.
      2. One request every 2 s; weekly at night UTC; the first full read by manual dispatch; the Mac agent dispatches
         when the last successful run is over 8 days old.
      3. You add `OPENALEX_API_KEY`; it is used only inside the workflow and never printed or written anywhere.
      4. The page also gets the Phase 14 region filter and "Only institutions with open positions now".
    - **Decided 2026-12-02** (after the branch test: OpenAlex precision proxy 0.68 for quantum chaos, 0.73 for
      localization):
      1. Keep the 0.8 threshold and ship INSPIRE people only: `config/supervisors.yaml` `openalex.ship: false` keeps
         every OpenAlex row off the site until Phase 17. The weekly read still collects OpenAlex data for it.
      2. A paper counts toward a concept only when its **primary** arXiv category is in the concept's fields; a
         cross-listing does not count (INSPIRE lists the primary category first, checked against arXiv). This removes
         astro-ph and other cross-listed papers for every concept.

16. **Supervisor list accuracy** (decided 2026-12-02, after the first full read listed a solar astronomer fourth under
    quantum chaos and a current PhD student under localization). Rules, not overrides:
    1. **Profile subject check.** When an INSPIRE author record lists arXiv categories, at least one must be in the
       topic's fields (concepts/physics.yaml's, "physics" included: profiles list few, often old, categories, and the
       stricter paper gate dropped Subir Sachdev, hep-th only, from localization on the branch run). Jing-Xiu Wang (1046256) and Zhicheng Tang (1257693)
       are astro-ph only. It also removes Shantanu Basu (1067459, astro-ph only), so his localization override is
       deleted. A record listing no categories passes.
    2. **No current students.** Never list anyone with a current PHD, MASTER or UNDERGRADUATE position, even beside a
       current JUNIOR one (Tang has both).
    3. **Rank not recorded.** A current position with no rank is listed, marked "rank not recorded", when the record
       has an earlier POSTDOC position and no current student or postdoc position (Subhash Mahapatra, 1078082: NIT
       Rourkela, no rank; earlier postdocs at IMSc and Leuven). Author records now keep past ranks and the profile's
       arXiv categories (`AUTHOR_VERSION` 2: every cached record is read again at the next weekly run).
    4. **Review file.** Anyone listable with more than 150 recent papers (≤ 10 authors) goes into `out/review.json`
       and the run summary as a likely merged record. Report only: nobody is removed for it unless rule 1 applies.
    5. **"Open positions here"**: only PhD, postdoc, faculty and fellowship posts in the topic's fields (a post tagged
       only "physics" counts for topics whose fields include physics; a post with no fields never), at the person's
       own institute: unit parts ("Department of Physics") dropped, then the alias table, the same set of name parts,
       or most distinctive words in common, and the same country. A name that is only an umbrella body
       (`config/supervisors.yaml` `umbrellas:`: University of California with no campus, the Chinese Academy of
       Sciences, …) matches nothing. Fixes CAS (30 posts across its institutes), Brandeis (History, a leave
       fellowship), SINP (administrative posts), Penn State showing the University of Pennsylvania's, IHEP Protvino
       showing IHEP Beijing's.
    - **Decided 2026-12-02, after the branch run:**
      1. The profile subject check is skipped for someone with at most 150 recent papers of which at least a third are
         on the topic (their profile is only out of date: Antonio García-García lists nucl-th, with 12 of 25 papers on
         quantum chaos). A merged record (Wang, 14 of 402) is never rescued.
      2. "Rank not recorded" only at an INSPIRE institution of type University or Research Center (not a company,
         not an institution without a record: Shunyu Yao at Anthropic), and with at least 5 recent papers (Pranjal
         Nayak, CERN, 2).
      3. Stale profiles: when both of a person's two most recent papers with an affiliation give an institute other
         than the profile's current one (Piet Brouwer: Cornell in the profile, Freie Universität Berlin on his papers),
         that institute is shown ("from recent papers") and used for the region and the open positions; the rank then
         counts as not recorded, so the limits in 2 apply. Papers now keep their authors' affiliations
         (`MATCH_VERSION` 4: the next weekly run reads every month again, about 3 h, resumable).
    - **Corrected 2026-12-03** (after a hand check of the superconductivity and strongly-correlated removals: mostly
      right, merged records, hep-ex detector work, Rigetti, the hep-ex "Ingo Bloch" at DESY Zeuthen, but it also
      removed theorists who moved into condensed matter): the profile check also passes with a neighbouring theory
      field (hep-th, gr-qc, math-ph, nucl-th, quant-ph), so Subir Sachdev (hep-th), Masatoshi Sato (hep-th) and Heng
      Fan (gr-qc) stay. Profiles only in hep-ex, hep-ph, astro-ph, nucl-ex, physics.ins-det or physics.acc-ph still
      fail. Over 150 recent papers only the topic's own fields count (Jing-Xiu Wang, Hong-Hao Zhang, Xin-Yang Wang
      stay out).
    - **Corrected again 2026-12-03:** physics.ins-det and physics.acc-ph count when a topic lists "physics" (topic papers
      are already primary cond-mat/quant-ph: SRF cavities, superconducting nanowires, quantum logic), except over 150
      recent papers. The concept file's new `except:` key (supervisor lists only) stops "superconducting qubit(s)" and
      "superconducting quantum processor/computer/device/circuit/hardware/chip" counting for superconductivity; those
      papers still count for quantum information.
    - **Corrected 2026-12-05** (after the first read with #42 and #43; you checked the superconductivity and strongly
      correlated top 20s):
      1. **Never an umbrella body on the page.** INSPIRE names some campus records by their system only ("UC, Santa
         Barbara": "University of California, Department of Physics"). Parent links still decide "same institute"; the
         page shows the umbrella with the record's city ("University of California, Santa Barbara"), else the
         position's ICN. Michel Devoret (1967411, SENIOR at UCSB and Yale) showed as "University of California".
      2. **The institution comes from the topic papers**, not the two latest papers overall: the most frequent
         institute on the person's topic papers for that concept (at least 2; else all their topic papers together),
         records of one institute counted together. A current position there is used as it is (Devoret: Yale). An
         institute the profile names only in the past is shown "from recent papers", rank not recorded (Masatoshi Sato,
         1048035: Nagoya in the profile, topic papers at YITP, Kyoto U. his PhD; his latest papers overall are a mixed
         record's). An institute the profile never names, current or past, goes to `out/review.json` (`mixed`),
         and (decided 2026-12-06, after the branch run flagged 25 such people): when the profile's categories pass the
         topic on their own, it is a move INSPIRE hasn't recorded and is shown "from recent papers" (David Schuster:
         Chicago in the profile, Stanford on his papers; Piet Brouwer: Cornell, Freie Universität Berlin); when they pass
         only through the "mainly" exception, the topic papers are probably someone else's and the person is not listed
         for that topic (Jonathan Hays, 1055572: QMUL hep-ex, superconductivity papers at MIT; on the branch run also
         Shanahan, Kulikov, Cheng Li, Laird, Cochran, all hep-ex or nucl-ex profiles). Author records
         keep past institutions (`AUTHOR_VERSION` 3) and institution records their city (cache `inspire-inst:v4`).
      3. **No company-only people.** Anyone whose only current positions are at companies (INSPIRE type Company) is not
         listed, whatever the rank (Silvia Zorzetti, Rigetti). A company post beside an academic or research one is set
         aside and the person listed with the other.
      4. **Corrected again 2026-12-06 (your review of #49): the topic papers always win.** The most frequent
         affiliation on the person's own author entry in their recent topic papers is shown whenever there is one, in
         the profile or not; one paper is enough (the "at least 2" let stale profiles through: Pasquale Calabrese
         showed Pisa, his papers say SISSA; Yang Qi showed Tsinghua, his papers all say Fudan, which his profile never
         names). The profile's current institution is used only when the topic papers carry no affiliation for them.
         An institute the profile never names only adds the person to the review file, and drops those who pass the
         profile check solely as "mainly" (Hays, Kulikov, Cheng Li, Cochran). One institute per person: all their
         topic papers together, whatever the concept (a concept's own few papers can be a mixed record's: Sato showed a
         RIKEN record for superconductivity). Each paper counts once, for the first-listed of the person's best
         affiliations: a section of an umbrella, the umbrella itself (HBNI, AcSIR) or a company gives way to a
         university or institute on the same paper, and authors list their main institute first (Calabrese: SISSA
         first on 35 papers, ICTP on 13; counting every affiliation would show ICTP). A UC campus record is a
         university, not an umbrella part (Zaletel showed LBNL). The umbrella list now carries INSPIRE's full names ("Istituto Nazionale di Fisica Nucleare", CNRS,
         CSIC, Max-Planck-Gesellschaft): before, two INFN sections counted as one institute. UC's La Jolla record
         shows "University of California, San Diego". Also umbrellas (your answer, 2026-12-06): INAF, CNR (CNR-SPIN,
         whose record has no parent link, counts as a part of CNR by its name), CEA, and the degree-granting bodies
         HBNI (DAE institutes: IMSc, HRI, IOP, SINP) and AcSIR (CSIR labs), which ranked as a "university" would
         replace the institute (Sujay Ashok shows IMSc). `displayNames` in `config/supervisors.yaml` shortens a name on
         the page after the open positions are joined: "SISSA, Trieste".
      5. **Decided 2026-12-07 (your answers on #49).** Topic papers of the last 2 years decide first; all 5 years only
         when those carry no affiliation (David Schuster moved from Chicago to Stanford in 2023; 5 years still gave
         Chicago). A tie within the 2 years goes to the institute with more papers over the 5 (Masaki Oshikawa: ISSP, not
         Ohio State on one paper). Known cost: on a mixed record whose recent topic papers are scattered, the newest wins (Sato: one
         paper each at four places since December 2024, so a RIKEN record instead of YITP; he is in the review file).
         Max Planck and CAS institutes rank equal to universities (`peerBodies`): a paper that gives both counts for
         both and the more frequent wins; a tie goes to the more frequent over 5 years, then the one listed first more often. UCAS beside a CAS institute
         stays an umbrella, as HBNI does. New umbrellas: IBS, IN2P3, the Czech and Austrian Academies of Sciences, RIKEN,
         CONICET, UNESP, Academia Sinica (`umbrellaRecords` names the three whose INSPIRE record has no full name); two
         IN2P3 labs (IN2P3 is itself under CNRS) are two institutes. A "Center for ..." directly under RIKEN or IBS is the
         institute, not a unit. `bodyPostings`: a posting by RIKEN itself (SPDR) matches people at any RIKEN centre in
         Japan; a centre's own posting only that centre.
      6. **No blank institutions** (found by the live smoke test after #49): topic papers can point to an INSPIRE
         institution record with no full name; 41 people were shown with no institution. The record's short name
         ("Saitama U.") is shown instead (cache `inspire-inst:v5`). It is never used to compare institutes.
      - The smoke test's source checks warn on one bad run of any kind ("Returned nothing", "Suspect drop", as well as
        a failed fetch): one zero-item run of nit-meghalaya-jobs failed the NIT check on 2026-12-05.
    - Acceptance: strict fixture tests for each rule on those real records and postings; a branch run on quantum chaos
      and localization with the list changes in the PR; live smoke checks that Wang, Tang and Basu are not listed and
      that "University of California" without a campus shows no open positions.

17. **OpenAlex supervisors.** Bring OpenAlex people back, for the fields INSPIRE covers poorly, once "estimated faculty"
    is shown to be right often enough.
    - **Stricter faculty signals:** first paper at least 10 years ago; last or corresponding author on a substantial
      share of their recent papers (the share to be set from the sample below); at least 3 topic papers. These come on
      top of Phase 15's (a university or facility as the last known institution, ≥ 5 works in 5 years).
    - **Precision measured on hand-checked samples,** not INSPIRE ranks (they undercount condensed-matter faculty, so
      they are a poor yardstick): 30 people per concept, drawn at random from those the signals keep, listed with their
      OpenAlex profile and homepage for you to mark "faculty/permanent" or not. A concept ships when at least 80 % are.
    - **If it passes:** OpenAlex people appear in their own collapsed section below the INSPIRE list, "Also working on
      this (career stage estimated from publications)", never mixed into the INSPIRE order. People already in the
      INSPIRE list (same ORCID, or same name and country) are not repeated.
    - **Approach filter** on the supervisor page (Theory / Experiment / Any), decided 2026-12-03, so a theorist can hide
      SRF and detector people without the lists excluding them for everyone:
      - from each person's INSPIRE profile categories: hep-th, gr-qc, math-ph and nucl-th lean theory; hep-ex, nucl-ex,
        physics.ins-det and physics.acc-ph lean experiment;
      - where the categories don't decide (cond-mat, quant-ph, or both kinds listed), the jobs side's approach cues
        (`config/approach.yaml`, `search/approach.mjs`) on the titles of their recent topic papers;
      - each entry shows "theory", "experiment" or both; Any is the default.
    - **A person's institution** (your decision, 2026-12-07; simulated on everyone in the 7 December read):
      1. every affiliation on a paper counts, not only the first-listed (parts of an umbrella still give way);
      2. the profile's current institute wins when it is on as many of the deciding papers as the winner, also where it gave
         way to a university (Millis: Columbia; Marquardt: the Max Planck institute; Brukner: IQOQI). Academy and society
         institutes are real workplaces. An INFN section is not: it is housed in its host university's physics department,
         so the two count as one institute and the university is shown (`hostUniversities`; Amariti: Milan; Nucciotti:
         listed again, at Milano-Bicocca). Between two current positions the papers still choose (Devoret: Yale);
      3. other ties: on two papers or more, the institute on the newer papers (Thomas Iadecola: Ames and Penn State 7 each of
         11, Penn State); on one paper each, the one with more over the 5 years, as before.
      Sen, Neupert, Nam and Finley get no rule of their own: one or two papers, or a possibly mixed record.
    - **Display override** (your decision, 2026-12-07): Masatoshi Sato (1048035) is shown at "YITP, Kyoto University" in
      every topic, because his INSPIRE record mixes several people of that name and no general rule can place him. It is an
      `overrides:` entry with `institution`; the build warns when the record changes, so it can be removed once INSPIRE
      splits it.
    - **Test list:** Immanuel Bloch (MPQ / LMU Munich, cold atoms; OpenAlex A5032954061, ORCID 0000-0002-0679-4759) must
      appear under cold atoms. (The plan first said "Ingo Bloch": Ingo Bloch is the hep-ex physicist at DESY, in INSPIRE
      and OpenAlex alike, whom the Phase 16 profile check rightly removes.) The real one is found only through OpenAlex.
    - **Decided 2026-12-05/06, while building:**
      1. **Topics:** OpenAlex is read for superconductivity, strongly correlated systems, topological phases,
         localization, cold atoms and statistical mechanics only (`config/supervisors.yaml` `openalex.concepts`).
         Subfields read whole: Condensed Matter Physics (3104), Mathematical Physics (2610) and Statistical and Nonlinear
         Physics (3109, new: statistical mechanics). From Atomic, Molecular and Optics (3107, 368,000 works in 5 years,
         mostly photonics and quantum computing) only the topics Cold Atom Physics and BEC (T10425, 9,250) and Quantum
         optics and atomic interactions (T11414, 6,545): Bloch's work is there. Counts on 2026-12-05 (≤ 10 authors,
         5 years): 3104 135,232 (not 250,000 as estimated in Phase 15), 2610 94,347, 3109 164,729.
      2. **Signals:** the first paper from the first year with works in `counts_by_year` (OpenAlex now gives every
         year, so the planned "works outside the last ten years" test never fired); the senior-author signal is one of
         the **last two** authors or a corresponding author on ≥ 25 % of the topic papers (Bloch is last author on 1 of
         23 cold-atom papers and corresponding on 1, but one of the last two on 21: groups often list two PIs last, and
         OpenAlex marks few corresponding authors). Fixed before the sample was drawn; measured on topic papers, so
         full and branch reads agree.
      3. **Sample and marks:** 30 people per topic, drawn at random (seeded) from those kept, by a branch run of
         `supervisors.yml` (artifact `openalex-sample-<run>`, never pushed). You mark them on a local page
         (`tools/supervisors-label/`): faculty or permanent, not, can't tell (counts as not). The marks stay out of git:
         a local file, and an artifact encrypted on your Mac (`supervisors-marks.yml`; the key never leaves it). Git gets
         only each topic's count and precision (`openalex.precision`), and `openalex.ship` lists the topics at ≥ 80 %.
         If a stricter lead share would rescue a failing topic, that needs a fresh sample at that share.
      4. **Approach cues** on a paper: the job search's tagger on title (high) and abstract (medium: two distinct cues
         or more); computational counts as theory; no cue, no tag. People untagged show under Any only.
      5. **Dedupe:** an OpenAlex person is dropped only when they are in *this topic's* INSPIRE list (same ORCID, or
         name and country) or INSPIRE knows them as a student or postdoc; Phase 15 also dropped anyone INSPIRE ranked
         at all, which would have hidden people INSPIRE doesn't list for the topic.
      6. **Never an umbrella:** an OpenAlex person whose last known institution is only an umbrella body ("State
         University of New York", "University of Chinese Academy of Sciences") is not listed (fail reason
         `umbrella`), as for INSPIRE since 2026-12-05; the sample is drawn after this.
    - **Cost (measured counts):** first full read about 410,000 works ≈ 2,050 calls ≈ 70 min beside INSPIRE, ≈ $0.21 plus
      author records; weekly ≈ 105 work calls and ≈ 70 author calls ≈ **$0.02**.
    - Acceptance: the per-topic precision is in the PR (counts and precision only; the marks stay local and in the
      encrypted artifact); `openalex.ship` lists only the topics that passed; no output file contains an "@"; the
      OpenAlex cost per weekly run stays in the plan.

After approval, the first steps are to write this plan to `PLAN.md` and write `CLAUDE.md`. `CLAUDE.md` will cover the layout, `node crawler/run.mjs --source iiser-pune --dry` to run one source locally, the steps for adding a source (registry entry, fixture, test, `docs/AUDIT.md` row), the robots/permission policy, and the rule that state lives on the `state` branch.

## Verification (every phase)
- `npm test` covers the adapter fixtures, date parsing, the category rules, dedupe and the index round-trip.
- `npm run build && npx serve dist` lets you check search locally.
- A Playwright smoke test runs the phase's acceptance queries against `dist/`.
- After merge, run `crawl.yml` by dispatch, check the deploy at codebpr.com/academic-jobs/ and `status.html`, and confirm `main` gained no data commits.
