# Academic Jobs

A static search engine for academic positions (PhD, postdoc, faculty, fellowship). It covers the
open job boards (INSPIRE-HEP, AcademicJobsOnline, MathJobs) and the recruitment pages of Indian
institutes. GitHub Actions does the collection on a daily cron. The site is plain static files at
https://codebpr.com/academic-jobs/, and all searching happens in the browser.

## Plans
- `PLAN.md` holds the source audit, the architecture and the numbered phases. Read it first, and
  update its status line whenever a phase ships.
- `docs/AUDIT.md` is the source audit table. Keep it current whenever a source changes.
- Phases are numbered 1, 2, 3 and so on, with one PR per phase and no lettered sub-phases. If a
  phase is added or dropped, renumber.

## Layout
- `config/sources.yaml`: the source registry, one entry per source or page. Fields are `id`,
  `adapter`, `url(s)`, `institution`, `country`, `runner: actions|mac`, `tls`, `crawlDelay`,
  `permission`, and the parse hints.
- `config/categories.yaml`, `config/institutions.yaml`, `config/linkouts.yaml`: category rules,
  institution aliases (plus `notDuplicates`, to block a wrong merge, and `display`, to show a generic
  name with its city: `crawler/lib/display.mjs`, after dedupe), and the link-out boards (bundled into
  `app.js` at build time). `config/regions.yaml`: ISO country → region for the region filter (`search/regions.js`;
  INSPIRE's region when there is no country). A source with `adapter: link-out` is listed, never crawled.
- `crawler/lib/dedupe.mjs` merges cross-source duplicates that share no URL (institution + deadline
  + description shingles). A rolling call has no deadline: the other copy's deadline must fall by its "listed until"
  date; with no such date there is no date check and the higher similarity bar applies. Run `node crawler/run.mjs --all --dry --verbose-dedupe` to see every merge.
- `concepts/physics.yaml`: the concept/synonym file. A concept's `except:` phrases (supervisor lists only) stop a query
  hit inside them counting (superconductivity: "superconducting qubit" and other quantum hardware). Bhaskar curates it, so keep its comments and
  its ordering.
- `crawler/run.mjs` is the CLI.
  - `crawler/adapters/` has one adapter per *kind* of source: inspire, ajo (which also served
    MathJobs; both link-outs since 2026-12-05, when AJO's feed answered "feature disabled": a link-out keeps its
    cached postings, which expire at their own deadlines), rss, html-list, html-table, html-page, json-api, js-rendered.
    `json-api` reads a list that a page's own JavaScript loads from a public endpoint (GET, or a
    read-only POST query), through the same http.mjs (UA, robots, delays; never cookies); `single: true`
    reads one object as a one-row list. Look for such an endpoint before using a browser.
    `js-rendered` renders the list page in headless Chromium (`crawler/lib/browser.mjs`) and hands the HTML,
    or with `render.capture` the page's own data response, to `parse:` (html-list/-table/-page, json-api);
    detail pages and PDFs stay plain HTTP. Browser rules: the browser UA (see Rules), robots.txt for the page
    and every request it makes, only document/script/xhr/fetch (images, fonts, media, styles, analytics
    blocked; `render.styles: true` admits stylesheets for a page whose script won't run without them), the
    host's rate limit, a fresh context per page (a visitor cookie lives only for that load; nothing kept, no
    logins). `render.click` presses one read-only search button (never a login or a filled-in form). `addenda:` (with `parse: json-api`) captures a second data
    response of the same load and attaches its corrigenda/addenda to rows with the same advert number (IIT KGP). A bot
    challenge (`BOT_CHALLENGE`) or a site refusing the browser UA means link-out. CI installs only Chromium's
    headless shell, cached per Playwright version.
    `crawler/lib/listing.mjs` is their shared loop: pagination (`pages:`, read until a page has no
    open advert), `match`/`exclude`/`skipOld` filters, detail pages, and the carry-forward rule
    for postings on unread pages.
  - Admissions sources (`admissions: true`, `emptyOk: true`) are PhD calls with fixed `fields`;
    they belong in the general-calls section, so field tags never count as naming a topic.
  - `crawler/lib/` holds http (UA, robots, rate limits, conditional requests, timeouts), pdf
    (`pdftotext`), dates, normalize, categorize, dedupe, changes, state and health.
  - Announcements and corrigenda (Phase 10), in `listing.mjs` for every list source: `noise.mjs` drops tenders,
    quotations, GeM/e-procurement, EOIs (unless they name a position), interview/test schedules, shortlists and
    results; `corrigenda.mjs` folds a corrigendum/addendum/date extension into its advert (by advert number, else
    title words) and `normalize.mjs` takes the later date from it. Add a phrase to `noise.mjs` (with a test in
    `tests/notices.test.mjs`) rather than a per-source `exclude:`; `exclude:` is for non-academic posts.
  - html-list extras: `posted:`/`deadline:` selectors, `pdf: '@next'`/`'@next1'` (PDF links after the item),
    `anchor: ref` (rows sharing a title), `postedFromUrl: uniqid` (a PHP uniqid file name dates the row).
- `search/` is shared by the build and the browser: stem, tokenize, concepts, build-index, query.
  The build and the browser must tokenize identically. `search/approach.mjs` (the
  theory/computational/experimental tag, from `config/approach.yaml`) runs only at build time.
- Each build writes `variant-candidates.yaml` to `.out/` and to the site's `data/`, for approving
  variant pairs in batches (into `variants:`, or reject them into `notVariants:`).
- `site/` is the frontend: vanilla JS with no framework, bundled by esbuild into `dist/`. The index ships in two files:
  `data/index.json` (the open postings without their PDF/OCR terms, but with the whole collection's statistics, so every
  default search is complete and scores the same once the rest arrives) and `data/index-pdf.json` (the PDF/OCR terms
  plus the expired and removed postings; merged in the browser by `mergePdfIndex`, which reproduces the full index
  exactly; tested). "Show expired" says so until the second file has arrived. `deferFields` in `buildIndex` picks the
  deferred fields.
- `site/sw.js` (built to `dist/sw.js`, scope /academic-jobs/, after moksha-patam's): both index files from the browser's
  cache at once, revalidated with a conditional request; a newer copy is swapped in when it arrives, and the page shows
  "Data from <time>" while its copy is older than `data/version.json` (the latest build). Page files: network first.
- `crawler/supervisors/` (Phase 15, "Find a supervisor"): `run.mjs` is the weekly read (INSPIRE literature in monthly
  windows + author records; OpenAlex condensed-matter and mathematical-physics works + authors), `aggregate.mjs` the
  pure part (concept matching with the site's matcher, on the paper's primary arXiv category only, counts, "mainly" from one third, ≥ 2 topic papers, current
  SENIOR/JUNIOR/STAFF and no current student position, or an unranked current position after a postdoc ("rank not recorded": a University or
  Research Center, ≥ 5 recent papers); the institution from the person's topic papers whenever they give one (all their topic papers together, one institute per person;
  the last 2 years' papers first, all 5 years only when those give none; the most frequent, one paper enough, every affiliation on a paper counted, but an umbrella or a section of one gives way to a
  university or institute (`peerBodies:` institutes, Max Planck and CAS, rank equal); a tie goes to the profile's current institute, else to the newer papers; an INFN section is one institute with its host university, which is shown (`hostUniversities:`); a current position there is used, any other is shown
  "from recent papers" with the rank not recorded; one the profile never names also goes to `out/review.json` as `mixed`, and the person
  is not listed for the topic when the profile passes it only as "mainly"; the profile's institution only when no topic paper has an affiliation); never an umbrella body on the page (`displayInstitution`: the umbrella plus the record's city), never
  a company-only person (`crawler/supervisors/institutes.mjs`, `aggregate.mjs` `placePerson`); the profile's arXiv categories, when listed, must include one of the topic's fields
  or a neighbouring theory field (hep-th, gr-qc, math-ph, nucl-th, quant-ph; physics.* counts under "physics"; over 150 recent papers the topic's own fields only, without ins-det/acc-ph; skipped for
  ≤ 150 recent papers, a third or more on the topic); more than 150 recent papers goes to `out/review.json`, report only; OpenAlex "estimated faculty"). "Open positions here": PhD/postdoc/faculty/fellowship
  posts in the topic's fields at the person's own institute (`umbrellas:` never match, except a posting by a `bodyPostings:` body itself, RIKEN, at any of its centres). `.github/workflows/supervisors.yml` (weekly, Sunday 01:17 UTC;
  first full read by dispatch with `full`; on a branch it writes `supervisors-test/<branch>` and takes `concepts` for
  a subset read) keeps its data on the orphan `supervisors-data` branch (one force-pushed commit; never main).
  `crawl.yml` reads that branch and `tools/supervisors.mjs` joins it with the open positions into
  `dist/supervisors/`. `config/supervisors.yaml`: `exclude:` (removal requests only), `overrides:` (our per-concept corrections where an
  INSPIRE record is wrong, or with `institution:` the institution shown for a person in every topic; the reason is never shown; the build warns when the record changes; listed in `docs/AUDIT.md`), per-concept `categories:`
  overrides, and `openalex:` (Phase 17): `concepts` (the six topics OpenAlex is read for), `precision` (per topic, only the
  sampled count and precision), `ship` (the topics at ≥ 80 %). OpenAlex people need the strict signals (`strictFaculty`:
  university/facility, ≥ 5 works in 5 years, first works ≥ 10 years ago, ≥ 3 topic papers, one of the last two or
  corresponding author on ≥ 25 % of them), are never someone in the topic's INSPIRE list (ORCID, or name + country),
  and show in a collapsed section below it. The hand check: a branch run writes the sample (artifact only),
  `tools/supervisors-label/label.mjs` (127.0.0.1:4174) takes the marks, `report.mjs --write` the numbers, `--pack` the
  marks encrypted for `supervisors-marks.yml`; marks never in git. The Approach filter (Theory/Experiment/Any, `ap=`):
  profile categories, else the job tagger on the topic papers' title and abstract (`personApproach`). Never an email address (any "@" in the output fails
  `check-emails --supervisors`), never citations in the order, never an API call from the browser. The OpenAlex key
  lives only in the workflow's environment; `openalex.mjs` redacts it from every log line and error.
- `tools/eval/` and `eval/` (Phase 12): the labelled evaluation (see `eval/README.md`). The frozen corpus, vectors and
  model live in `~/.cache/academic-jobs/eval`, never in git; `eval/` holds queries, posting IDs, grades and numbers only.
  `tools/eval` has its own package.json (transformers.js), installed with `npm install --prefix tools/eval`.
- `tests/` runs with `node --test`. `tests/fixtures/` holds saved HTML/JSON/PDF responses for
  each adapter. The repo is public, so trim advert text in fixtures to short excerpts (INSPIRE
  metadata is CC0 and can stay whole).
- `.github/workflows/`: `crawl.yml` (cron and dispatch, crawl → build → deploy Pages artifact),
  `ci.yml`, `probe.yml`.
- `mac/`: a launchd agent (`mac/install.sh`) that dispatches `crawl.yml` on main at 06:30 and 18:30
  IST when the newest successful run is over 14 h old, and `supervisors.yml` when its newest is over 8 days old. It
  only dispatches; it never crawls.

## Commands
- `npm test`
- `npm run build`, then `npx serve dist` to try the search locally.
- Run one source without writing state: `node crawler/run.mjs --source iiser-pune --dry`.
  - `--no-cache` ignores the ETag cache.
  - `--all` runs every source.
  - `--runner mac` runs only the sources marked `runner: mac`.
- Poppler is needed for PDFs, and tesseract for OCR: `brew install poppler tesseract` on macOS (on CI it's
  `apt-get install poppler-utils tesseract-ocr tesseract-ocr-eng tesseract-ocr-osd`). `--no-ocr` skips the OCR pass.

## Adding a source
1. Check its access method (API, RSS or HTML), its robots.txt and its ToS. Add a row to
   `docs/AUDIT.md` with the verdict: include, partial or link-out.
2. If an existing adapter fits, add an entry to `config/sources.yaml`. Write a new adapter only for
   a genuinely new kind of page.
3. Save a fixture to `tests/fixtures/<id>/` and add a test that parses it into the expected
   postings, checking title, deadline and category.
4. Run `node crawler/run.mjs --source <id> --dry` against the live site.

## Rules
- Be polite. Use the UA `academic-jobs/0.1 (+https://github.com/bhaskarspace/academic-jobs/issues)`
  and never put an email address in it. Allow at most one request per host every 2 s, and honour
  robots.txt crawl-delay. Use conditional requests. Fetch detail pages and PDFs only for links not
  seen before.
- **Obey robots.txt strictly.**
  - A site that disallows everything becomes a link-out.
  - If only the PDFs are disallowed, index the list-page text and link to the PDF without
    fetching it.
  - A source's `permission:` field (date, plus who granted it and how) is the only thing that
    overrides robots.txt, and it requires written consent.
- Respect copyright. The public site ships the title, institution, dates, a snippet of at most 240
  characters, the URL, and the inverted index (stemmed terms with no word positions). It never
  ships full ad text or PDF text.
- **Never commit data to `main`.** Persistent state lives on the `state` branch, rewritten each run
  as a single force-pushed orphan commit. If the run can't read the state branch it aborts before
  deploying. Never reset state silently.
- Expired postings are hidden by default and never deleted. A posting with no deadline gets a
  flag; it's never dropped.
- `categories` is a set of `{category, confidence}` entries, never a single value. Every rule that
  fires adds an entry, and every guessed entry carries a confidence flag.
- A posting ID is assigned at first sight and stored in state. Later URLs from other sources are
  aliases pointing at that ID. Never recompute an ID from the current canonical URL, because that
  breaks `firstSeen` and "new since your last visit".
- Per-source `headers:` may set only Accept, Accept-Language and Accept-Encoding (checked in
  `crawler/lib/http.mjs`). Never a browser User-Agent, cookies or a TLS fingerprint on a Node fetch: a site
  that only answers a browser-like client becomes a link-out unless the browser below gets it.
- **Browser User-Agent (pages loaded in Chromium only).** Such a page really is loaded by Chrome, so
  `browserUA()` in `crawler/lib/browser.mjs` sends a Googlebot-style string that keeps our name:
  `Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; academic-jobs/0.1;
  +https://github.com/bhaskarspace/academic-jobs/issues) Chrome/<bundled Chromium version> Safari/537.36`.
  Never drop our name, never claim another Chrome version, and never use this string for Node fetches (those
  send the plain UA above). A site that still refuses it stays a link-out.
  Nor `runner: mac` for a bot-protected site (Cloudflare and the like): reaching it from a home connection
  gets past the protection just as spoofing would. The Mac runner is only for hosts that block no one.
- TLS: some Indian hosts send incomplete certificate chains (`UNABLE_TO_VERIFY_LEAF_SIGNATURE`).
  Fix that by adding the missing intermediate under `config/ca/` (with a row in its README).
  `crawler/lib/ca.mjs` loads it for both the crawler and the probe. Never set `tls: insecure`
  for this.
- Email addresses and URLs in advert text are never indexed (the tokenizer drops them).
- Health: `crawler/lib/health.mjs` (link diffs, removed-from-source, warnings), `tools/health-issues.mjs`
  (issues labelled `source-health`), `site/status.html`. A zero-item run keeps the previous items.
  To test a breakage, dispatch `crawl.yml` on a branch: it uses `state-test/<branch>` and never deploys;
  its built site is kept as the `site-test-<run id>` artifact (7 days) for `tools/smoke.mjs`.
  Delete the `state-test/*` branch and close its `[test: …]` issues afterwards.
- **Cron authorship.** GitHub runs a schedule as the user who last committed the cron line. Any commit that
  touches the cron lines in `.github/workflows/` must be authored as `Bhaskar Shukla
  <134090427+bhaskarspace@users.noreply.github.com>` (the linked account); under any other identity the
  schedule silently stops firing.
- **Smoke checks.** On live runs (`tools/smoke.mjs --url …`), checks that depend on what's currently posted
  (a particular advert, an open admissions round) warn; checks on code behaviour fail. Local-build and
  fixture runs stay strict.
- Cron times are UTC, set on odd minutes, twice a day 12 h apart (00:43 and 12:43). `crawl.yml` runs in concurrency group `crawl` and uploads the state as an artifact on every run. Each crawl run re-enables its own workflow through the API when it isn't `active`, which works
  around the 60-day inactivity rule. The search and status pages warn when the data is over 26 h old.
- PDFs (`crawler/lib/pdf.mjs`): at most 15 MB, the first 10 pages, 3 per posting, 120 new per source per run; text cached
  under `pdf:v<CACHE_VERSION>:<url>` (bump `CACHE_VERSION` to re-extract). The text is indexed as the `pdf` field and never shipped.
  Result notices (selected candidates) are never indexed. Legacy-font (Kruti Dev) lines are dropped by
  `crawler/lib/garble.mjs`; regenerate its word list with `node tools/make-wordlist.mjs` after a full crawl.
- OCR (`crawler/lib/ocr.mjs`, Phase 11) for scanned PDFs (`imageOnly`): pdftoppm at 300 dpi, the first 3 pages; tesseract
  English only, after script detection (`--psm 0`, osd) skips Devanagari pages; if every page is Hindi, page 1 is read in
  English anyway (two-column notices). Only lines with mean word confidence ≥ 65 are kept (English OCR of Devanagari
  reads 7–56), then the garble filter. At most 40 PDFs (and 8 minutes) per run,
  run-wide after every source has crawled, open adverts only, scanned NIT adverts first, then the soonest deadline; the
  rest show as "Backfilling". Cached under `ocr:v2:<url>`. The text is indexed as the `ocr` field (the PDF's bit, half its
  weight; the card says "scanned PDF, read by OCR"), gives only low-confidence deadlines and categories (the latter only
  when nothing beyond "other" fired), and is never shipped. OCR fixtures are image-only PDFs of short excerpts, made with
  `tools/make-scan-fixture.mjs`.
- Card facts (`crawler/lib/advert.mjs`: Advt. No., PI, project/funding, age limit) and text-derived deadlines carry a
  confidence; the card marks anything not from the list page with "?".
- AJO/MathJobs deadlines: a deadline without the job page's "deadline enforced" star, followed by a later "listed
  until" date, is a review date (rolling, expires at listed-until). Each new job page is read once (at most 150 or 10 minutes per run,
  since AJO's crawl-delay is 5 s; watchdog 12 min, so the budget ends the read; physics postings first, then the
  soonest deadline; cached as `ajo-enforced:v1:<url>`); the rest show as a backlog on the status page.
- Relevance order (`search/query.js`, Phase 12): literal hits first, in tiers. Tier 0 is the typed word itself (exact
  form, a plural, or a curated variant; not a Porter-only conflation) in its concepts' fields, ranked as plain lexical.
  Then hits in the concept's sense, then the word outside the fields, then the rest. A concept member with fewer than
  3 postings ("SYK") gets a separate "Related: <concept>" section, never mixed into the results. Measure ranking
  changes with `node tools/eval/report.mjs` on the existing labels.
- "Open calls" order (`search/query.js`): deadlines within 30 days, then rolling calls, then later deadlines, then
  undated; expired last.
- Special recruitment drives (`crawler/lib/eligibility.mjs`) are flagged on the card, never filtered out. A closed
  cue ("Online application is closed", "Portal is closed") expires an advert even when it is rolling.
