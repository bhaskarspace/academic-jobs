#!/usr/bin/env node
// Browser smoke test of dist/ (or a live URL): loads the page, runs the acceptance queries and
// saves screenshots. Usage: node tools/smoke.mjs [--url https://codebpr.com/academic-jobs/] [--shots DIR]
import { loadYaml } from '../crawler/lib/config.mjs';
import { findEmails } from './check-emails.mjs';
import { sortStates } from './smoke-states.mjs';
import { makeInstitutionMatch } from '../crawler/supervisors/institutes.mjs';
import { chromium } from 'playwright';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';

const argv = process.argv.slice(2);
const opt = (n, d) => { const i = argv.indexOf(`--${n}`); return i >= 0 ? argv[i + 1] : d; };
let base = opt('url');
const shots = opt('shots');
let server;
const serve = { newer: null, delay: 0 };
// --dist DIR serves another built site (a branch test's site-test-<run id> artifact) with the strict checks.
const DIST = opt('dist', 'dist');
if (!base) {
  const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json' };
  server = createServer(async (req, res) => {
    const p = path.join(DIST, decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/\/$/, '/index.html'));
    // gzip and ETags like GitHub Pages, so the throttled load times and the service worker's revalidation below mean
    // something locally too. `serve.newer` serves the index as if a later crawl had been deployed (the swap check);
    // `serve.delay` holds the two index files back (a slow network the service worker can't shortcut).
    try {
      let body = await readFile(p);
      const isIndex = /data\/(index(-pdf)?|version)\.json$/.test(p);
      if (isIndex && serve.newer) body = Buffer.from(body.toString().replaceAll(serve.newer[0], serve.newer[1]));
      if (isIndex && serve.delay && !p.endsWith('version.json')) await new Promise((r) => setTimeout(r, serve.delay));
      const etag = `"${createHash('sha1').update(body).digest('hex').slice(0, 16)}"`;
      if (req.headers['if-none-match'] === etag) { res.writeHead(304, { etag }); res.end(); return; }
      const headers = { 'content-type': TYPES[path.extname(p)] ?? 'application/octet-stream', etag };
      if (/gzip/.test(req.headers['accept-encoding'] ?? '') && /\.(json|js|css|html)$/.test(p)) { body = gzipSync(body); headers['content-encoding'] = 'gzip'; }
      res.writeHead(200, headers); res.end(body);
    }
    catch { res.writeHead(404); res.end(); }
  }).listen(0);
  base = `http://localhost:${server.address().port}/`;
}

const browser = await chromium.launch();
// The service worker is tested on its own below; elsewhere it is blocked, so every page load reads the deployed files.
const page = await browser.newPage({ viewport: { width: 1100, height: 1400 }, serviceWorkers: 'block' });
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });

const checks = [];
const check = (name, ok, detail = '') => { checks.push({ name, ok }); console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? `: ${detail}` : ''}`); };
// Checks that depend on what is posted right now (a particular advert, an open admissions round).
// Against the live site a miss is a warning, not a failure: a quiet month between rounds must not
// turn the smoke test red. Against a local build they stay strict; fixture tests are in npm test.
const LIVE = Boolean(opt('url'));
const warnings = [];
const posted = (name, ok, detail = '') => {
  if (ok || !LIVE) return check(name, ok, detail);
  warnings.push(name);
  console.log(`warn ${name}${detail ? `: ${detail}` : ''} (depends on current postings)`);
};
const run = async (qs) => {
  await page.goto(`${base}${qs}`);
  await page.waitForFunction(() => !/Loading/.test(document.getElementById('summary').textContent));
  // ... and for the PDF/OCR part of the index, so PDF and OCR matches are in the results
  await page.waitForFunction(() => document.getElementById('pdfnote')?.hidden !== false, null, { timeout: 60000 });
  return page.evaluate(() => ({
    summary: document.getElementById('summary').textContent,
    more: getComputedStyle(document.getElementById('more')).display !== 'none',
    moreText: document.getElementById('more').textContent,
    generalHead: document.getElementById('general').hidden ? null : document.getElementById('general-head').textContent,
    jobs: [...document.querySelectorAll('.job')].map((j) => ({
      title: j.querySelector('h2').textContent,
      marks: [...j.querySelectorAll('h2 mark, .snippet mark')].map((m) => m.textContent),
      where: j.querySelector('.where')?.textContent ?? '',
      why: j.querySelector('.why')?.textContent ?? '',
      via: [...j.querySelectorAll('.via')].map((v) => v.textContent),
      text: `${j.querySelector('h2').textContent} ${j.querySelector('.snippet')?.textContent ?? ''}`,
      general: Boolean(j.closest('#general')),
      sources: j.querySelector('.sources').textContent,
      badges: [...j.querySelectorAll('.badge')].map((b) => b.textContent),
      line: j.querySelector('.line').textContent,
      facts: j.querySelector('.facts')?.textContent ?? '',
      expired: j.classList.contains('expired'),
    })),
  }));
};

// Load time (Phase 13 follow-up): the index ships in two files; search works once the first has loaded, and the
// PDF/OCR terms follow. Sizes are what goes over the wire (gzipped); the time is on Chrome's "Fast 3G" profile.
{
  const sizes = {};
  for (const f of ['index.json', 'index-pdf.json']) {
    const raw = Buffer.from(await (await fetch(`${base}data/${f}`)).arrayBuffer());
    sizes[f] = `${(raw.length / 1e6).toFixed(2)} MB raw, ${(gzipSync(raw).length / 1e6).toFixed(2)} MB gzipped`;
  }
  console.log(`info index sizes: index.json ${sizes['index.json']}; index-pdf.json ${sizes['index-pdf.json']}`);
  const slow = await browser.newPage({ serviceWorkers: 'block' });
  const cdp = await slow.context().newCDPSession(slow);
  await cdp.send('Network.enable');
  await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
  await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 562.5, downloadThroughput: (1.6 * 1024 * 1024 / 8) * 0.9, uploadThroughput: (750 * 1024 / 8) * 0.9 });
  const t0 = Date.now();
  await slow.goto(`${base}?q=holography`, { timeout: 180000 });
  await slow.waitForFunction(() => !/Loading/.test(document.getElementById('summary').textContent), null, { timeout: 180000 });
  const usable = (Date.now() - t0) / 1000;
  const pdfPending = await slow.evaluate(() => !document.getElementById('pdfnote').hidden);
  const n1 = await slow.evaluate(() => document.querySelectorAll('.job').length);
  await slow.waitForFunction(() => document.getElementById('pdfnote').hidden, null, { timeout: 180000 });
  const full = (Date.now() - t0) / 1000;
  console.log(`info Fast 3G load, first visit: search usable after ${usable.toFixed(1)} s, PDF text and expired postings after ${full.toFixed(1)} s`);
  check('search is usable before the second file arrives, with a "Searching PDF text too…" note', n1 > 0 && pdfPending, `${n1} results at ${usable.toFixed(1)} s; note ${pdfPending ? 'shown' : 'not shown'}`);
  await slow.close();
}

// "Show expired" before the second file (expired and removed postings) has arrived: it says so, then fills in.
{
  const p2 = await browser.newPage({ serviceWorkers: 'block' });
  let release;
  const held = new Promise((r) => { release = r; });
  await p2.route('**/data/index-pdf.json', async (route) => { await held; await route.continue().catch(() => {}); });
  await p2.goto(`${base}?q=postdoc&expired=1&f=`);
  await p2.waitForFunction(() => !/Loading/.test(document.getElementById('summary').textContent));
  // Postings that closed since the build are in the first file and already show as expired; the ones expired or
  // removed at build time come with the second file, so the count grows when it arrives.
  const count = () => p2.evaluate(() => Number(/(\d+)/.exec(document.getElementById('summary').textContent)?.[1] ?? 0));
  const before = await p2.evaluate(() => (document.getElementById('pdfnote').hidden ? '' : document.getElementById('pdfnote').textContent));
  const n0 = await count();
  release();
  await p2.waitForFunction(() => document.getElementById('pdfnote').hidden, null, { timeout: 60000 });
  const n1 = await count();
  check('"Show expired" before the second file arrives: a note says expired postings are loading', /expired postings/i.test(before), before);
  posted('… and the expired postings are added once it has', n1 > n0, `${n0} → ${n1}`);
  await p2.close();
}

// Second visit (service worker): the index comes from the browser's cache at once, even on a slow network; a newer
// crawl is fetched in the background, labelled "Data from <time>" until it arrives, then swapped in.
{
  const ctx = await browser.newContext();
  const sp = await ctx.newPage();
  sp.on('pageerror', (e) => errors.push(String(e)));
  await sp.goto(`${base}?q=holography`);
  await sp.waitForFunction(() => document.getElementById('pdfnote').hidden && !/Loading/.test(document.getElementById('summary').textContent), null, { timeout: 120000 });
  const stored = await sp.evaluate(async () => {
    await navigator.serviceWorker.ready;
    for (let i = 0; i < 150; i++) {
      const keys = await (await caches.open('academic-jobs-data')).keys();
      if (keys.length >= 2) return keys.map((k) => k.url.replace(/.*\//, ''));
      await new Promise((r) => setTimeout(r, 200));
    }
    return [];
  });
  check('first visit: the service worker stores both index files', stored.length === 2, stored.join(', '));
  const built = (await (await fetch(`${base}data/version.json`)).json()).built;
  // Locally: pretend a crawl finished an hour later, and hold the index files back for 15 s.
  const later1h = new Date(Date.parse(built) + 3600_000).toISOString();
  if (!LIVE) { serve.newer = [built, later1h]; serve.delay = 15000; }
  const cdp = await ctx.newCDPSession(sp);
  await cdp.send('Network.enable');
  await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 562.5, downloadThroughput: (1.6 * 1024 * 1024 / 8) * 0.9, uploadThroughput: (750 * 1024 / 8) * 0.9 });
  const t0 = Date.now();
  await sp.goto(`${base}?q=holography`, { timeout: 180000 });
  await sp.waitForFunction(() => !/Loading/.test(document.getElementById('summary').textContent), null, { timeout: 180000 });
  const usable = (Date.now() - t0) / 1000;
  const second = await sp.evaluate(() => ({ from: document.documentElement.dataset.indexFrom, n: document.querySelectorAll('.job').length }));
  console.log(`info Fast 3G load, second visit: search usable after ${usable.toFixed(1)} s (index from the ${second.from})`);
  check('second visit on a throttled network shows results from the cached index without waiting for index.json', second.from === 'cache' && second.n > 0 && usable < (LIVE ? 8 : 6), `${second.n} results at ${usable.toFixed(1)} s, index from ${second.from}`);
  if (!LIVE) {
    await sp.waitForFunction(() => !document.getElementById('datanote').hidden, null, { timeout: 20000 }).catch(() => {});
    const note = await sp.evaluate(() => (document.getElementById('datanote').hidden ? '' : document.getElementById('datanote').textContent));
    check('… labelled "Data from <time>" while the cached copy is older than the latest crawl', /^Data from /.test(note), note);
    await sp.waitForFunction(() => document.getElementById('datanote').hidden, null, { timeout: 90000 }).catch(() => {});
    const swapped = await sp.evaluate(() => ({ note: document.getElementById('datanote').hidden, updated: document.getElementById('updated').textContent, n: document.querySelectorAll('.job').length }));
    const want = new Date(later1h).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' });
    check('… and the newer copy is swapped in when it arrives (note gone, results still there)', swapped.note && swapped.updated.includes(want) && swapped.n > 0, swapped.updated);
    serve.newer = null; serve.delay = 0;
  }
  await ctx.close();
}

let r = await run('?q=holography&cat=postdoc');
check('holography + Postdoc returns results', r.jobs.length > 5, r.summary);
check('… from INSPIRE and from AJO', r.jobs.some((j) => /INSPIRE/.test(j.sources)) && r.jobs.some((j) => /AcademicJobsOnline/.test(j.sources)));
check('… with highlighted terms, or a "via" chip for hits in the ad text', r.jobs.slice(0, 5).every((j) => j.marks.length > 0 || j.via.length > 0));
if (shots) await page.screenshot({ path: path.join(shots, 'holography-postdoc.png') });

// Region filter (Phase 14): India alone shows only Indian postings; several regions; remembered, the URL wins.
{
  const where = () => page.evaluate(() => [...document.querySelectorAll('.job')].map((j) => j.querySelector('.where')?.textContent ?? ''));
  const rgr = await run('?q=postdoc&rg=india&f=');
  const places = await where();
  const notIndia = places.filter((w) => !/India$|· India\b/.test(w));
  check('region India: only Indian postings', rgr.jobs.length > 0 && notIndia.length === 0, `${rgr.jobs.length} cards; not India: ${notIndia.slice(0, 3).join(' | ')}`);
  const chips = await page.evaluate(() => [...document.querySelectorAll('#regions .cat')].map((b) => `${b.firstChild.textContent}${b.getAttribute('aria-pressed') === 'true' ? '*' : ''}`));
  check('… the India chip is pressed, "All regions" is not', chips.includes('India*') && chips.includes('All regions'), chips.join(', '));
  await page.evaluate(() => [...document.querySelectorAll('#regions .cat')].find((b) => b.firstChild.textContent === 'Europe')?.click());
  await page.waitForFunction(() => /rg=europe%2Cindia|rg=europe,india/.test(location.search));
  const two = await where();
  check('… adding Europe shows both (any of the chosen regions)', two.some((w) => /India/.test(w)) && two.some((w) => !/India/.test(w)), new URL(page.url()).search);
  await page.goto(`${base}?q=postdoc`);
  await page.waitForFunction(() => !/Loading/.test(document.getElementById('summary').textContent));
  const kept = await page.evaluate(() => [...document.querySelectorAll('#regions .cat[aria-pressed="true"]')].map((b) => b.firstChild.textContent));
  check('… remembered on the next visit', kept.join() === 'Europe,India', kept.join());
  await page.goto(`${base}?q=postdoc&rg=`);
  await page.waitForFunction(() => !/Loading/.test(document.getElementById('summary').textContent));
  const cleared = await page.evaluate(() => document.querySelector('#regions .cat')?.getAttribute('aria-pressed'));
  check('… and a URL with rg= (empty) overrides it: All regions', cleared === 'true');
  await page.evaluate(() => document.querySelector('#regions .cat').click()); // leave "All regions" stored for later checks
}

// Find a supervisor (Phase 15). With data: counts on every entry, the order, region, open-positions toggle, removal
// links, no "@" anywhere, and the link from a topic search. Without data yet (before the first weekly read): the page
// says so (a warning on the live site, where it depends on the workflow having run).
{
  const sp = await browser.newPage({ serviceWorkers: 'block' });
  sp.on('pageerror', (e) => errors.push(String(e)));
  const idxRes = await fetch(`${base}supervisors/index.json`);
  const supIdx = idxRes.ok ? await idxRes.json() : { concepts: [] };
  const withPeople = supIdx.concepts.filter((c) => c.n > 0);
  check('supervisors/index.json is served', idxRes.ok, String(idxRes.status));
  if (!withPeople.length) {
    await sp.goto(`${base}supervisors.html`);
    await sp.waitForFunction(() => !/^Loading/.test(document.getElementById('summary').textContent));
    const msg = await sp.evaluate(() => document.getElementById('summary').textContent);
    posted('Find a supervisor: lists built (none yet: the page says so)', false, msg);
  } else {
    // People's entries: no "@" at all. Open positions joined from the jobs index keep their public titles
    // ("@NDB Hub Postdoctoral Fellow"), so only email addresses count there.
    let at = 0, mails = 0;
    for (const c of supIdx.concepts) {
      const j = await (await fetch(`${base}supervisors/${c.id}.json`)).json();
      at += JSON.stringify(j.people.map(({ jobs, ...p }) => p)).split('@').length - 1;
      // The same test as check-emails: an upload's file name ("…JRF-Nov26@nitdelhi<uuid>.pdf", NIT Delhi) is no address.
      mails += findEmails(JSON.stringify(j.people.map((p) => p.jobs ?? []))).length;
    }
    check('no "@" in any person\'s entry, no email address in the open positions', at === 0 && mails === 0, `${at} "@", ${mails} addresses`);
    const cid = withPeople.some((c) => c.id === 'chaos') ? 'chaos' : withPeople[0].id;
    const people = async () => sp.evaluate(() => [...document.querySelectorAll('#people .person')].map((li) => ({
      counts: li.querySelector('.counts').textContent, where: li.querySelector('.where').textContent,
      removal: li.querySelector('a.removal')?.href ?? '', jobs: Boolean(li.querySelector('.jobs-here')), est: Boolean(li.querySelector('.badge.est')),
    })));
    await sp.goto(`${base}supervisors.html?c=${cid}&rg=`);
    await sp.waitForFunction(() => document.querySelectorAll('#people .person').length > 0 || /could not/.test(document.getElementById('summary').textContent));
    const ps = await people();
    const nums = ps.map((p) => Number(/^(\d+) of (\d+) recent papers on this topic · (mainly|partly)/.exec(p.counts)?.[1] ?? NaN));
    check(`supervisors (${cid}): every entry says "N of M recent papers on this topic" and mainly/partly`, ps.length > 0 && nums.every((n) => n >= 2), ps[0]?.counts);
    check('… ordered by topic papers (most first)', nums.every((n, i) => i === 0 || nums[i - 1] >= n), nums.slice(0, 12).join(' '));
    // Per-concept overrides (config/supervisors.yaml): the person never appears in that concept's list.
    const { overrides = [] } = (await loadYaml('config/supervisors.yaml')) ?? {};
    for (const o of overrides) {
      if (o.institution) { // a display override: that institution wherever the person is listed
        const at = [];
        for (const c of withPeople) at.push(...(await (await fetch(`${base}supervisors/${c.id}.json`)).json()).people.filter((p) => String(p.inspire) === String(o.inspire)).map((p) => p.inst));
        check(`display override: inspire:${o.inspire} is shown at ${o.institution} wherever listed`, at.every((x) => x === o.institution), `${at.length} topics`);
        continue;
      }
      if (!withPeople.some((c) => c.id === o.concept)) continue;
      const list = await (await fetch(`${base}supervisors/${o.concept}.json`)).json();
      check(`override: inspire:${o.inspire} is not listed under ${o.concept}`, !list.people.some((p) => String(p.inspire) === String(o.inspire)));
    }
    // Phase 16 (supervisor list accuracy), on the real cases: astro-ph-only profiles and a current student are not listed.
    for (const [id, who, why] of [['chaos', '1046256', 'Jing-Xiu Wang: astro-ph-only profile'], ['localization', '1257693', 'Zhicheng Tang: current PhD position, astro-ph-only profile'], ['localization', '1067459', 'Shantanu Basu: astro-ph-only profile (override removed)']]) {
      if (!withPeople.some((c) => c.id === id)) continue;
      const list = await (await fetch(`${base}supervisors/${id}.json`)).json();
      check(`Phase 16: inspire:${who} is not listed under ${id} (${why})`, !list.people.some((p) => String(p.inspire) === who));
    }
    {
      const lists = await Promise.all(withPeople.map(async (c) => (await (await fetch(`${base}supervisors/${c.id}.json`)).json()).people));
      const norank = lists.flat().filter((p) => p.norank);
      posted('Phase 16: some people are listed as "rank not recorded" (an unranked current position after a postdoc)', norank.length > 0, `${norank.length} entries, e.g. ${norank[0]?.name ?? '-'}`);
      // No open position joined at an umbrella body: "University of California" with no campus shows none.
      const ucs = lists.flat().filter((p) => /^University of California(, Department of [A-Za-z ]+)?$/.test(p.inst ?? ''));
      check('Phase 16: "University of California" with no campus shows no open positions (an umbrella, not an institute)', ucs.every((p) => !p.nJobs), `${ucs.length} such entries`);
      // 2026-12-05: no entry is shown at an umbrella body (Devoret was "University of California"): code behaviour.
      const sup = (await loadYaml('config/supervisors.yaml')) ?? {};
      const im = makeInstitutionMatch((await loadYaml('config/institutions.yaml'))?.aliases ?? {}, sup.umbrellas ?? []);
      const bare = lists.flat().filter((p) => !p.inst || im.umbrellaOnly(p.inst));
      check('no supervisor is shown at an umbrella body alone or with no institution (the campus or institute is named)', bare.length === 0, bare.slice(0, 3).map((p) => `${p.name}: ${p.inst}`).join('; ') || `${lists.flat().length} entries`);
      posted('Michel Devoret (1967411) is not shown at "University of California"', !lists.flat().some((p) => String(p.inspire) === '1967411' && /^University of California(,|$)/.test(p.inst ?? '') && !/Santa Barbara/.test(p.inst)));
      // Phase 17, code behaviour: OpenAlex people only for topics in openalex.ship, never someone already in the
      // topic's INSPIRE list (same ORCID, or same name and country).
      const ship = Array.isArray(sup.openalex?.ship) ? sup.openalex.ship : [];
      const byId = Object.fromEntries(withPeople.map((c, i) => [c.id, lists[i]]));
      const stray = Object.entries(byId).filter(([id, l]) => !ship.includes(id) && l.some((p) => p.src === 'openalex')).map(([id]) => id);
      check('Phase 17: OpenAlex people only on topics in openalex.ship', stray.length === 0, stray.join(', ') || `shipped: ${ship.join(', ') || 'none'}`);
      const nk = (n) => String(n ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z]+/g, ' ').trim();
      const repeats = Object.values(byId).flatMap((l) => {
        const ins = l.filter((p) => p.src === 'inspire');
        return l.filter((p) => p.src === 'openalex' && ins.some((q) => (p.orcid && q.orcid === p.orcid) || (nk(q.name) === nk(p.name) && q.country === p.country)));
      });
      check('Phase 17: no OpenAlex person repeats someone in the same INSPIRE list', repeats.length === 0, repeats.slice(0, 3).map((p) => p.name).join('; '));
      // What is posted: Immanuel Bloch (MPQ/LMU) under cold atoms, from OpenAlex, once that topic ships.
      if (ship.includes('cold-atoms')) posted('Phase 17: Immanuel Bloch (OpenAlex A5032954061) is listed under cold atoms', (byId['cold-atoms'] ?? []).some((p) => p.openalex === 'A5032954061'));
      else posted('Phase 17: cold atoms shows OpenAlex people (Immanuel Bloch)', false, 'cold atoms not shipped (its hand-checked precision is under 80%, or not measured yet)');
    }
    // Phase 17 page: the approach filter and the OpenAlex section (collapsed, below the INSPIRE list).
    {
      const shipCfg = ((await loadYaml('config/supervisors.yaml')) ?? {}).openalex?.ship;
      const oaTopic = (Array.isArray(shipCfg) ? shipCfg : []).find((id) => withPeople.some((c) => c.id === id));
      const topicId = oaTopic ?? cid;
      await sp.goto(`${base}supervisors.html?c=${topicId}&rg=&ap=`);
      await sp.waitForFunction(() => document.querySelectorAll('#people .person').length > 0);
      const chips = await sp.evaluate(() => [...document.querySelectorAll('#approach button')].map((b) => b.firstChild.textContent));
      check('Phase 17: approach chips Any / Theory / Experiment', JSON.stringify(chips) === JSON.stringify(['Any', 'Theory', 'Experiment']), chips.join(' / '));
      const any = await sp.evaluate(() => document.querySelectorAll('#people .person').length + document.querySelectorAll('#people-oa .person').length);
      await sp.click('#approach button:nth-child(2)');
      const th = await sp.evaluate(() => {
        const li = [...document.querySelectorAll('#people .person, #people-oa .person')];
        return { n: li.length, untagged: li.filter((x) => !/theory/.test(x.querySelector('.approach')?.textContent ?? '')).length, url: location.search };
      });
      check('Phase 17: Theory shows only people tagged theory, in the URL as ap=theory', th.untagged === 0 && /ap=theory/.test(th.url) && th.n <= any, `${th.n} of ${any}`);
      posted('Phase 17: the approach filter changes the list on this topic', th.n < any, `${topicId}: ${th.n} of ${any}`);
      await sp.click('#approach button:nth-child(1)');
      if (oaTopic) {
        const oa = await sp.evaluate(() => { const d = document.getElementById('oa'); return { hidden: d.hidden, open: d.open, below: Boolean(document.getElementById('people').compareDocumentPosition(d) & Node.DOCUMENT_POSITION_FOLLOWING), est: [...d.querySelectorAll('.person')].every((li) => li.querySelector('.badge.est')) }; });
        check(`Phase 17: ${oaTopic}: the OpenAlex section is shown collapsed, below the list, every entry "estimated"`, !oa.hidden && !oa.open && oa.below && oa.est, JSON.stringify(oa));
      }
    }
    check('… every entry has a "Request removal" link to the issue form', ps.every((p) => /issues\/new\?template=supervisor-removal\.yml/.test(p.removal)));
    const shares = ps.map((p) => /(\d+) of (\d+) recent papers on this topic · (mainly|partly)/.exec(p.counts)).filter(Boolean);
    check('… "mainly" exactly when at least a third of their recent papers are on the topic', shares.every((m) => (Number(m[1]) / Number(m[2]) >= 1 / 3 - 1e-9) === (m[3] === 'mainly')));
    await sp.evaluate(() => { const b = document.getElementById('openonly'); b.checked = true; b.dispatchEvent(new Event('change')); });
    const open = await people();
    posted('… "Only institutions with open positions now" keeps only people with open positions listed', open.length > 0 && open.every((p) => p.jobs), `${open.length} of ${ps.length}`);
    await sp.goto(`${base}supervisors.html?c=${cid}&rg=india`);
    await sp.waitForFunction(() => !/^Loading/.test(document.getElementById('summary').textContent));
    const ind = await people();
    // The country ends the place line, before any " · from recent papers" note (Phase 16: a stale profile).
    const inIndia = (w) => /India$/.test(w.replace(/ · from recent papers$/, ''));
    check('… region India: only people in India', ind.every((p) => inIndia(p.where)), `${ind.length} people; ${ind.filter((p) => !inIndia(p.where)).slice(0, 2).map((p) => p.where).join(' | ')}`);
    await sp.goto(`${base}supervisors.html?rg=`); // leave "All regions" stored
    await page.goto(`${base}?q=quantum+chaos&rg=`);
    await page.waitForFunction(() => !/Loading/.test(document.getElementById('summary').textContent));
    await page.waitForFunction(() => !document.getElementById('suplink').hidden, null, { timeout: 10000 }).catch(() => {});
    const link = await page.evaluate(() => document.querySelector('#suplink a')?.getAttribute('href') ?? '');
    if (withPeople.some((c) => c.id === 'chaos')) check('a "quantum chaos" search links to its supervisor list', link === 'supervisors.html?c=chaos', link);
  }
  await sp.close();
}

// Footer link back to the homepage, on the search and status pages (Phase 13).
for (const pg of ['', 'status.html', 'supervisors.html']) {
  await page.goto(`${base}${pg}`);
  const home = await page.evaluate(() => document.querySelector('footer .home a')?.getAttribute('href'));
  check(`${pg || 'search page'}: footer links back to codebpr.com`, home === 'https://codebpr.com/', String(home));
}

// Related section: a concept member nobody mentions ("SYK") lists its concept's results apart.
r = await run('?q=SYK');
const rel = await page.evaluate(() => ({ hidden: document.getElementById('related').hidden, head: document.getElementById('related-head').textContent, n: document.querySelectorAll('#related-results .job').length }));
posted('"SYK" with almost no postings shows "Related: quantum chaos" in its own section', !rel.hidden && /Related: quantum chaos/.test(rel.head) && rel.n > 0, rel.head || r.summary);
r = await run('?q=holography');
check('… and a topic with many postings has no related section', await page.evaluate(() => document.getElementById('related').hidden));

// A word no posting has is dropped from the match, and the summary says so (code behaviour: strict on live too).
r = await run('?q=holography+qzxwvjk');
const struck = await page.evaluate(() => [...document.querySelectorAll('#summary .missing s')].map((x) => x.textContent));
check('a query with a word no posting has still finds the rest and says "Missing: qzxwvjk"',
  r.jobs.length > 0 && /Missing: qzxwvjk/.test(r.summary) && struck.join() === 'qzxwvjk', r.summary);

// expired=1: Pune JRFs are walk-ins that close within weeks (their PDFs now give the dates).
r = await run('?cat=phd&q=junior+research+fellow&expired=1');
posted('a Pune JRF shows under PhD with a guessed marker', r.jobs.some((j) => /IISER Pune/.test(j.sources) && j.badges.includes('PhD?')), r.summary);
r = await run('?cat=postdoc&q=junior+research+fellow&expired=1');
posted('… a bundled JRF + postdoc advert also shows under Postdoc (incl. expired)', r.jobs.some((j) => /IISER Pune/.test(j.sources) && j.badges.includes('PhD?')));

r = await run('?sort=deadline');
const dl = await page.evaluate(() => [...document.querySelectorAll('.job .dl')].map((e) => e.textContent));
// Guessed dates carry "?" (and "~" for an estimate): strip the markers before parsing.
const dates = dl.filter((l) => /^Deadline/.test(l)).map((l) => new Date(l.replace(/^Deadline (.*?) \(.*$/, '$1').replace(/[?~]/g, '').trim()).getTime());
check('sort by deadline is ascending', dates.length > 3 && dates.every((t, i) => i === 0 || t >= dates[i - 1]), dl[0]);
check('expired hidden by default', !r.jobs.some((j) => j.expired));
r = await run('?sort=deadline&expired=1&q=postdoc');
check('expired shown with the toggle', r.jobs.some((j) => j.expired) || /position/.test(r.summary), r.summary);

r = await run('?q=postdoc&cat=faculty');
posted('POSTDOC + JUNIOR postings show under Faculty', r.jobs.some((j) => j.badges.includes('Postdoc') && j.badges.includes('Faculty')));

// Phase 2
r = await run('?q=chaos');
const main = r.jobs.filter((j) => !j.general);
const viaOnly = main.find((j) => !/chao/i.test(j.text) && j.via.some((v) => /quantum chaos/.test(v)));
posted('"chaos" finds a posting without the word, and its chip says why', Boolean(viaOnly), viaOnly?.via.join(' | '));
check('… no control-engineering or probability posting via an expanded term', !main.some((j) => /control|probabilit|stochastic/i.test(j.title) && !/chao/i.test(j.text)));
r = await run('?q=chaos&cat=postdoc');
posted('"chaos" + Postdoc shows the general-calls section', Boolean(r.generalHead) && r.jobs.some((j) => j.general), r.generalHead);
r = await run('?q=topological&cat=postdoc');
const pos = (re) => r.jobs.filter((j) => !j.general).findIndex((j) => re.test(j.where));
const physRank = Math.max(pos(/Leeds/), pos(/Shanghai Jiao Tong/), pos(/Hanyang/));
const mathRank = Math.min(...[pos(/Southern Denmark/) >= 0 && r.jobs.findIndex((j) => /Quantum Mathematics/.test(j.title)), pos(/Hautes/)].filter((x) => x !== false && x >= 0));
posted('"topological" + Postdoc ranks Leeds, SJTU, Hanyang above the maths postings', physRank >= 0 && physRank < mathRank, `physics worst #${physRank + 1}, maths best #${mathRank + 1}`);
r = await run('?q=topological&cat=postdoc&f=physics');
check('Physics field group drops the maths postings', r.jobs.length > 5 && !r.jobs.some((j) => /Quantum Mathematics|Simons Collaboration on Perfection/.test(j.title)), r.summary);
const all = (await run('?q=postdoc')).summary.match(/\d+/)?.[0];
const hep = (await run('?q=postdoc&f=hep-th')).summary.match(/\d+/)?.[0];
const cm = (await run('?q=postdoc&f=cond-mat')).summary.match(/\d+/)?.[0];
check('hep-th and cond-mat facets filter', +hep > 0 && +cm > 0 && +hep < +all && +cm < +all, `all ${all}, hep-th ${hep}, cond-mat ${cm}`);
r = await run('?q=postdoc&ap=theory');
check('Theory filter hides obviously experimental postings', !r.jobs.some((j) => /experimental/i.test(j.title) && !/theor/i.test(j.title)), r.summary);
r = await run('?q=celestial+holography');
check('"Show more" hidden when everything is shown', r.jobs.length < 50 && !r.more, `${r.jobs.length} results, button ${r.more ? `shown: ${r.moreText}` : 'hidden'}`);
r = await run('?q=zzzzqx');
check('… and when nothing matches', !r.more);
await page.route('**/data/index.json', async (route) => { await new Promise((res) => setTimeout(res, 1500)); await route.continue().catch(() => {}); }); // the page may have moved on
await page.goto(`${base}?q=postdoc`);
const loadingMore = await page.evaluate(() => [document.getElementById('summary').textContent, getComputedStyle(document.getElementById('more')).display]);
check('… and while "Loading postings…" is up', /Loading/.test(loadingMore[0]) && loadingMore[1] === 'none', loadingMore.join(' / '));
await page.unroute('**/data/index.json');

// Phase 4
r = await run('?q=%22Three+Postdoc+Positions%22+oxford&expired=1');
const ox = r.jobs.find((j) => j.title === 'Postdoctoral Research Associate in Mathematical Physics' && /Oxford/.test(j.where));
const oxAlso = await page.evaluate(() => [...document.querySelectorAll('.job')].find((j) => /Oxford/.test(j.querySelector('.where')?.textContent ?? '') && /Mathematical Physics/.test(j.querySelector('h2').textContent))?.querySelector('.also')?.textContent ?? '');
posted('merged title names the subject; the other title is shown and found', /Three Postdoc Positions/.test(oxAlso), oxAlso);
posted('Oxford INSPIRE/AJO/MathJobs duplicate shows once, with every source', Boolean(ox) && r.jobs.filter((j) => /Oxford/.test(j.where) && /Mathematical Physics|Three Postdoc/.test(j.title)).length === 1
  && /INSPIRE/.test(ox.sources) && /AcademicJobsOnline/.test(ox.sources), ox?.sources);
posted('… and INSPIRE institutions show by full name', /University of Oxford/.test(ox?.where ?? '') && !/U\. Oxford \(main\)/.test(ox?.where ?? ''), ox?.where);
r = await run('?q=holography');
const lo = await page.evaluate(() => ({ prominent: document.getElementById('linkouts').classList.contains('prominent'), links: [...document.querySelectorAll('#linkouts a.board')].map((a) => a.href) }));
check('link-out row fills the query into each board\'s search', lo.links.length >= 8 && lo.links.every((h) => /holography/.test(h)) && !lo.prominent, lo.links.slice(0, 3).join(' '));
r = await run('?q=SYK');
const syk = await page.evaluate(() => ({ prominent: document.getElementById('linkouts').classList.contains('prominent'), first: document.querySelector('#linkouts a.board')?.href, n: document.querySelectorAll('.job').length }));
r = await run('?q=zzzzqx+syk');
const none = await page.evaluate(() => ({ prominent: document.getElementById('linkouts').classList.contains('prominent'), first: document.querySelector('#linkouts a.board')?.href }));
check('nothing found: the link-out boards take the result list\'s place', none.prominent && /zzzzqx%20syk/.test(none.first), `${none.first}; "SYK" itself: ${syk.n} results${syk.prominent ? ', link-outs shown prominently' : ''}`);
if (shots) await page.screenshot({ path: path.join(shots, 'no-results.png') });
await page.goto(`${base}?q=topological`);
await page.waitForFunction(() => !/Loading/.test(document.getElementById('summary').textContent));
await page.click('#fields button:nth-child(2)'); // Physics
r = await run('?q=topological');
const kept = await page.evaluate(() => ({ url: location.search, on: document.querySelector('#fields [aria-checked="true"]')?.firstChild.textContent }));
r = await run('?q=topological&f=');
const over = await page.evaluate(() => document.querySelector('#fields [aria-checked="true"]')?.firstChild.textContent);
check('the field facet is remembered; a URL parameter overrides it', kept.on === 'Physics' && /f=physics/.test(kept.url) && over === 'All fields', `${kept.on} ${kept.url}; with f= → ${over}`);
await page.evaluate(() => localStorage.removeItem('aj-prefs'));

await page.setViewportSize({ width: 390, height: 900 });
r = await run('?q=AdS%2FCFT');
const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
check('no horizontal scroll at phone width', !overflow);
if (shots) await page.screenshot({ path: path.join(shots, 'phone-adscft.png') });

// Phase 6: every IISER. Expand the result list fully, then count institutions.
const allJobs = async (qs) => {
  await run(qs);
  for (let i = 0; i < 40 && await page.evaluate(() => getComputedStyle(document.getElementById('more')).display !== 'none'); i++) {
    await page.click('#more');
  }
  return page.evaluate(() => [...document.querySelectorAll('#results .job')].map((j) => ({ where: j.querySelector('.where')?.textContent ?? '', expired: j.classList.contains('expired') })));
};
const iisers = (jobs) => [...new Set(jobs.map((j) => /IISER (?:Pune|Kolkata|Mohali|Bhopal|Thiruvananthapuram|TVM|Tirupati|Berhampur)/.exec(j.where)?.[0]).filter(Boolean))];
const jrfAll = await allJobs('?q=JRF+physics&cat=phd&expired=1&f=');
posted('"JRF physics" + PhD (incl. expired) has postings from at least four IISERs', iisers(jrfAll).length >= 4, iisers(jrfAll).join(', '));
const physOpen = await allJobs('?q=physics&cat=phd&f=');
posted('"physics" + PhD shows at least one open IISER posting', iisers(physOpen).length >= 1, `${iisers(physOpen).join(', ') || 'none'} (${physOpen.length} open results)`);
r = await run('?q=holography&f=');
for (let i = 0; i < 20 && await page.evaluate(() => !document.getElementById('general-more').hidden); i++) await page.click('#general-more');
const generalIiser = await page.evaluate(() => [...document.querySelectorAll('#general .job')].filter((j) => /IISER/.test(j.querySelector('.where')?.textContent ?? '') && /ph\.?\s?d|admission/i.test(j.querySelector('h2').textContent)).map((j) => j.querySelector('h2').textContent));
posted('IISER PhD admissions calls show among the general calls of a physics topic', generalIiser.length > 0, generalIiser.slice(0, 3).join(' | '));

// Phase 5: PDF adverts.
// "condensed matter" has ~200 board hits; a Pune PDF-only hit may sit below the first page, so
// also try a rarer term from the same advert family.
let pdfHit = null;
for (const q of ['condensed+matter+pune', 'magnon', 'condensed+matter']) {
  r = await run(`?q=${q}&expired=1&f=`);
  pdfHit = r.jobs.find((j) => /IISER Pune/.test(j.sources) && /PDF advert/.test(j.why));
  if (pdfHit) break;
}
posted('a Pune ad matched only through its PDF says "matched in PDF"', Boolean(pdfHit), pdfHit ? `${pdfHit.title}: ${pdfHit.why}` : r.summary);
r = await run('?q=project+associate&expired=1&f=');
const withFacts = r.jobs.find((j) => /IISER Pune/.test(j.sources) && /Advt\. No\./.test(j.facts));
posted('… Pune cards show Advt. No. / project / age-limit facts', Boolean(withFacts), withFacts?.facts);

// Stale-data banner: none while fresh, shown when the last crawl is over 26 hours old.
const idxMeta = await (await fetch(`${base}data/index.json`)).json();
const ageH = (Date.now() - Date.parse(idxMeta.built)) / 3.6e6;
r = await run('?q=holography');
const staleNow = await page.evaluate(() => !document.getElementById('stale').hidden);
check('no stale-data banner while the data is fresh', staleNow === (ageH > 26), `data ${ageH.toFixed(1)} h old, banner ${staleNow ? 'shown' : 'hidden'}`);
const later = await browser.newPage({ serviceWorkers: 'block' });
await later.addInitScript((skew) => { const now = Date.now; Date.now = () => now() + skew; }, Math.max(0, (27 - ageH) * 3.6e6));
await later.goto(`${base}?q=holography`);
await later.waitForFunction(() => !/Loading/.test(document.getElementById('summary').textContent));
const staleSearch = await later.evaluate(() => (document.getElementById('stale').hidden ? '' : document.getElementById('stale').textContent));
await later.goto(`${base}status.html`);
await later.waitForFunction(() => !/Loading/.test(document.getElementById('lede').textContent));
const staleStatus = await later.evaluate(() => (document.getElementById('stale').hidden ? '' : document.getElementById('stale').textContent));
await later.close();
check('"data is N hours old" warning on search and status pages after 26 h', /data is 2\d hours old/.test(staleSearch) && /data is 2\d hours old/.test(staleStatus), staleSearch.slice(0, 60));

// Phase 7: an institute's own postdoc call is searchable; ICTS's merges with its INSPIRE/AJO copies;
// a standing call reads as rolling. All depend on what is posted now: warnings on the live site.
{
  const inst = await run('?q=ICTS%20IMSc%20postdoctoral&cat=postdoc&expired=1&f=');
  const hit = inst.jobs.find((j) => /ICTS|Theoretical Sciences|Mathematical Sciences|IMSc/.test(`${j.where} ${j.sources}`));
  posted('an IMSc or ICTS postdoc call is searchable', Boolean(hit), hit ? `${hit.title} (${hit.sources})` : inst.summary);
  const icts = (await run('?q=ICTS%20Postdoctoral%20Program%202027&expired=1&f=')).jobs.filter((j) => /ICTS.{0,10}Postdoctoral Program 2027/i.test(j.title));
  posted('ICTS Postdoctoral Program 2027 shows once, with INSPIRE + AJO + ICTS sources', icts.length === 1 && /INSPIRE/.test(icts[0].sources) && /AcademicJobsOnline/.test(icts[0].sources) && /ICTS/.test(icts[0].sources),
    icts.map((j) => `${j.title} [${j.sources}]`).join(' | ') || 'not found');
  const roll = (await run('?q=post-doctoral%20fellowships%20IMSc%20RRI&cat=postdoc&f=')).jobs.find((j) => /IMSc|RRI|Raman/.test(`${j.title} ${j.where}`));
  posted('a standing call (IMSc or RRI postdoc) reads "Rolling call" and never "possibly closed"', Boolean(roll && /Rolling call/.test(roll.line) && !/possibly closed/.test(roll.line)), roll ? roll.line : 'not found');
}

// Phase 8: IIT postings. All depend on what is posted now: warnings on the live site.
{
  const iit = (j) => /Indian Institute of Technology|\bIIT\b/.test(`${j.where} ${j.sources}`);
  const jrf = (await run('?q=junior%20research%20fellow%20IIT&expired=1&f=')).jobs.find(iit);
  posted('an IIT JRF or project position is searchable', Boolean(jrf), jrf ? `${jrf.title} (${jrf.where})` : 'not found');
  const pd = (await run('?q=postdoctoral%20fellow%20IIT&cat=postdoc&expired=1&f=')).jobs.find(iit);
  posted('an IIT postdoc is searchable', Boolean(pd), pd ? `${pd.title} (${pd.where})` : 'not found');
  // Rolling calls have no deadline, so they sort last in "Open calls": show the whole section first.
  await run('?q=holography&f=physics&cat=faculty');
  for (let i = 0; i < 20 && await page.isVisible('#general-more'); i++) await page.click('#general-more');
  const open = (await page.evaluate(() => [...document.querySelectorAll('#general .job')].map((j) => ({
    title: j.querySelector('h2').textContent, where: j.querySelector('.where')?.textContent ?? '',
    sources: j.querySelector('.sources').textContent, line: j.querySelector('.line').textContent, general: true,
  })))).find((j) => iit(j) && /Rolling call/.test(j.line));
  posted('an IIT rolling faculty call that lists Physics shows under "Open calls" for a physics query', Boolean(open), open ? `${open.title} (${open.where})` : 'not found');
  const drive = (await run('?q=special%20recruitment%20drive&expired=1&f=')).jobs.find((j) => j.badges.some((b) => /Reserved categories only|Foreign nationals only/.test(b)));
  posted('a special recruitment drive shows its badge', Boolean(drive), drive ? `${drive.title}: ${drive.badges.join(', ')}` : 'not found');
  const soft = (await run('?q=postdoctoral%20review&f=')).jobs.find((j) => /AcademicJobsOnline|MathJobs/.test(j.sources) && /review from/.test(j.line));
  posted('an AJO/MathJobs soft deadline reads "Rolling call · review from …"', Boolean(soft), soft ? `${soft.title}: ${soft.line}` : 'not found');
}

await page.goto(`${base}status.html`);
await page.waitForFunction(() => !/Loading/.test(document.getElementById('lede').textContent));
const st = await page.evaluate(() => ({
  lede: document.getElementById('lede').textContent,
  summary: document.getElementById('summary').textContent,
  rows: [...document.querySelectorAll('#sources tbody tr .id')].map((e) => e.textContent),
  groups: [...document.querySelectorAll('#sources tr.inst th')].map((e) => e.textContent),
  pills: [...document.querySelectorAll('#sources tbody tr .pill')].map((e) => e.className.replace('pill ', '')),
  dateWraps: [...document.querySelectorAll('#sources td.date')].some((td) => { const r = document.createRange(); r.selectNodeContents(td); return new Set([...r.getClientRects()].map((x) => Math.round(x.top))).size > 1; }),
}));
const health = await (await fetch(`${base}data/health.json`)).json().catch(() => null);
check('status page lists every source', st.rows.length > 0 && (!health || Object.keys(health.sources).every((id) => st.rows.includes(id))) && !/null|undefined/.test(st.lede), `${st.rows.length} sources: ${st.lede}`);

// Phase 7: every research-institute source is on the status page (crawled or link-out), and ARIES,
// the slow host, finished or was cut off within its watchdog.
const PHASE7 = ['iisc-contractual', 'icts-opportunities', 'iop', 'sinp', 'rri-postdoc', 'bose', 'iucaa',
  'tifrh-postdoc', 'tifrh-jrf', 'ncra-postdoc', 'isi-bangalore', 'aries', 'niser-fixed-term', 'jncasr', 'iia',
  'imsc-programmes', 'imsc-other', 'isi-kolkata-linkout', 'iacs', 'cmi', 'tifr', 'hri', 'ipr', 'prl'];
check('status page lists every Phase 7 institute source (crawled, partial or link-out)', PHASE7.every((id) => st.rows.includes(id)), PHASE7.filter((id) => !st.rows.includes(id)).join(', ') || `${PHASE7.length} listed`);
{
  const a = health?.sources?.aries;
  const ARIES_LIMIT_MS = 5 * 60_000; // config/sources.yaml timeoutMin: 5
  // Not crawled this run (a dispatch for a few sources): nothing to time.
  check('ARIES finished or was cut off within its watchdog', !health || a?.crawled === false || (a && a.ms <= ARIES_LIMIT_MS + 5000 && (a.ok || a.error === 'WATCHDOG' || a.staleItems != null)),
    a?.crawled === false ? 'not crawled this run' : a ? `${a.ok ? 'ok' : a.error} in ${(a.ms / 1000).toFixed(0)} s` : 'no aries entry');
  const ok7 = PHASE7.filter((id) => health?.sources?.[id]?.crawled && !health.sources[id].ok);
  posted('Phase 7 crawled sources are green', ok7.length === 0, ok7.join(', ') || 'all OK');
}

// A row may also read "Warning": one failed run (a host timeout; the previous postings are kept). That is the host, not
// the code, so it is listed but doesn't fail; "Failed" (three runs in a row) does.

// Phase 8: every IIT source (config/sources.yaml ids iit-*) is on the status page, green, backfilling,
// or a link-out: never failing or "not crawled". Code behaviour: strict on the live site too.
{
  const iitIds = health ? Object.keys(health.sources).filter((id) => id.startsWith('iit-')) : [];
  const states = await page.evaluate(() => Object.fromEntries([...document.querySelectorAll('#sources tbody tr')]
    .map((tr) => [tr.querySelector('.id')?.textContent, tr.querySelector('.pill')?.textContent]).filter(([id]) => id)));
  const { bad, warned } = sortStates(iitIds, states);
  check('every IIT source on the status page is OK, backfilling or a link-out (one bad run warns)', iitIds.length >= 70 && bad.length === 0,
    `${iitIds.length} IIT sources${bad.length ? `; ${bad.map((id) => `${id}: ${states[id] ?? 'missing'}`).join(', ')}` : ''}${warned.length ? `; warning: ${warned.join(', ')}` : ''}`);
}

// Phase 10: every NIT source (ids nit-*) is on the status page, green, backfilling or a link-out, and all
// 31 NITs have a row. Code behaviour: strict on the live site too.
{
  const NITS = ['agartala', 'allahabad', 'andhra', 'arunachal', 'bhopal', 'calicut', 'delhi', 'durgapur', 'goa', 'hamirpur', 'jaipur',
    'jalandhar', 'jamshedpur', 'karnataka', 'kurukshetra', 'manipur', 'meghalaya', 'mizoram', 'nagaland', 'nagpur', 'patna', 'puducherry',
    'raipur', 'rourkela', 'sikkim', 'silchar', 'srinagar', 'surat', 'trichy', 'uttarakhand', 'warangal'];
  const nitIds = health ? Object.keys(health.sources).filter((id) => id.startsWith('nit-')) : [];
  const states = await page.evaluate(() => Object.fromEntries([...document.querySelectorAll('#sources tbody tr')]
    .map((tr) => [tr.querySelector('.id')?.textContent, tr.querySelector('.pill')?.textContent]).filter(([id]) => id)));
  const { bad, warned } = sortStates(nitIds, states);
  const missing = NITS.filter((k) => !nitIds.some((id) => id === `nit-${k}` || id.startsWith(`nit-${k}-`)));
  check('every NIT source on the status page is OK, backfilling or a link-out (one bad run warns); all 31 NITs listed', nitIds.length >= 55 && bad.length === 0 && missing.length === 0,
    `${nitIds.length} NIT sources${bad.length ? `; ${bad.map((id) => `${id}: ${states[id] ?? 'missing'}`).join(', ')}` : ''}${missing.length ? `; no source: ${missing.join(', ')}` : ''}${warned.length ? `; warning: ${warned.join(', ')}` : ''}`);
}

// Phase 10: NIT postings. What's posted now warns; announcements never being postings is code behaviour.
{
  const nit = (j) => /National Institute of Technology|\bNIT\b/.test(`${j.where} ${j.sources}`);
  const jrf = (await run('?q=junior%20research%20fellow%20NIT&expired=1&f=')).jobs.find(nit);
  posted('an NIT JRF or project position is searchable', Boolean(jrf), jrf ? `${jrf.title} (${jrf.where})` : 'not found');
  const fac = (await run('?q=faculty%20NIT&cat=faculty&expired=1&f=')).jobs.find(nit);
  posted('an NIT faculty advert is searchable', Boolean(fac), fac ? `${fac.title} (${fac.where})` : 'not found');
  const NOISE = /\b(?:e-?tenders?|tender\s+notice|notice\s+inviting\s+tender|quotations?|GeM|e-?procurement|merit\s+list|answer\s+keys?|admit\s+card)\b|^\s*results?\b/i;
  const leaked = [];
  for (const q of ['tender', 'quotation', 'merit%20list', 'result']) leaked.push(...(await run(`?q=${q}%20NIT&expired=1&f=`)).jobs.filter((j) => nit(j) && NOISE.test(j.title)));
  check('no NIT tender, quotation or result list is a posting', leaked.length === 0, leaked.map((j) => j.title).slice(0, 3).join(' | ') || 'none');
}

// Phase 11: OCR. A scanned advert found through words only its scan holds (the card says "read by OCR"); what is
// posted now warns on the live site.
{
  let hit = null;
  for (const q of ['frameworks%20MNNIT', 'junior%20research%20fellow%20NIT', 'project%20NIT', 'research%20associate%20IIT']) {
    hit = (await run(`?q=${q}&expired=1&f=`)).jobs.find((j) => /read by OCR/.test(j.why));
    if (hit) break;
  }
  posted('a scanned NIT or IIT advert matches through its OCR text ("scanned PDF, read by OCR")', Boolean(hit), hit ? `${hit.title.slice(0, 80)}: ${hit.why.slice(0, 120)}` : 'not found');
}

// A source with more new PDFs than one run fetches shows "Backfilling, N waiting", not OK.
{
  const fill = await browser.newPage();
  await fill.route('**/data/health.json', async (route) => {
    const res = await route.fetch();
    const h = await res.json();
    const id = Object.keys(h.sources).find((k) => h.sources[k].crawled && h.sources[k].ok);
    if (id) h.sources[id].pdf = { ...(h.sources[id].pdf ?? {}), deferred: 37 };
    await route.fulfill({ response: res, json: h });
  });
  await fill.goto(`${base}status.html`);
  await fill.waitForFunction(() => !/Loading/.test(document.getElementById('lede').textContent));
  const pills = await fill.evaluate(() => [...document.querySelectorAll('#sources .pill')].map((p) => p.textContent));
  await fill.close();
  check('a PDF backlog shows "Backfilling, N waiting" on the status page', pills.includes('Backfilling, 37 waiting'), pills.filter((p) => !/^OK$/.test(p)).slice(0, 4).join(' | '));
}

// Phase 11: one failed run reads "Warning"; three in a row, "Failed" (the health-issue trigger). Code behaviour.
{
  const f = await browser.newPage();
  let ids = [];
  await f.route('**/data/health.json', async (route) => {
    const res = await route.fetch();
    const h = await res.json();
    ids = Object.keys(h.sources).filter((k) => h.sources[k].crawled && h.sources[k].ok).slice(0, 2);
    const fail = (id, streak) => Object.assign(h.sources[id], { ok: false, error: 'UND_ERR_CONNECT_TIMEOUT', items: 0, staleItems: 5, zeroStreak: streak });
    if (ids.length === 2) { fail(ids[0], 1); fail(ids[1], 3); }
    await route.fulfill({ response: res, json: h });
  });
  await f.goto(`${base}status.html`);
  await f.waitForFunction(() => !/Loading/.test(document.getElementById('lede').textContent));
  const st = await f.evaluate(() => Object.fromEntries([...document.querySelectorAll('#sources tbody tr')]
    .map((tr) => [tr.querySelector('.id')?.textContent, tr.querySelector('.pill')?.textContent]).filter(([id]) => id)));
  await f.close();
  check('one failed run shows "Warning", three in a row "Failed"', ids.length === 2 && st[ids[0]] === 'Warning' && st[ids[1]] === 'Failed', ids.map((id) => `${id}: ${st[id]}`).join(', '));
}


check('status summary line counts OK, link-outs, warnings, failing', /^\d+ OK · \d+ link-outs? · \d+ warnings? · \d+ failing/.test(st.summary), st.summary);
const ORDER = { fail: 0, warn: 1, skip: 2, fill: 3, ok: 3, idle: 4 }; // as site/status.js
check('… problem rows first, institution pages grouped, Last OK on one line',
  st.pills.length > 0 && st.groups.some((g) => /IISER Pune/.test(g)) && !st.dateWraps
  && st.pills.slice(0, st.pills.findIndex((p) => ORDER[p] >= 2) >>> 0).every((p) => ORDER[p] < 2),
  `groups: ${st.groups.join(' | ')}`);

check('no console errors', errors.length === 0, errors.slice(0, 3).join(' | '));
await browser.close();
server?.close();
if (warnings.length) console.log(`${warnings.length} warning${warnings.length > 1 ? 's' : ''} (checks that depend on current postings; not failures on the live site)`);
process.exitCode = checks.every((c) => c.ok) ? 0 : 1;
