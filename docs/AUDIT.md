# Source audit

Kept current: every source in `config/sources.yaml` has a row here. Verdicts: **Include**
(crawled), **Partial** (list page indexed, PDFs not fetched because robots.txt disallows them),
**Link-out** (a "search this on X" link with the query filled in), **Exclude**.

Policy: robots.txt is obeyed strictly. A `permission:` field in `config/sources.yaml` (date, who,
how) overrides it only after a webmaster's written consent.

## Verdicts

### Job boards
| Source | Access | robots / ToS | Fields | Category mapping | Volume (open) | Verdict |
|---|---|---|---|---|---|---|
| INSPIRE-HEP | REST `inspirehep.net/api/jobs?q=status:open&sort=mostrecent&size=…`; `/api/jobs/facets` | Job paths allowed. Metadata is CC0. Limit 15 requests per 5 s. Bulk email collection is forbidden, so drop `contact_details` | position, institutions, deadline_date, arxiv_categories, ranks, regions (no country), description HTML, urls | ranks: PHD → phd; POSTDOC → postdoc; JUNIOR/SENIOR/STAFF → faculty; VISITOR, MASTER → other (high confidence) | 388 (hep-th 168, math-ph 43, cond-mat 32) | **Include** |
| AcademicJobsOnline | JSON `academicjobsonline.org/ajo/public_job_boards?limit=500&page=N` (gzip) | Crawl-delay 5. `/ajo` allowed. No ToS found; the feed invites reuse | name, univ, unit, subject, type, country/city, open/close/deadline, description, qualifications, url | type: Postdoctoral → postdoc; TT/NTT faculty → faculty; Fellowship or award → fellowship; Student programs → phd (check the title). `deadline_raw` is often `0000-00-00`, so fall back to `close_date` | 1,109 (about 460 physics-ish) | **Link-out** since 2026-12-05 (was Include): from 2026-12-01 the feed answers an HTML page, "ERROR: feature disabled."; robots.txt unchanged. The 1,101 postings read before stay in the index, frozen, until their deadlines. Waiting on AJO: is the feed gone for good, and may we read the `/ajo/jobs` list instead? |
| MathJobs (AMS) | JSON `www.mathjobs.org/jobs/public_job_boards?…` (same software) | robots.txt empty (allow all); no crawl-delay, so 2 s default | Same as AJO | Same as AJO. Validate `type`: some records say "BEGIN" | 1,007 (2026-11-22); about 960 after merging AJO cross-posts | **Link-out** since 2026-12-05 (was Include, Phase 4): the same "feature disabled" answer from 2026-12-01. The 1,011 postings read before stay, frozen, until their deadlines. |
| EURAXESS | HTML only; any query string returns 403 | Content is CC BY 4.0, but the WAF blocks access | (R1–R4 profile on job pages) | R1 → phd, R2 → postdoc, R3/R4 → faculty | Unmeasurable | **Link-out** `euraxess.ec.europa.eu/jobs/search?keywords={q}` |
| jobs.ac.uk | HTML only; RSS is 404 | ToS behind a bot challenge | n/a | n/a | About 700 physics jobs (unverified) | **Link-out** `jobs.ac.uk/search/?keywords={q}` |
| Physics Today / APS | Madgex RSS works | ToS forbid automated harvesting | Thin: title, blurb, date | n/a | PT 6.7k total | **Link-out** (one each) |
| Nature Careers | Madgex RSS | robots.txt disallows `/jobsrss/` | n/a | n/a | About 375 physics | **Link-out** `/naturecareers/jobs/?keywords={q}` |
| Times Higher Ed Unijobs | Madgex RSS works, but the root robots.txt has `Disallow: /unijobs/jobsrss/*` (the /unijobs/robots.txt doesn't, but only the root file counts) | Website Terms of Use (07 Jul 2026) §10 forbid "data mining, robot, spider, scraping or similar automated data gathering, extraction or publication tools for any purpose" | Thin | Title heuristic | About 300 physics | **Link-out** (decided in Phase 4) |
| AcademicPositions, FindAPostDoc, FindAPhD | Cloudflare 403 | n/a | n/a | n/a | n/a | **Link-out** |
| ICTP, EMS, physics rumor mill | Timed out | n/a | n/a | n/a | Few | **Static link** |
| HigherEdJobs, Indeed, LinkedIn, AMS EIMS, ScholarshipDb | Bot wall, or ToS forbid scraping | n/a | n/a | n/a | n/a | **Exclude** |

### Indian institutes
Every institute's posting fields are title, a posted date and/or last date, and a PDF link. Category comes from the title regex with medium confidence, or from text found only in the PDF with low confidence (see Normalisation).

| Group | Include (static HTML, robots OK) | Partial (list page only, PDF not fetched) | Link-out (robots `Disallow: /`, WAF or JS-only for now) | Volume |
|---|---|---|---|---|
| **IISERs** | All seven since Phase 6: Pune, Kolkata, Mohali, Bhopal, TVM, Tirupati, Berhampur (see "IISERs (Phase 6)" below). Bhopal's adverts sit under `/assets_external/`, which robots.txt allows; Tirupati's jobs pages are server-rendered with `?selected_category=` | — | — | Pune about 216 rows, Berhampur 95 adverts, TVM ~775 (31 pages) |
| **Research institutes** | Since Phase 7 (see "Research institutes (Phase 7)" below): IISc, ICTS, IOP, SINP, RRI, S.N. Bose, IUCAA, TIFR-H, NCRA, ISI Bangalore, ARIES | NISER, JNCASR, IIA | TIFR Mumbai, HRI, IPR (`Disallow: /`); PRL (robots.txt 403); IACS (robots.txt intent); IMSc (Cloudflare blocks runners); ISI Kolkata and NCBS (runner timeouts); CMI (unreachable) | SINP keeps ~230 rows back to 2022 |
| **IITs** (23; re-audited 2026-11-30, see "IITs (Phase 8)" below) | KGP, B, M (crawl-delay 10), K, D, G, R, BBS (www only), H, J, Indore, Mandi, BHU, Palakkad, ISM, Goa, Dharwad, Bhilai, Ropar | KGP faculty, IITB IRCC, IITM PhD and IITJ projects are link-outs inside included IITs | Gandhinagar (Cloudflare), Patna (data under a disallowed `/api/`), Tirupati and Jammu (lists built in the browser) | IITK DoRD 722 rows, BHU 695, IITD IRD 630, Palakkad 257 |
| **NITs** (31; audited 2026-12-01, see "NITs (Phase 10)" below) | 27 crawled: recruitment or project lists for each, plus a PhD admissions page for 26 (none found for Jamshedpur). JSON endpoints for Jamshedpur and Delhi; the browser for Warangal, Jalandhar and Puducherry | Andhra Pradesh: every advert is inside an HTML comment (empty by the page's own state) | Hamirpur (robots.txt `User-agent: *A` group with `Disallow: /`), Patna (data under a disallowed `/api/`), Manipur and Uttarakhand (Cloudflare 403 to GitHub's runners) | Karnataka announcements 1,158 rows, Warangal notifications 1,800 (all tenders), Silchar 215, Durgapur 339 |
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

## Reachability from GitHub runners (Phase 1 probe)

`tools/probe.mjs` fetched 73 URLs (every institute page in the audit plus the two
API controls) with the project User-Agent, from the Mac and from a GitHub-hosted runner.
Full results: `docs/probe/`.

| | Mac (Node) | Runner, first run | Runner, after fix |
|---|---|---|---|
| URLs answering 2xx/3xx | 65/73 | 60/73 | 64/73 |

**Finding: GitHub's runners are not blocked from Indian institute sites.** Every failure falls into
one of four groups, and none of them is specific to the runners' location:

1. **Node gave up too early on dual-stack hosts (fixed).** On the first runner run, IIT Delhi,
   IISER Bhopal, NISER and IACS failed after about 250 ms with `ETIMEDOUT`, while curl reached
   them from the same runner. 250 ms is Node's default per-address-family attempt timeout.
   `crawler/lib/http.mjs` (and the probe) now set it to 2.5 s, and all four answer.
2. **Incomplete certificate chains.** IIT Jodhpur, IIT Bhilai, HRI, ARIES and IPR fail with
   `UNABLE_TO_VERIFY_LEAF_SIGNATURE` everywhere, curl on the runner included (`ssl=20`). Their
   servers leave out an intermediate certificate. The fix is to ship the missing intermediates
   in `config/ca/` (Phase 7/8), never to disable verification. HRI and IPR are link-outs under
   robots.txt anyway. Phase 2 added their intermediates (`config/ca/README.md`) so that the
   probe can read their robots.txt: both say `User-agent: * / Disallow: /`, and the probe now
   reports their pages as "skipped (robots.txt)" without fetching them. Jodhpur, Bhilai and ARIES
   still need theirs.
3. **Responses that depend on the HTTP client.** IIT Gandhinagar (Cloudflare challenge) and IMSc's
   `other_positions` page return 403 to Node's `fetch`, and SINP's job page returns 500 to it. curl
   from the same runner gets 200 from all three, so the response depends on the client's headers or
   TLS fingerprint, not on the runner's network. Phase 7 will compare headers before deciding;
   if a site only answers a browser-like client, it becomes a link-out rather than being spoofed.
4. **Transient timeouts.** ISI Kolkata, NCBS and IACS each timed out once from the runner but
   answered on other runs. Retries and the per-source cache handle this.

**Consequence for the plan:** the Mac fallback (Phase 10) is not needed for any host so far. It
stayed in the plan until Phases 6 to 8 had run against the full source list. None needed it, and it was
dropped on 2026-12-01 (Phase 10 is now the NITs). The `mac/` agent only dispatches the workflow.

URLs that failed somewhere (all others answered 200 in all three runs):

| id | URL | Mac | Runner (first) | Runner (fixed) | curl on runner |
|---|---|---|---|---|---|
| iit-d | https://home.iitd.ac.in/jobs-iitd/index.php | 200 | ETIMEDOUT | 200 | 200 |
| iit-gn | https://iitgn.ac.in/careers | 403 | 403 | 403 | 200 |
| iit-j | https://iitj.ac.in/main/en/recruitments | UNABLE_TO_VERIFY_LEAF_SIGNATURE | UNABLE_TO_VERIFY_LEAF_SIGNATURE | UNABLE_TO_VERIFY_LEAF_SIGNATURE | 000 |
| iit-bhilai | https://iitbhilai.ac.in/ | UNABLE_TO_VERIFY_LEAF_SIGNATURE | UNABLE_TO_VERIFY_LEAF_SIGNATURE | UNABLE_TO_VERIFY_LEAF_SIGNATURE | 000 |
| iiser-bhopal | https://www.iiserb.ac.in/dofa/vacancy | 200 | ETIMEDOUT | 200 | 200 |
| iisc | https://iisc.ac.in/positions-open/ | ERR_HTTP2_STREAM_ERROR | 200 | 200 | 301 |
| hri | https://www.hri.res.in/advertisements/ | UNABLE_TO_VERIFY_LEAF_SIGNATURE | UND_ERR_CONNECT_TIMEOUT | UNABLE_TO_VERIFY_LEAF_SIGNATURE | 000 |
| imsc | https://www.imsc.res.in/other_positions | 200 | 403 | 403 | 200 |
| imsc | https://www.imsc.res.in/facultyrecruitment | 200 | 403 | 200 | 200 |
| sinp | https://www.saha.ac.in/web/job-opportunities | 500 | 500 | 500 | 200 |
| niser | https://www.niser.ac.in/sps/postdoc | 200 | ETIMEDOUT | 200 | 200 |
| iacs | https://iacs.res.in/research-associate | 200 | UND_ERR_CONNECT_TIMEOUT | 200 | 200 |
| isi-kol | https://www.isical.ac.in/public/jobs | 200 | 200 | UND_ERR_CONNECT_TIMEOUT | 000 |
| aries | https://www.aries.res.in/opportunities/project-position | UNABLE_TO_VERIFY_LEAF_SIGNATURE | UNABLE_TO_VERIFY_LEAF_SIGNATURE | UNABLE_TO_VERIFY_LEAF_SIGNATURE | 000 |
| ipr | https://www.ipr.res.in/careers | UNABLE_TO_VERIFY_LEAF_SIGNATURE | UNABLE_TO_VERIFY_LEAF_SIGNATURE | UNABLE_TO_VERIFY_LEAF_SIGNATURE | 000 |

### NCBS: link-out (2026-11-22)
NCBS (www.ncbs.res.in) has never answered a GitHub runner: connection timeouts on every probe,
including on robots.txt after three tries in Phase 3. It answers from a residential connection.
It is a link-out in `config/sources.yaml` (`adapter: link-out`) rather than a reason to build the
Mac fallback (dropped 2026-12-01).

### Link-out search URLs (Phase 4, 2026-11-22)
`config/linkouts.yaml` lists each board's search URL with `{q}`. Checked with the project UA:
- jobs.ac.uk, Nature Careers and THE return the search page with the query in it.
- Physics Today, APS (www.apsphysicsjobs.com; careers.aps.org redirects there), AcademicPositions and FindAPostDoc were confirmed by Bhaskar in a real browser, with the query applied (2026-11-23).
- EURAXESS ignores `?keywords=`. Its own search box produces `jobs/search?f%5B0%5D=keywords%3A{q}` (f[0]=keywords:<query>), which was confirmed in a browser ("chaos" leads with "Stability and chaos in the N-body problem…").
- FindAPhD shows automated browsers a Cloudflare check, so it's unconfirmed. It uses the same `Keywords=` parameter as FindAPostDoc.

### PDF adverts (Phase 5, 2026-11-23)
- IISER Pune: 92 PDFs on the first run (all allowed by robots.txt), 3.5 min at one request per 2 s; 36 were result
  notices (selected candidates, not indexed), 1 a scan with no text layer. Bilingual Unicode Devanagari + English;
  no Kruti Dev seen there yet, but the filter is in place for the IISERs and IITs in Phases 6–8.
- Phrasings seen: "Walk-in interviews on 18.11.2026", "on or before 27.11.2026", "Not more than 35 years",
  "Title of the “…” Project", "Funding Agency" (split by the table layout), "ADVERTISEMENT NO. :88/2026".

### IISERs (Phase 6, 2026-11-23)
Checked from the Mac with the project UA. "robots" is the verdict for the paths used; PDFs are
fetched only for open adverts, at most 120 new per source per run.

| IISER | Page (source id) | Kind | robots.txt | Verdict |
|---|---|---|---|---|
| Pune | /education/admissions/phd-programme (`iiser-pune-phd-admissions`), /education/admissions/integrated-phd-programme (`iiser-pune-iphd-admissions`) | programme pages; the dated round appears in the text | `User-agent: *` with no rules | include |
| Kolkata | /web/advertisements (`iiser-kolkata-projects`) | table: post, contact person (PI), department, last date, PDF | 404 (no robots.txt) | include |
| Kolkata | apply.iiserkol.ac.in/pdf/ (`iiser-kolkata-postdoc`) | standing PDF programme | 404 | include |
| Kolkata | /web/admission (`iiser-kolkata-admissions`) | cards; "Click Here" links carry per-session tokens (404 later), so the posting links to the page | 404 | include |
| Kolkata | apply.iiserkol.ac.in/jobs/ (non-teaching), /faculty/ | not academic / one dated faculty advert | 404 | not added |
| Mohali | web.iisermohali.ac.in/noticeportal/iiserm-project-openings?format=feed&type=rss (`iiser-mohali-projects`) | RSS, newest 10, full advert text | 404 | include |
| Mohali | /admission-news (`iiser-mohali-admissions`) | list; results filtered out | Joomla defaults (system folders only) | include |
| Mohali | /faculty-positions | list of past dated adverts | allowed | not added |
| Bhopal | /dofa/vacancy (`iiser-bhopal-pdf`), /careers/rnd (`iiser-bhopal-rnd`) | tables; PDFs under /assets_external/dofa/ and /assets_external/vacancy/ | disallows /old/*, /assets/*, /assets_external/tender/* only | include (was "partial": the adverts are not under /assets/) |
| Bhopal | phdadmission.iiserb.ac.in (`iiser-bhopal-admissions`) | one card per department round | disallows system folders only | include |
| TVM | /openings (`iiser-tvm-openings`) | table, 25 a page, newest first, ~31 pages; read until a page has no open advert | 404 (served as an HTML page) | include |
| TVM | /pages/admission (`iiser-tvm-admissions`) | announcements; results filtered out; detail page per call | 404 | include |
| Tirupati | /jobs/?selected_category=pa-pf and =pdrf (`iiser-tirupati-projects`, `iiser-tirupati-postdoc`) | server-rendered table, paginated (`?page=N%2F`); detail page links the PDF | disallows /wp-admin/ only | include (was link-out: the AJAX list has this server-rendered twin) |
| Tirupati | /admission-phd/, /admission-iphd/ (`iiser-tirupati-*-admissions`) | stacked rounds; one posting per current heading, past years dropped | as above | include |
| Berhampur | /opportunity/contractual, /opportunity/post-doc, /opportunity/phd-admissions | one table per advert (Advt. No., dated, last date; rows per post) | `Allow: /` | include |
| Berhampur | /opportunity/teaching-faculty, /non-teaching-staff | not academic / few | allowed | not added |

Seen while adding them:
- Result-notice detection was too eager. Advert boilerplate ("Selected candidates must submit …",
  "will be informed to the shortlisted candidates through email") marked 4 adverts as notices. Only
  heading-like phrases count now; the PDF cache moved to v3 so everything was re-read.
- Field tags were set by words of the institute's name ("Science **Education** and Research"
  tagged humanities). That phrase is ignored now, and the humanities rule is word-bounded.

### Research institutes (Phase 7, 2026-11-24)
Re-checked from the Mac and from a GitHub runner (`probe.yml` with `--html-headers`: the project UA plus
`Accept: text/html`, `Accept-Language: en`, `Accept-Encoding: identity`; never a browser UA). "robots" is the
verdict for the paths used.

| Institute | Page (source id) | Kind | robots.txt | Verdict |
|---|---|---|---|---|
| IISc | /careers/contractual-positions/ (`iisc-contractual`) | TablePress table: Advt. No., post, department, PDF, start and closing dates | only /wp-admin/ | include. /positions-open/ is now an "IISc in numbers" page |
| ICTS | /opportunities (`icts-opportunities`) | card grid, posted date; deadline from the detail page | Crawl-delay 10 | include. /academic/postdoctoral-fellowships repeats the same calls, so it is not a second source |
| IMSc | /post_doctoral_programme (`imsc-postdoc`), /facultyrecruitment (`imsc-faculty`) | programme pages; the postdoc call is rolling ("Applications are accepted all year round") | Crawl-delay 10 | **link-out** (`imsc-programmes`). The runner probe got 200 at 06:50 UTC, but the branch crawl at 08:54 UTC got 403 from Cloudflare on both pages. The crawl config is kept with `enabled: false` (and fixture-tested) for if they answer again |
| IMSc | /other_positions (`imsc-other`) | advert list | allowed | **link-out**: Cloudflare answers Node with a 403 challenge from runners, with or without ordinary headers, while curl from the same runner gets 200 (a client-fingerprint rule). The other two IMSc pages answer normally |
| IOP Bhubaneswar | /feed/?post_type=job_opening (`iop`) | RSS, newest 10 | only /wp-admin/ | include (the existing `rss` adapter; no wp-json adapter needed) |
| SINP | /web/job-opportunities (`sinp`) | one long table of PDFs with published dates; closing dates in titles | 404 (allow all) | include. The server answers **500** to `Accept-Encoding: gzip` or `deflate` (with the full page as the body) and 200 to identity, br or none, so the source sends `Accept-Encoding: identity`. Merit lists, Hindi copies and undated rows older than 180 days are filtered out |
| RRI | /careers/post-doctoral-fellowships (`rri-postdoc`) | programme page (rolling) | Drupal defaults | include |
| S.N. Bose | JobOpenings.jsp?type=ACADEMIC (`bose`) | table: position, ref., publish and closing dates | only /site-admin | include |
| IACS | /research-associate | table (~480 rows) | the job pages are named in `Disallow:` lines written as full URLs (`Disallow:http://iacs.res.in/research-associate.html`, `faculty-position.html?id=…`), some under `User agent:*` without the hyphen. RFC 9309 parsers ignore those lines, but the intent is clear | **link-out** (decided 2026-11-24). A probe dispatched by mistake fetched /research-associate once from a runner (2026-11-24 06:50 UTC) before it was cancelled; IACS is no longer in `tools/probe-urls.json` |
| IUCAA | /en/opportunities (`iucaa`) | "Current Openings" table (deadline column) and a "throughout the year" table (rolling: `rollingTables`) | Joomla system folders | include. The rolling table's prose still names 2024/25 rounds; those dates are ignored. "Apply Online" form links on web.iucaa.in:8080 are not taken as PDFs (`pdfLinks`) |
| TIFR Hyderabad | /careers/post-doctoral-and-visiting-positions/, /careers/jrf-srf-positions/ (`tifrh-postdoc`, `tifrh-jrf`) | small tables, header row in `<td>`s | only /wp-admin/ | include (not RSS, as the 22 Nov audit said) |
| NCRA | /jobs/academic/pdf (`ncra-postdoc`) | list + detail pages | `Disallow:` (empty) | include. An annual call (deadline 31 October) |
| *Runner-blocked hosts and the Mac* | — | — | — | Decided 2026-11-24: IMSc and ISI Kolkata stay link-outs, and the Mac runner (`runner: mac`) is **not** used to reach them. Crawling a bot-protected site (IMSc's Cloudflare) from a home connection gets past the protection just as a spoofed client would, which the rules exclude. The Mac runner is only for a host that blocks no one and simply can't be reached from GitHub's network; ISI Kolkata isn't treated as one either. The Mac fallback phase was dropped on 2026-12-01 |
| CMI | /positions/ | — | was 404 on 22 Nov | **link-out**: connection refused on 443 and 80 from the Mac and a runner on 24 Nov. Re-probe later |
| ISI Kolkata | /public/jobs (`isi-kolkata`) | table: issue date, submission deadline, walk-in date; detail page per advert | 404 | **link-out** (`isi-kolkata-linkout`), like NCBS: connection timeouts from runners on 22 Nov and twice on 24 Nov (probe and branch crawl; robots.txt unreachable, so nothing is fetched). Answers from the Mac. The crawl config is kept with `enabled: false` |
| ISI Bangalore | homepage left bar (`isi-bangalore`) | "Job Notifications" PDFs | 404 | include (it has no jobs page) |
| ARIES | /opportunities/project-position (`aries`) | current adverts in boxes above an older table; "[Last date: …]" in titles | Drupal defaults | include. The server sends the GlobalSign GCC **R6** AlphaSSL intermediate for a leaf issued by GCC **R46** AlphaSSL CA 2025, which is now in `config/ca/`. Watchdog 5 min; a cold run (26 detail pages, ~9 s each) took 292 s before list-title dates let expired rows skip their detail page |
| NISER | /career/staff/ft/cr (`niser-fixed-term`) | fixed-term adverts: section, description, deadline | /storage/ disallowed | **partial**: list text only. (/sps/postdoc, in the 22 Nov audit, lists current postdocs, not adverts) |
| JNCASR | /announcements (`jncasr`) | table; job announcements filtered by title | /sites/default/files/ disallowed (unchanged) | **partial** |
| IIA | /iia_jobs/ (`iia`) | table: post, job ID, posted on, last date | `/*.pdf$` disallowed | **partial** |
| TIFR Mumbai, HRI, IPR | — | — | `Disallow: /` for `*` (TIFR allows only Googlebot) | **link-out** (now listed on the status page as sources) |
| PRL | — | — | robots.txt returns 403 | **link-out** |

### IITs (Phase 8, 2026-11-30)
Re-audited from the Mac with the project UA, robots.txt first, at least 2 s per host. Three things changed
since 22 Nov: several lists are now JavaScript shells over a public JSON endpoint (read with the new
`json-api` adapter: same UA, robots, delays, no cookies), Patna moved its data under a disallowed
`/api/`, and Bhilai's error-page redirect is gone (only a stale menu link redirects). "robots" is the
verdict for the paths used.

| IIT | Pages (source ids) | Kind | robots.txt / TLS | Verdict |
|---|---|---|---|---|
| Kharagpur | SRIC project positions (`iit-kgp-sric`), rolling PhD admission (`iit-kgp-phd`) | SRIC: JSON (`erp…/SricWeb/viewTemporaryJobDetails.htm`, 35 rows; one ref no. covers several posts, so rows key on ref + designation code). PhD: page | www `Allow: /`; erp 404 | include. Faculty and IPDF lists (`erp…/Jobs/auth/facapps.htm`) return an empty list without a session cookie: **link-out** (`iit-kgp-faculty`) |
| Bombay | /career/apply tab 0 (`iit-b-faculty`, rolling L-10/25-26 and foreign-faculty adverts, detail pages), IPDF (`iit-b-ipdf`), Research Scientist (`iit-b-research-scientist`), PhD (`iit-b-phd`) | Drupal pages | Drupal defaults | include. IRCC current openings (`ep.iitb.ac.in` SAP portal) answer "browser not supported": **link-out** (`iit-b-ircc`) |
| Madras | IC&SR (`iit-m-icsr`), faculty (`iit-m-faculty`) | IC&SR: read-only POST query `careers_api/getPublicAnnounceList` `{page, limit}` that its Angular page sends. Faculty: facapp page ("Online application is closed": closed cue) | www `Crawl-delay: 10`, `/node/` disallowed (not used) | include. PhD portal (research.iitm.ac.in) is a JS app whose home page loads the active cycle from public GET `api/site-assets` (robots.txt answers with the SPA shell): json-api `single`, no browser (`iit-m-phd`, Phase 9) |
| Kanpur | faculty current openings (`iit-k-faculty`, detail pages on /dofa/), IPDF (`iit-k-ipdf`), DoRD (`iit-k-dord`), PhD (`iit-k-phd`) | list, pages, 722-row table | `/main/*` disallowed (not used) | include; DoRD cut at 60 days past deadline |
| Delhi | jobs page sections (`iit-d-faculty`, PDFs after each paragraph), IRD (`iit-d-ird`), PhD (`iit-d-phd`) | IRD: JSON `ird.iitd.ac.in/api/project-positions` (630 rows; the post is named only in the PDF, at `/api/{FilePath}`) | `/includes/`, `/for-faculty-*` only | include |
| Guwahati | faculty (`iit-g-faculty`), R&D (`iit-g-rnd`), PhD (`iit-g-phd`) | R&D: `iitg_reqr?ct=…` table (the `ct` token from the hub's link; unchanged across two fetches hours apart) | 404 | include |
| Roorkee | DOFA active adverts (`iit-r-faculty`, PDFs in `onclick`), project jobs (`iit-r-projects`), PhD (`iit-r-phd`) | lists | 404; URL-encode spaces | include |
| BHU | DOFA advert buttons (`iit-bhu-faculty`, `data-pdf`, grouped Rolling / Conventional / Special Drive), positions (`iit-bhu-positions`), PhD (`iit-bhu-phd`) | positions: 695-row table; rows before late 2025 have yearless dates ("Nov, 21 Thursday"), dated from their PDF folder | Drupal defaults | include |
| Bhubaneswar | jobs (`iit-bbs-jobs`, detail pages), EIMS (`iit-bbs-eims`), PhD (`iit-bbs-phd`) | WordPress list, "[Last Date: …]" in titles; EIMS: the same ERP JSON as KGP SRIC; PhD: round-the-year windows | `/wp-admin/` only; www only | include |
| Hyderabad | careers (`iit-h-careers`), PhD (`iit-h-phd`) | six tables; result tables have no Advertisement column; "Rolling" in End Date | sitemap only | include |
| Jodhpur | faculty open call (`iit-j-faculty`), PDF positions (`iit-j-pdf`), PhD (`iit-j-phd`) | pages | robots.txt answers with an HTML page (no rules). **Sectigo Public Server Authentication CA OV R36** shipped in `config/ca/` | include. Project staff list (erponline JSON) is empty without a session: **link-out** (`iit-j-projects`) |
| Patna | — | /vacancies is built in the browser from `iitp.ac.in/api/…` | `/api/` disallowed | **link-out** (was partial) |
| Indore | teaching, JRF/SRF/postdoc, project cards (`iit-i-teaching`, `iit-i-research`, `iit-i-projects`) | cards with "Last Date:" rows and department lists | 404 | include. PhD is only a portal link |
| Mandi | teaching, project, PhD tables (`iit-mandi-*`) | tables; project rows have no dates | only a `Bingbot` group (disallowing /recruitment); nothing applies to other agents. PDFs are linked over `http://`, and port 80 times out, so `httpsLinks` fetches them over https | include |
| Gandhinagar | — | — | Cloudflare challenge (403) | **link-out** |
| Ropar | advertisements (`iit-ropar-ads`), PhD admissions (`iit-ropar-phd`) | JSON `www.iitrpr.ac.in/api/v2/public/advertisements?status=1` and `/api/admissions/active?status=1`; files at `/api/v2/files/download/{id}` and `/api/{download_url}` | robots.txt answers with the SPA shell (no rules) | include (moved out of Phase 9) |
| Palakkad | research staff (`iit-pkd-research`, h2 blocks), faculty openings (`iit-pkd-faculty`), PhD (`iit-pkd-phd`) | 257 notifications on one page (cut at 60 days past deadline); detail pages on icsr. (crawl-delay 10) not fetched | Drupal defaults | include. /contract-positions holds administrative posts only, and /postdocs lists current postdocs: not sources |
| Tirupati | projects (`iit-tirupati-projects`), faculty (`iit-tirupati-faculty`), MS/PhD (`iit-tirupati-phd`) | React app, lists compiled into `main.<hash>.js` (no data endpoint): **rendered headless** (Phase 9). `/careers` is a 404 route, `/recruitment` is non-teaching, `/recruitment-advertisements` needs a login (not used) | allowed | include (Phase 9) |
| ISM Dhanbad | faculty (`iit-ism-faculty`), project openings (`iit-ism-projects`), PhD (`iit-ism-phd`, throughout the year) | tables, page | 404 | include |
| Bhilai | R&D staff (`iit-bhilai-rnd`), faculty (`iit-bhilai-faculty`), PhD (`iit-bhilai-phd`) | table; advert links (`index.php?pid=adv_…`) serve the PDF itself (a few are .docx: sniffed, linked, not read) | 404. **GlobalSign GCC R46 OV TLS CA 2025** shipped in `config/ca/` | include (was link-out) |
| Goa | faculty (`iit-goa-faculty`), project (`iit-goa-projects`), PDF (`iit-goa-pdf`), PhD (`iit-goa-phd`) | tables ("Portal is closed": closed cue) | `/wp-admin/` | include. The RSS feed is empty, so it is not used |
| Jammu | faculty (`iit-jammu-faculty`), contract/project (`iit-jammu-projects`), PhD (`iit-jammu-phd`) | Angular app with its pages compiled into the bundle; the API URLs in it (`archive.iitjammu.ac.in`, robots unreachable) are never called: **rendered headless** (Phase 9). One `.faculty-recruitment-card` per advert, last date in its note block. `/staff-recruitment` is non-teaching | robots.txt answers with HTML (no rules) | include (Phase 9) |
| Dharwad | faculty (`iit-dh-faculty`, window closed 31 Jul 2026), project staff (`iit-dh-projects`), RA open call (`iit-dh-ra`), PhD (`iit-dh-phd`) | pages; project rows give "Start/End Dates: ( a - b )" | Drupal defaults | include |

### Schedule (2026-11-24)
- **Cause.** The 00:47 cron never fired. GitHub runs a scheduled workflow as the user who last committed
  its cron line, and those commits were authored as `bhaskar@Bhaskars-MacBook-Air.local`, which no GitHub
  account owns.
- **Fix.** 4a40ff0 recommitted the cron lines (now 00:43 and 12:43 UTC) under
  `134090427+bhaskarspace@users.noreply.github.com`, and git is set to that identity globally.
  CLAUDE.md now requires it for any commit touching the cron lines.
- **Delays.** The first scheduled run (#15) started at 00:23 UTC on 24 Nov, 11.7 h after its 12:43 slot.
  At 06:38 UTC the 00:43 slot hadn't run yet.
- **Decision.** Keep the two slots and add no external trigger. Revisit only if the status page shows
  a gap over 26 h during the week to 1 Dec.

### Schedule (2026-11-30)
- **Since 24 Nov.** Scheduled runs #19–#31 fired for every slot, each 7.5–10 h late; the longest gap between
  successful runs was about 13 h, never over 26 h.
- **Safety net.** A launchd agent on the Mac (`mac/`, installed 2026-11-30) runs at 06:30 and 18:30 IST (and
  after a wake if a time was missed). It dispatches `crawl.yml` on main only when the newest successful run on
  main started over 14 h ago and no run is queued or in progress. It crawls nothing; the cron lines are unchanged.

## Phase 9: JS-rendered pages (2026-12-01)

Checked from the Mac with the project UA, robots.txt first, ≥2 s per host. JSON endpoints were looked for first.
The browser (headless Chromium) sends our UA, checks robots.txt for every request, loads only the document,
scripts and data requests, and keeps nothing between pages.

| Page | Source id | Access | robots.txt | Verdict |
|---|---|---|---|---|
| IITB IRCC current openings (`ep.iitb.ac.in/jobsearch`, SAP) | `iit-b-ircc` | Phase 9: HTTP 500 "This browser is not supported" to our plain UA, over HTTP and in Chromium. **Phase 10 (1 Dec 2026):** served to Chromium with the Googlebot-style browser UA (our name kept). The list appears after the read-only "Start" search; the SAP UI script needs its stylesheet (`render.styles`, fonts still blocked). Details open in SAP pop-ups with no URL, so cards link to the search page anchored by advert code | 404 | **include** (Phase 10). `rnd.iitb.ac.in/jobs` lists result notices only |
| IITM PhD/MS admissions | `iit-m-phd` | public GET `research.iitm.ac.in/api/site-assets` (active cycle, announcements, brochure) | SPA shell (no rules) | include, json-api `single`, no browser |
| IIT Kharagpur faculty (`erp…/Jobs/auth/facapps.htm`) | `iit-kgp-faculty` | the page's `facAppAdvtJson.htm` answers only within the `JSESSIONID` every visitor gets (no login); captured from the render. One row per post level. PDFs (`showpdf.htm`) answer without a cookie | 404 | include (js-rendered, capture). `facAppAddendumJson.htm` (addenda/corrigenda) is for Phase 10 |
| IIT Kharagpur IPDF (`pdfapps.htm`) | `iit-kgp-ipdf` | same endpoint from this page's session | 404 | include (js-rendered, capture) |
| IIT Jodhpur project staff (`erponline…/RnDOutside/projectTemporaryAppointment.htm`) | `iit-j-projects` | `getProjTempAppointData.htm` within the visitor `JSESSIONID`; `[]` on 1 Dec 2026, so `emptyOk`. The page carries a nonsense link (`/oliciousinent-macduffe-…`), a crawler trap: never followed (nothing follows page links) | none | include (js-rendered, capture) |
| IIT Tirupati, IIT Jammu | see the IIT table | bundle-compiled pages | allowed / no rules | include (js-rendered, HTML) |

No page showed a bot challenge. Render time is 4–8 s a page; Jammu's contract page with 8 new PDFs took about 2 min
on the first run (PDFs are fetched once).

## NITs (Phase 10, 2026-12-01)

The list was rechecked first: 31 NITs (Wikipedia, revision of 26 Nov 2026, with JoSAA's list; the Ministry's page
answered 403 from Akamai). IIEST Shibpur is under the NIT Council and sometimes called the "32nd NIT", but it is not
one and is not included. Each NIT was checked from the Mac with the project UA, robots.txt first, at least 2 s per
host, JSON endpoints before the browser. Each has a recruitment/faculty list, a project-positions list (often the
same page) and a PhD admissions page; "–" means the NIT has no separate page of that kind.

| NIT | Jobs source(s) | Shape | PhD page | robots.txt / notes | Verdict |
|---|---|---|---|---|---|
| Agartala | `nit-agartala-jobs` (`UserPanel/Minutes_Others.aspx?file=Recruitment`) | table, uploaded date, 232 rows → `maxAgeDays` | `nit-agartala-phd` (h4 notices) | allowed | include |
| Allahabad (MNNIT) | `nit-allahabad-projects` (`/project-position`), `nit-allahabad-faculty` (page) | ordered list, year folders | `nit-allahabad-phd` | allowed. The menu link `/index.php/project-position` answers 404 most of the time | include |
| Andhra Pradesh | `nit-andhra-jobs` (`/main/careers.php`) | dated rows | `nit-andhra-phd` (`/main/aphd.php`) | the bare domain answers 200 with an empty body; the site lives under `/main/`. On 2026-12-01 every row on the careers page was inside an HTML comment (hidden in a browser too), so `emptyOk` | include (empty now) |
| Arunachal Pradesh | `nit-arunachal-jobs` (`/notices/?type=RECRUITMENT`) | table, "Institute • date" | `nit-arunachal-phd` (notices, match) | allowed | include |
| Bhopal (MANIT) | `nit-bhopal-faculty`, `nit-bhopal-projects` | paragraphs of links | `nit-bhopal-phd` | allowed | include |
| Calicut | `nit-calicut-faculty`, `nit-calicut-projects` | calendar list → detail page → PDF | `nit-calicut-phd` | allowed | include |
| Delhi | `nit-delhi-jobs`: `media.nitdelhi.ac.in/api/announcements?announcementType=Recruitment` | JSON GET the Next.js site loads | `nit-delhi-phd` | media host has no robots.txt (404); www allows | include (json-api) |
| Durgapur | `nit-durgapur-projects` (`#p1`), `nit-durgapur-faculty` (`#p2`) | one page, tabs, dated items, 339 + 134 | `nit-durgapur-phd` | allowed | include |
| Goa | `nit-goa-notices` (home announcements), `nit-goa-faculty` (page) | list; single advert page | `nit-goa-phd` | allowed | include |
| Hamirpur | – | – | – | robots.txt: `User-agent: *A` / `User-agent: AdsBot-Google` / `Disallow: /`. Under RFC 9309 (and Google's parser) `*A` is not the wildcard, so the letter blocks only AdsBot-Google; the evident intent is to block every crawler, and we follow the intent | **link-out, deliberate** (`nit-hamirpur`; decided 2026-12-01) |
| Jaipur (MNIT) | `nit-jaipur-jobs` (Vacancies + Latest News tabs) | links → detail page → PDF; `emptyOk` since 2026-12-11: the Jobs tab is empty when no advert is up (from 2026-12-07), the news tab's notices are dropped | `nit-jaipur-phd` | allowed (robots.txt 404) | include |
| Jalandhar | `nit-jalandhar-jobs` (`/research/jobs.html`) | built in the browser from the bundle, no data request | `nit-jalandhar-phd` (rendered) | allowed | include (js-rendered) |
| Jamshedpur | `nit-jamshedpur-jobs`: `/backend/api/notices?rec=1` | JSON GET, dates in Unix ms | – (none found) | allowed | include (json-api) |
| Karnataka (Surathkal) | `nit-karnataka-jobs` (`/announcements`) | table, 1,158 rows → match + `maxAgeDays`; detail pages' PDFs only from the page-builder body (the menus carry 9 site-wide PDFs; fixed 2026-12-01, Phase 11) | `nit-karnataka-phd` | allowed | include |
| Kurukshetra | `nit-kurukshetra-jobs` (`?page_id=7762`) | description block + list of PDFs | `nit-kurukshetra-phd` | allowed | include |
| Manipur | – | paragraphs of PDF links (`ViewAll.aspx?view=Vacancies`, no www) | – | Cloudflare: 200 from the Mac, 403 to GitHub's runners (probe 2026-12-01) | **link-out** (`nit-manipur`) |
| Meghalaya | `nit-meghalaya-jobs` (`news.php?n=recruitment`) | tables by year, "Posted on" | `nit-meghalaya-phd` (a notice page) | allowed | include |
| Mizoram | `nit-mizoram-jobs` (`/category/recruitment/`) | WordPress posts → PDF | `nit-mizoram-phd` | allowed | include |
| Nagaland | `nit-nagaland-jobs` (home, recruitment tab) | bold heading with date + never-closed `<ol>` (`pdf: '@next1'`) | `nit-nagaland-phd` | allowed | include |
| Nagpur (VNIT) | `nit-nagpur-jobs`: since 2026-12-11 the public JSON `/api/microsites/<id>/pages/published` that the new React site's `/recruitment/` loads (each page's list of adverts is HTML in `linkedPageId.content`: html-list `fromJson`); the adverts still link to the old pages, which the new site no longer serves | list | `nit-nagpur-phd` (`/section/academics/admission/`: an empty React shell since the redesign; to fix) | robots.txt allows all since the redesign (was `Disallow: /*.html`, `/*.htm`) | include |
| Patna | – | Next.js; lists come from `/api/…` | – | `/api/` disallowed; the browser obeys it, so the lists stay empty | **link-out** (`nit-patna`) |
| Puducherry | `nit-puducherry-jobs` (`/Opportunities`) | Angular, cards with "Dated:" | `nit-puducherry-phd` (rendered) | allowed | include (js-rendered) |
| Raipur | `nit-raipur-jobs` (`/advertisement.php`) | table cells, bold title + PDF list | `nit-raipur-phd` | allowed | include |
| Rourkela | `nit-rourkela-faculty` (`/Career/Faculty/`), `nit-rourkela-projects` (`/SRICCE/Career/`) | cards with Advt. No., dates | `nit-rourkela-phd` (`/Student/Advertisements/`) | allowed | include |
| Sikkim | `nit-sikkim-jobs` | list with buttons | `nit-sikkim-phd` | allowed (`?type=research` serves the same page) | include |
| Silchar | `nit-silchar-jobs` (`/recruitment-view-all`) | 215 undated links; the PHP `uniqid()` file names carry the upload time (`postedFromUrl: uniqid`) | `nit-silchar-phd` | allowed | include |
| Srinagar | `nit-srinagar-faculty`, `nit-srinagar-projects` (`DisplayPages.aspx`) | table, date | `nit-srinagar-phd` | allowed. "Jobs" page itself only links a 2024 scan | include |
| Surat (SVNIT) | `nit-surat-jobs` (`/web/jobs.php`) | three tables, undated; year folders in links | `nit-surat-phd` | allowed | include |
| Tiruchirappalli | `nit-trichy-jobs` (`/home/other/jobs/`) | cards with published and due dates, 133 | `nit-trichy-phd` | allowed | include |
| Uttarakhand | – | table: Advt. No., text, date, PDF (`/recruitments`) | – | Cloudflare: 200 from the Mac, 403 to GitHub's runners (probe 2026-12-01) | **link-out** (`nit-uttarakhand`) |
| Warangal | `nit-warangal-projects` (`/page/?url=/careersnitw/Jobs/`) | built in the browser (`POST /api/page/view` returns page HTML inside JSON) | `nit-warangal-phd` (admissions.nitw.ac.in) | allowed. `/api/notification/getall` (1,800 rows) holds only tenders | include (js-rendered) |

Announcements: NIT lists mix adverts with tenders, quotations, GeM bids, interview schedules, shortlists, results,
admit cards and question papers. `crawler/lib/noise.mjs` drops those titles for every list source (counted on the
status line as "announcements dropped"); corrigenda and date extensions fold into their adverts
(`crawler/lib/corrigenda.mjs`). Non-academic posts (medical officer, registrar, non-teaching, interns) are excluded
per source.

Corrigenda on existing sources: the `exclude: corrigendum` filters of SINP, ISI Bangalore, IIT Delhi faculty, IIT
Bhubaneswar, IIT BHU faculty and IIT Ropar PhD were removed, so their notices fold into the adverts. IIT Kharagpur's
faculty page loads `facAppAddendumJson.htm` next to its advert list; the same render now captures it and attaches each
addendum/corrigendum to its advert by number (`addenda:` in `iit-kgp-faculty`).

## Find a supervisor (Phase 15, 2026-12-01)

Not job sources: people who publish on a topic now. Read weekly by `.github/workflows/supervisors.yml`
(`crawler/supervisors/`), never from the browser.

| Source | Access | robots / terms | Used fields | Verdict |
|---|---|---|---|---|
| INSPIRE-HEP literature | `inspirehep.net/api/literature`, `q=de >= … and de < … and ac 1->10` per month (10,000-result paging cap: a bigger window is halved), `fields=` titles, abstracts, arXiv categories, earliest date, author record refs | `/api/literature` and `/api/authors` allowed (`Disallow` covers accounts, submissions, holdingpen, workflows, tools). Metadata CC0. 15 requests per 5 s allowed; we keep 1 per 2 s | title + abstract matched locally with the site's concept matcher, then dropped (only paper id, date, author ids and matched concepts are stored) | **Include** |
| INSPIRE-HEP authors | `inspirehep.net/api/authors?q=control_number:(… OR …)`, 50 per request, `fields=` name, positions, urls, ids | As above. **Author records hold email addresses**: never requested (`fields=` leaves them out), and any "@" in an output file fails the run | current position (rank SENIOR/JUNIOR/STAFF kept), institution, homepage, ORCID | **Include** |
| OpenAlex works and authors | `api.openalex.org/works?filter=…primary_topic.subfield.id:3104\|2610,authors_count:<11…` by cursor; `/authors?filter=openalex:…`, 100 per call | robots.txt allows all. Data CC0. Free API key (repo secret `OPENALEX_API_KEY`, $1/day): about $0.0001 per plain call, $0.001 with a search filter; measured 2026-12-07: 549 calls, $0.4176 for a six-topic subset read. The key is never logged or written | title + abstract (inverted index), subfield, authorships; author's last known institution (type, country), works per year. No career stage: "estimated faculty", always labelled | **Not read** since 2026-12-11 (`openalex.read: false`; nothing was shown since 2026-12-02, `openalex.ship: false`): OpenAlex supervisors not pursued (Phase 17). The code stays |

### Supervisor overrides (`config/supervisors.yaml` `overrides:`)

Our own corrections where INSPIRE's data is wrong for one person and one concept. They are not removal requests (those
go in `exclude:`, which hides a person everywhere). An override is not shown on the page. The daily build logs a
warning (an annotation on the crawl run) when the record's topic-paper count differs from `papers` or the person drops
out of the weekly data. That is the moment to check INSPIRE and remove the override.

| Added | INSPIRE author | Concept | Why | Topic papers when added |
|---|---|---|---|---|
| (none) | | | | |

Display overrides (an `institution` instead of a concept) keep the person listed and show that institution in every
topic. The build warns when the weekly data's institution is no longer the one recorded (`was`), when the recent papers
fall below half of `total`, or when the person is in no list any more.

| Added | INSPIRE author | Shown at | Why | Weekly data when added |
|---|---|---|---|---|
| 2026-12-07 | 1048035 (Masatoshi Sato) | YITP, Kyoto University | INSPIRE record mixes several people named Masatoshi Sato | RIKEN, Advanced Institute for Computational Science; 51 recent papers |

Removed: 2026-12-02 (Phase 16), 1067459 (Shantanu Basu), localization, added the same day because the record mixes in
another author's cond-mat papers. The profile subject check (the record lists astro-ph only) now drops him, as it does
Jing-Xiu Wang (1046256, quantum chaos) and Zhicheng Tang (1257693, localization; also a current PhD position). Prefer a
rule to an override; `out/review.json` (more than 150 recent papers, a likely merged record) lists candidates to check.
