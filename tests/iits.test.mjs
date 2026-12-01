// Phase 8: the IITs, plus the rules that came with them (IPDF, contract faculty, project/research
// scientists with a PhD, rolling and closed faculty adverts, special recruitment drives), AJO's
// enforced deadlines, the json-api adapter, and empty-by-design pages. Fixtures are trimmed pages
// fetched on 2026-11-30.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { loadConfig } from '../crawler/lib/config.mjs';
import { makeCategorizer, makeFieldTagger } from '../crawler/lib/categorize.mjs';
import { normalize } from '../crawler/lib/normalize.mjs';
import * as htmlList from '../crawler/adapters/html-list.mjs';
import * as htmlTable from '../crawler/adapters/html-table.mjs';
import * as htmlPage from '../crawler/adapters/html-page.mjs';
import * as rss from '../crawler/adapters/rss.mjs';
import * as jsonApi from '../crawler/adapters/json-api.mjs';
import * as jsRendered from '../crawler/adapters/js-rendered.mjs';

const cfg = await loadConfig();
const cat = makeCategorizer(cfg.categories);
const fieldsOf = makeFieldTagger(cfg.fields);
const simple = (r) => r.map((c) => `${c.category}:${c.confidence}`);
const ADAPTER = { 'html-list': htmlList, 'html-table': htmlTable, 'html-page': htmlPage, rss, 'json-api': jsonApi, 'js-rendered': jsRendered };
const src = (id) => cfg.sources.find((s) => s.id === id);
const fx = (p) => readFile(new URL(`./fixtures/${p}`, import.meta.url), 'utf8');
const today = '2026-11-30';

/** Crawl one source from fixtures: {url: file}, '' standing for the source URL. Unknown URLs 404. */
async function crawlFx(id, pages, { source: override = {} } = {}) {
  const s = { ...src(id), ...override };
  const map = Object.fromEntries(Object.entries(pages).map(([k, v]) => [k || s.url, v]));
  const calls = [];
  const get = async (u, opts = {}) => {
    calls.push(opts.method ? `${opts.method} ${u}` : u);
    if (!(u in map)) throw Object.assign(new Error(`unexpected ${u}`), { code: 'HTTP_404' });
    return { url: u, status: 200, body: await fx(map[u]) };
  };
  const h = { get, json: async (u, opts) => { const r = await get(u, opts); return { ...r, data: JSON.parse(r.body) }; } };
  const m = new Map();
  // js-rendered: the saved render (HTML, or the captured data response) stands in for the browser.
  // A key '<url>#also' stands for a second captured data response (render captureAlso).
  const render = async (u) => { calls.push(`RENDER ${u}`); if (!(u in map)) throw Object.assign(new Error(`unexpected render ${u}`), { code: 'HTTP_404' }); return { url: u, status: 200, body: await fx(map[u]), ...(`${u}#also` in map ? { also: await fx(map[`${u}#also`]) } : {}) }; };
  const items = await ADAPTER[s.adapter].crawl(s, { http: h, log: () => {}, cache: { get: async (k) => m.get(k) ?? null, set: async (k, v) => { m.set(k, v); } }, today, render });
  const posts = items.map((it) => normalize(it, { categorize: cat, fieldsOf, sourceName: s.name, today }));
  return { items, posts, calls, find: (re) => posts.find((p) => re.test(p.title)) };
}
const cats = (p) => simple(p.categories).join(',');

// ---- empty by design --------------------------------------------------------------------------

test('emptyOk: an empty postings table, or one commented out whole, is the page\'s own state', async () => {
  const niser = await crawlFx('niser-fixed-term', { '': 'niser/ft-cr-empty.html' });
  assert.equal(niser.items.length, 0);
  assert.equal(niser.items.listFound, true, 'the table with its header is there, with no rows');
  const bhopal = await crawlFx('iiser-bhopal-pdf', { '': 'iiser-bhopal/vacancy-commented.html' });
  assert.equal(bhopal.items.length, 0, 'commented-out rows are not postings');
  assert.equal(bhopal.items.listFound, true, 'the listing is present inside a comment');
  const other = await crawlFx('iiser-bhopal-pdf', { '': 'niser/ft-cr-empty.html' });
  assert.equal(other.items.listFound, false, 'a page without the configured columns is broken, not empty');
  assert.equal(src('niser-fixed-term').emptyOk, true);
  assert.equal(src('iiser-bhopal-pdf').emptyOk, true);
});

// ---- categories ------------------------------------------------------------------------------

const norm = (raw) => normalize({ source: 'x', sourceId: 'x:1', url: 'https://example.org/a', institution: 'IIT Kanpur', ...raw }, { categorize: cat, fieldsOf, sourceName: 'x' });

test('Institute Post-Doctoral Fellow / IPDF is a postdoc and a fellowship', () => {
  for (const t of ['Advertisement for the Position of Institute Post Doctoral Fellow', 'Institute Post-Doctoral Fellowships', 'Post-Doctoral Fellowship (IPDF)', 'IPDF (Mathematics)', 'Applications for I-PDF 2026']) {
    assert.deepEqual(simple(cat({ title: t })), ['postdoc:medium', 'fellowship:medium'], t);
  }
});

test('Assistant Professor Grade I/II, also on contract, is faculty; "on contract" alone is not', () => {
  assert.deepEqual(simple(cat({ title: 'Assistant Professor Grade I' })), ['faculty:medium']);
  for (const t of ['Rolling Advertisement No. IITD/2026/AP-2 for the post of Assistant Professor (Grade-I/II)', 'Assistant Professor Grade II (Contract)',
    'Assistant Professor on contract basis for the first three years', 'Advertisement for the teaching position on contractual basis in the Department of Bioscience']) {
    assert.deepEqual(simple(cat({ title: t })), ['faculty:medium'], t);
  }
  assert.ok(!simple(cat({ title: 'Vacancy for the engagement of "MTSO (Accounts) (on-Outsourced)" on contract' })).some((c) => c.startsWith('faculty')));
  assert.ok(!simple(cat({ title: 'Recruitment of Project Engineer (Civil & Electrical) - On Contract' })).some((c) => c.startsWith('faculty')));
  assert.ok(!simple(cat({ title: 'Recruitment to non-teaching positions on contract' })).some((c) => c.startsWith('faculty')));
});

test('Project / Research Scientist is a postdoc (medium) when the advert asks for a PhD, otherwise other', () => {
  assert.deepEqual(simple(cat({ title: 'Project Research Scientist-III (Non-Medical)', body: 'Essential qualification: Ph.D. in Physics with 3 years of experience.' })), ['postdoc:medium']);
  assert.deepEqual(simple(cat({ title: 'Research Scientist (Advertisement No. M-3/26-27)', body: 'at least five years of significant research experience after their Ph. D.' })), ['postdoc:medium']);
  assert.deepEqual(simple(cat({ title: 'Project Scientist I', body: 'Doctoral degree in Science or Masters in Engineering' })), ['postdoc:medium']);
  assert.deepEqual(simple(cat({ title: 'Project Scientist I', body: 'M.Tech in Electrical Engineering with two years of experience.' })), ['other:medium']);
  assert.deepEqual(simple(cat({ title: 'Research Scientist' })), ['other:low'], 'no text, no PhD: not guessed');
});

// ---- rolling, closed and reserved-category adverts -------------------------------------------

test('rolling faculty advert with Physics: rolling, faculty, and every physics subfield (a general call)', () => {
  const p = norm({ title: 'Rolling 2026-001 Advertisement (domain specific)', body: 'This is a rolling advertisement. Applications will be processed periodically. Departments: Aerospace Engineering, Chemistry, Mathematics and Statistics, Physics. Assistant Professor Grade I / Grade II.' });
  assert.equal(p.rolling, true);
  assert.equal(p.deadline, null);
  assert.ok(simple(p.categories).includes('faculty:low'), `named only in the advert text: ${simple(p.categories)}`);
  for (const f of ['physics', 'hep-th', 'cond-mat', 'gr-qc']) assert.ok(p.fields.includes(f), `${f} in ${p.fields}`);
  const dated = norm({ title: 'Faculty Recruitment', deadline: '2026-11-26', body: 'Departments: Physics, Chemistry.' });
  assert.ok(!dated.fields.includes('hep-th'), 'a dated faculty advert is not expanded');
});

test('closed adverts: "Online application is closed" and kin expire the posting, even a rolling one', () => {
  const iitm = norm({ title: 'Rolling Advertisement – 2026, Advertisement No. IITM/R/1/2026', body: 'for the post of Assistant Professor. Online application is closed.' });
  assert.equal(iitm.rolling, true);
  assert.deepEqual(iitm.closed, { cue: 'Online application is closed', from: 'page' });
  assert.ok(norm({ title: 'Rolling advertisement for Faculty Position at IIT Goa (Currently not accepting applications – (2 Oct 2021))' }).closed);
  assert.ok(norm({ title: 'Regular Recruitment Drive (Rolling Advertisement)', body: 'This application window closed on 31 July 2026 at 11:59 PM (IST).' }).closed);
  assert.equal(norm({ title: 'Junior Research Fellow', body: 'Shortlisted candidates will be informed. The selection committee may close the process.' }).closed, null);
  assert.equal(norm({ title: 'Postdoc', scheme: 'ajo', body: 'Applications are closed after the deadline.' }).closed, null, 'boards remove closed adverts themselves');
});

test('special recruitment drives are flagged, from the title (medium) or the PDF (low); reservation clauses are not', () => {
  for (const t of ['Faculty Recruitment for Special Recruitment Drive (Backlog Vacancies)', 'Special Drive for SC/ST/OBC-NCL/PwBD/EWS [Assistant Professor (Grade-I/II)]',
    'Rolling Advertisement No. IITRPR/FACRECT/07/2025 for faculty positions (SC/ST/OBC/EWS) under special drive', '2026 SPECIAL ADVERTISEMENT FOR RECRUITMENT OF SC/ST/OBC/EWS/PD CANDIDATES (for SC/ST)']) {
    assert.equal(norm({ title: t }).restricted?.confidence, 'medium', t);
  }
  assert.equal(norm({ title: 'Faculty positions', pdfText: 'Applications are invited from Indian nationals belonging to reserved categories (SC, ST, OBC, EWS and PwD) under special recruitment drive.' }).restricted?.confidence, 'low');
  assert.equal(norm({ title: 'Junior Research Fellow', body: 'Upper age limit 28 years, relaxable by 5 years for SC/ST and 3 years for OBC (NCL) candidates.' }).restricted, null);
  assert.equal(norm({ title: 'Junior Research Fellow (SC/ST relaxation as per GoI norms)', pdfText: 'Reservation for SC/ST/OBC as per rules.' }).restricted, null, 'a relaxation note is not a drive');
});

// ---- AJO: enforced and soft deadlines ---------------------------------------------------------

import * as ajo from '../crawler/adapters/ajo.mjs';
import { isExpired } from '../search/query.js';

test('AJO job pages: the "deadline enforced" star', async () => {
  assert.equal(ajo.parseEnforced(await fx('ajo/job-32461-enforced.html')), true);
  assert.equal(ajo.parseEnforced(await fx('ajo/job-32236-soft.html')), false);
  assert.equal(ajo.parseEnforced('<html><body>No deadline block</body></html>'), null);
});

async function crawlAjo({ perRun, cached = {}, budgetSec, slowMs = 0, edit, tagger } = {}) {
  let feed = await fx('ajo/feed-soft.json');
  if (edit) feed = edit(feed);
  const pages = { 'https://academicjobsonline.org/ajo/jobs/32461': 'ajo/job-32461-enforced.html', 'https://academicjobsonline.org/ajo/jobs/32236': 'ajo/job-32236-soft.html',
    'https://academicjobsonline.org/ajo/jobs/32304': 'ajo/job-32236-soft.html' };
  const calls = [];
  const http = {
    json: async (u) => { calls.push(u); return { data: JSON.parse(feed) }; },
    get: async (u, o) => { calls.push(u); if (slowMs) await new Promise((r) => setTimeout(r, slowMs)); assert.equal(o?.conditional, false, 'one-off page, no 304 body cache'); return { url: u, body: await fx(pages[u]) }; },
  };
  const m = new Map(Object.entries(cached));
  const items = await ajo.crawl({ ...src('ajo'), enforcedPerRun: perRun, enforcedBudgetSec: budgetSec }, { http, log: () => {}, cache: { get: async (k) => m.get(k) ?? null, set: async (k, v) => { m.set(k, v); } }, today, fieldsOf: tagger });
  const posts = Object.fromEntries(items.map((it) => [it.sourceId, normalize(it, { categorize: cat, fieldsOf, sourceName: 'AJO' })]));
  return { items, posts, calls, cache: m };
}

test('AJO: an unenforced deadline is a review date; the advert stays open until its listed-until date', async () => {
  const { posts, calls } = await crawlAjo();
  const soft = posts['ajo:32236'];
  assert.equal(soft.rolling, true);
  assert.equal(soft.deadline, null);
  assert.equal(soft.reviewFrom, '2026-10-01');
  assert.equal(soft.until, '2026-12-01');
  const enforced = posts['ajo:32461'];
  assert.equal(enforced.rolling, false);
  assert.equal(enforced.deadline, '2026-10-15', 'enforced: a hard deadline (now past)');
  assert.equal(calls.filter((u) => /\/ajo\/jobs\//.test(u)).length, 3, 'one job page per posting whose deadline is before listed-until');
});

test('AJO: "full consideration by <deadline> … until filled" in the text makes it rolling before the page is read', async () => {
  const { posts } = await crawlAjo({ perRun: 0 });
  const tdli = posts['ajo:32304'];
  assert.equal(tdli.rolling, true);
  assert.equal(tdli.reviewFrom, '2026-12-20');
  assert.equal(tdli.until, '2027-01-31');
  assert.equal(posts['ajo:32236'].rolling, false, 'unread page, no review phrase on the same date: the deadline stands');
  assert.equal(posts['ajo:32236'].deadline, '2026-10-01');
});

test('AJO: job pages are read once (cached) and capped per run; the rest wait, shown as a backlog', async () => {
  const first = await crawlAjo({ perRun: 1 });
  assert.deepEqual(first.items.backlog, { what: 'job pages', waiting: 2, perRun: 1 });
  const again = await crawlAjo({ perRun: 150, cached: Object.fromEntries(first.cache) });
  assert.equal(again.calls.filter((u) => /\/ajo\/jobs\//.test(u)).length, 2, 'the page read last run is not fetched again');
  assert.equal(again.items.backlog.waiting, 0);
});

test('display: a soft AJO deadline hides after listed-until; a closed advert is expired', () => {
  assert.equal(isExpired({ roll: 1, rv: '2026-10-01', un: '2026-12-01' }, '2026-11-30'), false);
  assert.equal(isExpired({ roll: 1, rv: '2026-10-01', un: '2026-12-01' }, '2026-12-02'), true);
  assert.equal(isExpired({ roll: 1, cl: 'm' }, '2026-11-30'), true);
});

// ---- json-api adapter -----------------------------------------------------------------------

test('json-api: paths, templates over arrays, ISO timestamps read in IST', () => {
  const row = { a: { b: 'x' }, jobs: [{ job_name: 'Physics' }, { job_name: 'Chemistry' }], files: [{ id: 7 }, { id: 9 }] };
  assert.deepEqual(jsonApi.valuesAt(row, 'jobs[].job_name'), ['Physics', 'Chemistry']);
  assert.equal(jsonApi.render(row, '{a.b} in {jobs[].job_name}'), 'x in Physics, Chemistry');
  assert.deepEqual(jsonApi.renderEach(row, 'https://h/f/{files[].id}'), ['https://h/f/7', 'https://h/f/9']);
  assert.deepEqual(jsonApi.renderEach(row, 'https://h/{missing}'), [], 'a template with a missing field gives no URL');
  assert.equal(jsonApi.apiDate('2026-11-30T20:00:00.000Z'), '2026-12-01', '20:00 UTC is the next day in IST');
  assert.equal(jsonApi.apiDate('2026-12-14T00:00:00.000Z'), '2026-12-14');
  assert.equal(jsonApi.apiDate('27-Nov-2026'), '2026-11-27');
  assert.equal(jsonApi.apiDate('1795065570247'), new Date(1795065570247 + 330 * 60_000).toISOString().slice(0, 10), 'Unix ms (NIT Jamshedpur)');
  const rows = jsonApi.parseRows(JSON.stringify({ data: [{ t: 'JRF', d: '' }, { t: '' }] }), { id: 'x', rows: 'data', map: { title: 't', rolling: 'd' } }, 'https://h/');
  assert.equal(rows.length, 1, 'a row without a title is skipped');
  assert.equal(rows[0].rolling, true, 'an empty closing-date field makes the row rolling');
  assert.equal(rows.listFound, true);
  assert.throws(() => jsonApi.parseRows('{"x":1}', { id: 'x', rows: 'data', map: { title: 't' } }, 'https://h/'), /no array/);
});

// ---- IITs: one test per institute (fixtures trimmed from pages fetched 2026-11-30) -------------

test('IIT Kharagpur: SRIC project positions (json-api) and the rolling PhD admission', async () => {
  const sric = await crawlFx('iit-kgp-sric', { '': 'iit-kgp/sric.json' });
  assert.equal(sric.posts.length, 5);
  assert.equal(new Set(sric.items.map((i) => i.sourceId)).size, 5, 'one advert number can cover several posts: the key keeps them apart');
  const jrf = sric.find(/^Junior Research Fellow/);
  assert.equal(jrf.deadline, '2026-11-30');
  assert.equal(jrf.posted, '2026-10-01');
  assert.equal(cats(jrf), 'phd:medium');
  assert.match(jrf.url, /tempJobExternalDetails\.htm\?ref_no=IIT\/SRIC\/R\/SRT\/2026\/110$/);
  assert.equal(cats(sric.find(/^Office Assistant/)), 'other:medium', 'an office assistant is not faculty');
  const [phd] = (await crawlFx('iit-kgp-phd', { '': 'iit-kgp/phd.html' })).posts;
  assert.equal(phd.rolling, true);
  assert.equal(cats(phd), 'phd:high');
  assert.ok(phd.fields.includes('hep-th'));
});

test('IIT Bombay: rolling faculty and foreign-faculty adverts, IPDF, research scientist, PhD', async () => {
  const fac = await crawlFx('iit-b-faculty', {
    '': 'iit-b/apply.html',
    'https://www.iitb.ac.in/job-vacancy-ad/rolling-advertisement-no-l-1025-26': 'iit-b/rolling.html',
    'https://www.iitb.ac.in/job-vacancy-ad/advertisement-foreign-faculty-and-foreign-post-doctoral-fellows': 'iit-b/foreign.html',
  });
  const roll = fac.find(/^Rolling Advertisement No\. L-10/);
  assert.equal(roll.rolling, true);
  assert.equal(roll.deadline, null);
  assert.equal(cats(roll), 'faculty:high');
  assert.ok(roll.fields.includes('physics') && roll.fields.includes('hep-th'), 'departments listed far down the advert still count');
  assert.equal(roll.restricted, null);
  const foreign = fac.find(/Foreign Faculty/);
  assert.equal(foreign.restricted?.to, 'foreign', 'a drive for foreign nationals, not for reserved categories');
  const [ipdf] = (await crawlFx('iit-b-ipdf', { '': 'iit-b/postdoc.html' })).posts;
  assert.equal(cats(ipdf), 'postdoc:high,fellowship:high');
  const rs = await crawlFx('iit-b-research-scientist', { '': 'iit-b/research-scientist.html', 'https://www.iitb.ac.in/node/6816': 'iit-b/node-6816.html' });
  assert.equal(rs.posts.length, 1);
  assert.equal(rs.posts[0].title, 'Research Scientist positions: Advertisement No. M-3/26-27');
  assert.equal(cats(rs.posts[0]), 'postdoc:medium', 'a research scientist post that asks for a PhD');
  const [phd] = (await crawlFx('iit-b-phd', { '': 'iit-b/phd.html' })).posts;
  assert.equal(cats(phd), 'phd:high');
  assert.equal(phd.rolling, false);
});

test('IIT Madras: IC&SR list by POST, and the faculty page saying applications are closed', async () => {
  const icsr = await crawlFx('iit-m-icsr', { '': 'iit-m/icsr.json' });
  assert.deepEqual(icsr.calls, ['POST https://icandsr.iitm.ac.in/careers_api/getPublicAnnounceList']);
  assert.equal(icsr.posts.length, 3);
  const srf = icsr.find(/^Senior Research Fellow/);
  assert.equal(srf.deadline, '2026-12-17');
  assert.equal(srf.posted, '2026-11-27');
  assert.equal(srf.ref, 'Advt.244/2026');
  assert.equal(cats(srf), 'phd:medium');
  assert.equal(srf.pdfUrls.length, 1);
  const [fac] = (await crawlFx('iit-m-faculty', { '': 'iit-m/facapp.html' })).posts;
  assert.ok(fac.closed, 'online application is closed');
  assert.equal(cats(fac), 'faculty:high');
});

test('IIT Kanpur: current faculty advert only, IPDF, DoRD archive cut by date, PhD deadline', async () => {
  const fac = await crawlFx('iit-k-faculty', { '': 'iit-k/faculty.html', 'https://iitk.ac.in/dofa/rolling-2026-001-advertisement-domain-specific': 'iit-k/rolling-2026-001.html' });
  assert.deepEqual(fac.posts.map((p) => p.title), ['Rolling Advertisement (domain specific) - 2026'], 'past years and prose are dropped');
  const [roll] = fac.posts;
  assert.equal(roll.rolling, true, '"Rolling 2026-001 Advertisement"');
  assert.ok(roll.fields.includes('physics'));
  assert.equal(roll.restricted, null, 'the reservation-certificate clause is not a special drive');
  const [ipdf] = (await crawlFx('iit-k-ipdf', { '': 'iit-k/ipdf.html' })).posts;
  assert.equal(cats(ipdf), 'postdoc:high,fellowship:high');
  const dord = await crawlFx('iit-k-dord', { '': 'iit-k/dord.html' });
  assert.equal(dord.items.rowsSeen, 7);
  assert.equal(dord.posts.length, 5, 'two rows from 2023 are past maxExpiredDays');
  const speo = dord.find(/^Senior Project Executive Officer$/);
  assert.equal(speo.deadline, '2026-12-10');
  assert.equal(speo.posted, '2026-11-27', '"Posting Date" is not read as the "Post" column');
  assert.equal(speo.facts.pi?.value, 'Dr. Manindra Agrawal');
  const [phd] = (await crawlFx('iit-k-phd', { '': 'iit-k/phd.html' })).posts;
  assert.equal(phd.deadline, '2026-12-13');
});

test('IIT Delhi: faculty sections with PDFs after each advert, IRD (json-api), PhD', async () => {
  const fac = await crawlFx('iit-d-faculty', { '': 'iit-d/jobs.html' });
  const ap2 = fac.find(/IITD\/2026\/AP-2/);
  assert.equal(ap2.rolling, true);
  assert.equal(ap2.posted, '2026-11-17');
  assert.equal(cats(ap2), 'faculty:medium');
  assert.match(ap2.pdfUrls[0], /^https:\/\/home\.iitd\.ac\.in\/jobs-iitd\/uploads\/Rollling%20Advt\..*AP-2/);
  assert.ok(fac.find(/Special Drive advertisement/).restricted);
  assert.equal(cats(fac.find(/Institute Post Doctoral Fellow$/)), 'postdoc:medium,fellowship:medium');
  assert.ok(!fac.find(/Director/), 'director adverts are excluded');
  const ird = await crawlFx('iit-d-ird', { '': 'iit-d/ird.json' });
  assert.equal(ird.items.rowsSeen, 6);
  assert.equal(ird.posts.length, 4, 'the 2025 rows are past maxExpiredDays');
  const p = ird.posts.find((x) => x.ref === 'IITD-IRD-327-2026');
  assert.equal(p.deadline, '2026-12-07');
  assert.match(p.pdfUrls[0], /^https:\/\/ird\.iitd\.ac\.in\/api\//);
  const [phd] = (await crawlFx('iit-d-phd', { '': 'iit-d/phd.html' })).posts;
  assert.equal(phd.deadline, '2026-10-29');
});

test('IIT Guwahati: faculty advert with its last date, R&D project positions, PhD', async () => {
  const [fac] = (await crawlFx('iit-g-faculty', { '': 'iit-g/faculty.html' })).posts;
  assert.match(fac.title, /^Faculty positions: Advertisement No\. IITG\/2026\/FA-ADVT\/01/);
  assert.equal(fac.deadline, '2026-08-31');
  assert.equal(cats(fac), 'faculty:high');
  const rnd = await crawlFx('iit-g-rnd', { '': 'iit-g/rnd.html' });
  assert.equal(rnd.items.rowsSeen, 6);
  assert.equal(rnd.posts.length, 4, 'undated rows older than maxAgeDays are dropped');
  assert.equal(rnd.find(/Chemical Engineering/).posted, '2026-11-30');
  const [phd] = (await crawlFx('iit-g-phd', { '': 'iit-g/phd.html' })).posts;
  assert.equal(cats(phd), 'phd:high');
});

test('IIT Roorkee: active faculty adverts (onclick links), project jobs, PhD with two rounds', async () => {
  const fac = await crawlFx('iit-r-faculty', { '': 'iit-r/faculty.html' });
  const special = fac.find(/^SPECIAL ADVERTISEMENT/);
  assert.equal(special.restricted?.to, 'reserved');
  assert.match(special.pdfUrls[0], /^https:\/\/iitr\.ac\.in\/Careers\/static\/Faculty_Positions\/2026\/Special_Recruitment/);
  assert.equal(fac.find(/^Rolling Advertisement$/).rolling, true);
  assert.equal(fac.find(/Foreign Nationals/).restricted?.to, 'foreign');
  const proj = await crawlFx('iit-r-projects', { '': 'iit-r/projects.html' });
  const jrf = proj.find(/^Junior Research Fellow \(JRF\) in CSST/);
  assert.equal(jrf.posted, '2026-11-25', 'from "Advertisement dated November 25, 2026:"');
  assert.equal(jrf.deadline, '2026-12-25');
  assert.equal(cats(jrf), 'phd:medium');
  assert.equal(proj.find(/^Project Fellow/).deadline, '2026-12-10', '"Date and time for interview" is a walk-in date');
  const [phd] = (await crawlFx('iit-r-phd', { '': 'iit-r/phd.html' })).posts;
  assert.equal(phd.deadline, '2026-10-20', 'the newest round, not the old round\'s extension notice');
});

test('IIT BHU: grouped faculty advert buttons, project positions with yearless dates, PhD', async () => {
  const fac = await crawlFx('iit-bhu-faculty', { '': 'iit-bhu/faculty.html' });
  assert.deepEqual(fac.posts.map((p) => p.title).sort(), ['Conventional faculty advertisement 01/2026', 'Rolling faculty advertisement 01/2026', 'Special Drive faculty advertisement 01/2026']);
  assert.equal(fac.find(/^Rolling/).rolling, true);
  assert.ok(fac.find(/^Special Drive/).restricted);
  assert.match(fac.find(/^Conventional/).pdfUrls[0], /^https:\/\/iitbhu\.ac\.in\/contents\/institute\/2026\/alerts\//);
  const pos = await crawlFx('iit-bhu-positions', { '': 'iit-bhu/positions.html' });
  const jrf = pos.find(/^Junior Research Fellow in Civil Engineering$/);
  assert.equal(jrf.deadline, '2026-12-16');
  assert.equal(jrf.posted, '2026-11-25');
  assert.equal(pos.find(/^Project Research Scientist-1/).deadline, '2026-12-18', '"within 21 days" of 27/11/2026');
  assert.ok(pos.items.every((i) => !/\/202[2-5]\//.test(i.url)), 'rows from past years (by their PDF folder) are dropped');
  const [phd] = (await crawlFx('iit-bhu-phd', { '': 'iit-bhu/phd.html' })).posts;
  assert.equal(cats(phd), 'phd:high');
});

test('html-table: a yearless date takes the year folder of the row\'s link', () => {
  const html = '<table><tr><th>Name of the Post</th><th>Uploaded Date</th><th>Closing Date</th></tr><tr><td><a href="/c/2024/project/a.pdf">JRF</a></td><td>Nov, 21<br>Thursday</td><td>apply within 21 days of the advertisement.</td></tr></table>';
  const [row] = htmlTable.parseTable(html, { id: 'x', columns: { name: [ 'title', 'pdf' ], uploaded: 'posted', closing: 'body' } }, 'https://h/');
  assert.equal(row.posted, '2024-11-21');
  assert.equal(row._yearless, undefined);
});

test('IIT Bhubaneswar: jobs posts with the last date in the title, EIMS (json-api), round-the-year PhD', async () => {
  const jobs = await crawlFx('iit-bbs-jobs', {
    '': 'iit-bbs/jobs.html',
    'https://www.iitbbs.ac.in/index.php/srd-2025/': 'iit-bbs/srd-2025.html',
    'https://www.iitbbs.ac.in/index.php/faculty-rolling-advertisement-2024/': 'iit-bbs/rolling-2024.html',
  });
  assert.ok(!jobs.find(/shortlisted/i), 'shortlists are not adverts');
  const srd = jobs.find(/^Special Recruitment Drive/);
  assert.equal(srd.deadline, '2025-09-05', 'from the detail page');
  assert.ok(srd.restricted);
  const roll = jobs.find(/^Faculty Rolling Advertisement 2024/);
  assert.equal(roll.rolling, true);
  assert.equal(cats(roll), 'faculty:medium');
  const ipr = jobs.find(/IPR Professor/);
  assert.equal(ipr.deadline, '2026-10-08', '"[Last Date: 08-Oct-2026 05:00 PM IST]" in the title');
  assert.doesNotMatch(ipr.title, /^•/);
  const eims = await crawlFx('iit-bbs-eims', { '': 'iit-bbs/eims.json' });
  const jrf = eims.find(/^Junior Research Fellow - Development/);
  assert.equal(jrf.deadline, '2026-12-04');
  assert.equal(jrf.posted, '2026-11-13');
  assert.equal(cats(jrf), 'phd:medium');
  const [phd] = (await crawlFx('iit-bbs-phd', { '': 'iit-bbs/phd.html' })).posts;
  assert.equal(phd.rolling, true, '"Round the Year Advertisement"');
  assert.equal(cats(phd), 'phd:high');
});

test('IIT Hyderabad: careers tables (results skipped, "Rolling" end date), PhD', async () => {
  const c = await crawlFx('iit-h-careers', { '': 'iit-h/careers.html' });
  assert.ok(c.posts.every((p) => !/result|shortlist/i.test(p.title)));
  const fac = c.find(/^Regular Recruitment Drive for various Faculty positions$/);
  assert.equal(fac.deadline, '2026-11-13', 'the extended date, first in its cell');
  assert.equal(fac.posted, '2026-10-16');
  assert.equal(fac.restricted, null, 'a regular drive is open to all');
  const ra = c.find(/Research Associate-I \(No\. of Posts: One\)/);
  assert.equal(ra.deadline, '2026-12-04');
  assert.equal(cats(ra), 'postdoc:medium');
  assert.match(ra.pdfUrls[0], /^https:\/\/iith\.ac\.in\/assets\/files\/careers\//);
  const rolling = c.posts.find((p) => p.rolling);
  assert.ok(rolling, 'an End Date of "Rolling" is a standing call');
  assert.match(rolling.title, /Project Positions at IIT Hyderabad/);
  const [phd] = (await crawlFx('iit-h-phd', { '': 'iit-h/phd.html' })).posts;
  assert.equal(phd.deadline, '2026-11-10');
});

test('IIT Jodhpur: standing faculty and PDF calls, PhD advertisement', async () => {
  const [fac] = (await crawlFx('iit-j-faculty', { '': 'iit-j/faculty.html' })).posts;
  assert.equal(fac.rolling, true);
  assert.equal(cats(fac), 'faculty:high');
  assert.ok(fac.fields.includes('physics') && fac.fields.includes('quant-ph'), 'Physics in the department list: a general call');
  const [pdf] = (await crawlFx('iit-j-pdf', { '': 'iit-j/pdf.html' })).posts;
  assert.equal(pdf.rolling, true);
  assert.equal(cats(pdf), 'postdoc:high');
  const [phd] = (await crawlFx('iit-j-phd', { '': 'iit-j/phd.html' })).posts;
  assert.equal(phd.deadline, '2026-04-20');
});

test('IIT Indore: teaching cards with departments, research and project cards', async () => {
  const t = await crawlFx('iit-i-teaching', { '': 'iit-i/teaching.html' });
  const srd = t.find(/Special Recruitment Drive \(Backlog Vacancies\)/);
  assert.equal(srd.deadline, '2026-08-03');
  assert.equal(srd.ref, 'IITI/FACREC/SRD/2026/JUNE/10');
  assert.ok(srd.restricted);
  assert.ok(srd.fields.includes('physics'), 'Physics among the listed departments');
  assert.equal(t.find(/^Faculty Recruitment$/).deadline, '2026-11-26');
  const r = await crawlFx('iit-i-research', { '': 'iit-i/research.html' });
  assert.equal(r.find(/^Junior Research Fellow$/).deadline, '2026-12-27');
  assert.ok(r.posts.every((p) => !/^Interview for/i.test(p.title)));
  const p = await crawlFx('iit-i-projects', { '': 'iit-i/projects.html' });
  const ta = p.find(/^Technical Assistant Position/);
  assert.equal(ta.deadline, '2026-12-08');
  assert.equal(cats(ta), 'other:medium');
});

test('IIT Mandi: teaching table, undated project adverts, PhD rows from the first tab only', async () => {
  const t = await crawlFx('iit-mandi-teaching', { '': 'iit-mandi/teaching.html' });
  const pdf = t.find(/Postdoctoral Fellow for the C3DAR/);
  assert.equal(pdf.deadline, '2026-12-10');
  assert.equal(pdf.posted, '2026-11-26');
  assert.equal(cats(pdf), 'postdoc:medium');
  assert.equal(cats(t.find(/Assistant Professor/)), 'faculty:medium');
  const links = t.items.flatMap((it) => [it.url, ...(it.pdfUrls ?? [])]).filter(Boolean);
  assert.ok(links.some((u) => /iitmandi\.ac\.in\/recruitment\/.+\.pdf/.test(u)));
  assert.ok(links.every((u) => !/^http:\/\/(www\.)?iitmandi\.ac\.in/.test(u)), 'httpsLinks: own-host http links go over https');
  const p = await crawlFx('iit-mandi-projects', { '': 'iit-mandi/projects.html' });
  assert.equal(p.posts.length, 3);
  assert.ok(p.posts.every((x) => x.deadline == null), 'no dates on the page: kept, flagged as no deadline');
  const phd = await crawlFx('iit-mandi-phd', { '': 'iit-mandi/phd.html' });
  assert.equal(phd.items.rowsSeen, 7, 'the second table repeats the first and is not read');
  const v = phd.find(/Visvesvaraya/);
  assert.equal(v.deadline, '2026-12-02');
  assert.equal(cats(v), 'phd:high');
});

test('IIT Ropar: advertisements and PhD admissions (json-api), files by id', async () => {
  const ads = await crawlFx('iit-ropar-ads', { '': 'iit-ropar/ads.json' });
  const jrf = ads.find(/^Advertisement for the post of Junior Research Fellow in the CSIR/);
  assert.equal(jrf.deadline, '2026-12-10');
  assert.equal(jrf.posted, '2026-11-30');
  assert.equal(jrf.url, 'https://www.iitrpr.ac.in/api/v2/files/download/237');
  assert.ok(!ads.find(/Registrar/), 'administrative posts are excluded');
  const phd = await crawlFx('iit-ropar-phd', { '': 'iit-ropar/admissions.json' });
  assert.ok(phd.posts.every((p) => /ph\.?\s?d/i.test(p.title)), 'only type "phd" rows');
  const phys = phd.find(/Department of Physics/);
  assert.equal(phys.deadline, '2026-11-25');
  assert.ok(phys.fields.includes('hep-th'), 'admissions: physics expands to its subfields');
  assert.equal(phd.find(/CARDS/).url, 'https://www.iitrpr.ac.in/api/admission-file/CARDS%20BROCHURE.pdf');
});

test('IIT Palakkad: notifications as heading blocks, faculty openings with no dates, PhD', async () => {
  const r = await crawlFx('iit-pkd-research', { '': 'iit-pkd/resstaffrect.html' });
  const pa = r.find(/^Project Associate -II, Mechanical Engineering$/);
  assert.equal(pa.deadline, '2026-11-18');
  assert.equal(pa.ref, 'IITPKD/2026/056/ME/SAC');
  assert.equal(pa.url, 'https://icsr.iitpkd.ac.in/node/1610');
  assert.ok(r.items.every((i) => !/\/2025\//.test(i.ref ?? '')), '2025 notices ("Deadline : 21July 2025") are past maxExpiredDays');
  const [fac] = (await crawlFx('iit-pkd-faculty', { '': 'iit-pkd/facap.html' })).posts;
  assert.equal(fac.title, 'Assistant Professor – Data Science');
  assert.equal(fac.rolling, true, 'a current opening with no dates is a standing call');
  assert.equal(cats(fac), 'faculty:high');
  const [phd] = (await crawlFx('iit-pkd-phd', { '': 'iit-pkd/resap.html' })).posts;
  assert.equal(phd.deadline, '2026-11-01');
});

test('IIT (ISM) Dhanbad: faculty and project tables, PhD throughout the year', async () => {
  const f = await crawlFx('iit-ism-faculty', { '': 'iit-ism/faculty.html' });
  const ce2f = f.find(/Centenary Early Faculty Fellowships/);
  assert.equal(ce2f.deadline, '2026-08-05');
  assert.equal(cats(ce2f), 'faculty:high,fellowship:medium');
  const p = await crawlFx('iit-ism-projects', { '': 'iit-ism/projects.html' });
  const pdf = p.find(/^Post Doctoral Fellow \(PDF\)$/);
  assert.equal(pdf.deadline, '2026-11-30');
  assert.equal(pdf.ref, '1426');
  assert.equal(cats(pdf), 'postdoc:medium');
  assert.match(pdf.pdfUrls[0], /^https:\/\/people\.iitism\.ac\.in\/~download\/projectOpening\//);
  const [phd] = (await crawlFx('iit-ism-phd', { '': 'iit-ism/phd.html' })).posts;
  assert.equal(phd.rolling, true, '"can apply … throughout the year"');
  assert.equal(phd.restricted, null, 'a backlog admission drive mentioned on the page does not make it restricted');
});

test('IIT Bhilai: R&D table whose advert links serve PDFs, faculty and PhD pages', async () => {
  const r = await crawlFx('iit-bhilai-rnd', { '': 'iit-bhilai/rnd.html' });
  const t = r.find(/teaching position on contractual basis/);
  assert.equal(t.deadline, '2026-12-04');
  assert.equal(cats(t), 'faculty:medium', 'a contractual teaching position is faculty');
  assert.deepEqual(t.pdfUrls, ['https://iitbhilai.ac.in/index.php?pid=adv_nov26_23'], 'the application form link is not the advert');
  const [fac] = (await crawlFx('iit-bhilai-faculty', { '': 'iit-bhilai/faculty.html' })).posts;
  assert.equal(fac.deadline, '2026-05-14');
  const [phd] = (await crawlFx('iit-bhilai-phd', { '': 'iit-bhilai/phd.html' })).posts;
  assert.equal(phd.deadline, '2026-11-15', '"Last date for submitting an online application" in a schedule table');
});

test('IIT Goa: faculty drives with "Portal is closed", project and PDF tables, PhD portal closing', async () => {
  const f = await crawlFx('iit-goa-faculty', { '': 'iit-goa/faculty.html' });
  const srd = f.find(/Special Recruitment Drive/);
  assert.ok(srd.restricted);
  assert.ok(srd.closed, '"Portal is closed"');
  assert.equal(srd.deadline, '2026-04-15', '"Last Date: 31 March 2026 … extended till 05:00 PM, 15.04.2026": the extension, not the advert date');
  const p = await crawlFx('iit-goa-projects', { '': 'iit-goa/projects.html' });
  const [jrf] = p.posts;
  assert.equal(jrf.title, 'Junior Research Fellow', 'link text cut from the title');
  assert.equal(jrf.ref, 'IITGoa/DoRD/021/REC/2026');
  assert.equal(jrf.deadline, '2026-12-20');
  const [pdf] = (await crawlFx('iit-goa-pdf', { '': 'iit-goa/pdf.html' })).posts;
  assert.equal(pdf.deadline, '2026-03-17');
  assert.equal(cats(pdf), 'postdoc:medium');
  assert.ok(pdf.fields.includes('physics'));
  const [phd] = (await crawlFx('iit-goa-phd', { '': 'iit-goa/phd.html' })).posts;
  assert.equal(phd.deadline, '2026-11-13', '"Closing of Ph.D. application portal"');
});

test('IIT Dharwad: closed rolling faculty call, project staff with date ranges, RA open call, PhD window', async () => {
  const [fac] = (await crawlFx('iit-dh-faculty', { '': 'iit-dh/faculty.html' })).posts;
  assert.ok(fac.closed, '"This application window closed on 31 July 2026"');
  assert.ok(fac.fields.includes('physics'));
  const p = await crawlFx('iit-dh-projects', { '': 'iit-dh/other.html' });
  const pa = p.find(/^Project Associate-1$/);
  assert.equal(pa.posted, '2026-11-20');
  assert.equal(pa.deadline, '2026-12-06', 'the end of "( 20/11/2026 - 06/12/2026 )"');
  const [ra] = (await crawlFx('iit-dh-ra', { '': 'iit-dh/ra.html' })).posts;
  assert.equal(ra.rolling, true);
  assert.equal(cats(ra), 'postdoc:medium');
  const [phd] = (await crawlFx('iit-dh-phd', { '': 'iit-dh/phd.html' })).posts;
  assert.equal(phd.deadline, '2026-11-16', 'the end of the applications window');
});

test('every IIT has a source: included pages, or a link-out', () => {
  const iits = ['kgp', 'b', 'm', 'k', 'd', 'g', 'r', 'bhu', 'bbs', 'h', 'j', 'patna', 'i', 'mandi', 'gandhinagar', 'ropar', 'pkd', 'tirupati', 'ism', 'bhilai', 'goa', 'jammu', 'dh'];
  for (const k of iits) {
    const mine = cfg.sources.filter((s) => s.id === `iit-${k}` || s.id.startsWith(`iit-${k}-`));
    assert.ok(mine.length, `IIT ${k} has no source`);
    for (const s of mine) assert.ok(s.adapter === 'link-out' || s.url, s.id);
  }
  assert.equal(new Set(cfg.sources.filter((s) => /Indian Institute of Technology/.test(s.institution)).map((s) => s.institution)).size, 23);
  for (const id of ['iit-patna', 'iit-gandhinagar']) assert.equal(src(id).adapter, 'link-out', id);
  assert.equal(src('iit-b-ircc').adapter, 'js-rendered', 'IITB IRCC: served to Chromium with the Googlebot-style UA (Phase 10)');
  // Phase 9: rendered headless (the four that were link-outs inside included IITs, and Tirupati and Jammu).
  for (const id of ['iit-kgp-faculty', 'iit-kgp-ipdf', 'iit-j-projects', 'iit-tirupati-faculty', 'iit-tirupati-projects', 'iit-tirupati-phd', 'iit-jammu-faculty', 'iit-jammu-projects', 'iit-jammu-phd']) assert.equal(src(id).adapter, 'js-rendered', id);
  assert.equal(src('iit-m-phd').adapter, 'json-api', 'IIT Madras PhD: a public endpoint, no browser');
});

test('dates: a day run into its month, applications windows, closing portals', async () => {
  const { parseDate, extractDeadlineInfo, closedCue } = await import('../crawler/lib/dates.mjs');
  assert.equal(parseDate('Deadline : 21July 2025 (Monday)'), '2025-07-21');
  assert.equal(extractDeadlineInfo('Ph.D. applications window 13/10/2026 16/11/2026 Exams 18/11/2026').date, '2026-11-16');
  assert.equal(extractDeadlineInfo('Closing of Ph.D. application portal 13 Nov 2026').date, '2026-11-13');
  assert.ok(closedCue('Link to Apply: Portal is closed'));
  // An extension written next to the deadline wins (IIT Tirupati, IIT Goa); a later unrelated date does not.
  assert.equal(extractDeadlineInfo('Closing Date of Online Application - 09.05.2026 (Up to 5:00 PM) - Extended to 29.05.2026 (Up to 5:00 PM)').date, '2026-05-29');
  assert.equal(extractDeadlineInfo('Last date: 10 June 2026, extended to 20 June 2026 and further extended to 30 June 2026.').date, '2026-06-30');
  assert.equal(extractDeadlineInfo('Last date 10.06.2026. Interview on 20.06.2026.').date, '2026-06-10');
  assert.equal(extractDeadlineInfo('Last date 10.06.2026 (extended from 01.06.2026)').date, '2026-06-10');
});

test('AJO: job-page reads stop at the time budget (crawl-delay 5 s would otherwise trip the watchdog)', async () => {
  const { items, calls } = await crawlAjo({ budgetSec: 0.05, slowMs: 80 });
  assert.equal(calls.filter((u) => /\/ajo\/jobs\//.test(u)).length, 1, 'the first page is read, then the budget is spent');
  assert.equal(items.backlog.waiting, 2);
});

test('AJO backlog order: physics first; soonest upcoming deadline, then past deadlines', async () => {
  const edit = (f) => f.replace('"Astrophysics / Astronomy"', '"Economics"');
  const read = async (perRun) => (await crawlAjo({ perRun, edit, tagger: fieldsOf })).calls.filter((u) => /\/ajo\/jobs\//.test(u)).map((u) => u.split('/').pop());
  assert.deepEqual(await read(3), ['32304', '32236', '32461'], 'physics upcoming (20 Dec), physics past (1 Oct), then economics');
  assert.deepEqual(await read(1), ['32304']);
});

// ---- Phase 9: rendered headless (saved renders stand in for the browser) ------------------------

test('IIT Tirupati (rendered): project table, faculty advert with an extended closing date, MS/PhD admissions', async () => {
  const p = await crawlFx('iit-tirupati-projects', { '': 'iit-tirupati/projects.html' });
  assert.equal(p.calls[0], `RENDER ${src('iit-tirupati-projects').url}`, 'the list page is rendered, not fetched');
  const pdf = p.find(/^Post Doctoral Fellow/);
  assert.equal(pdf.deadline, '2026-12-04');
  assert.equal(pdf.posted, '2026-11-18');
  assert.equal(cats(pdf), 'postdoc:medium');
  assert.ok(pdf.pdfUrls.some((u) => /files\.iittp\.ac\.in\/2026\/recruitment\/project\/.+\.pdf$/.test(u)));
  const [fac] = (await crawlFx('iit-tirupati-faculty', { '': 'iit-tirupati/faculty.html' })).posts;
  assert.equal(fac.deadline, '2026-05-29', '"Closing Date … 09.05.2026 … Extended to 29.05.2026"');
  assert.equal(cats(fac), 'faculty:high');
  const [phd] = (await crawlFx('iit-tirupati-phd', { '': 'iit-tirupati/phd.html' })).posts;
  assert.equal(cats(phd), 'phd:high');
  assert.ok(phd.fields.includes('physics'));
});

test('IIT Jammu (rendered): one posting per advert block, title without the "Applications are invited" lead-in', async () => {
  const p = await crawlFx('iit-jammu-projects', { '': 'iit-jammu/projects.html' });
  assert.equal(p.posts.length, 7);
  const jrf = p.find(/^Junior Research Fellow \(JRF\) to work on the research project/);
  assert.equal(p.find(/^Administrative Assistant/).deadline, '2026-12-03', 'the date is in each card\'s note block');
  assert.equal(jrf.deadline, '2026-12-09', '"Last date of online application submission : 09 December 2026"');
  assert.ok(jrf.pdfUrls.some((u) => u.startsWith('https://www.iitjammu.ac.in/Advertisements/Contract/2026/')));
  assert.equal(cats(p.find(/^Research Associate \(RA\)/)), 'postdoc:medium');
  assert.ok(p.find(/^Project Associate-I/));
  assert.ok(!p.posts.some((x) => /^(online )?applications are invited/i.test(x.title)), p.posts.map((x) => x.title).join(' | '));
  const f = await crawlFx('iit-jammu-faculty', { '': 'iit-jammu/faculty.html' });
  const adv = f.posts.find((x) => /IITJMU\/Faculty\/01\/2026/.test(x.facts?.advt?.value ?? x.ref ?? x.sources?.[0]?.ref ?? '') || /Professor, Associate Professor, Assistant Professor/.test(x.title));
  assert.ok(adv, f.posts.map((x) => x.title).join(' | '));
  assert.equal(cats(adv), 'faculty:high');
  const [phd] = (await crawlFx('iit-jammu-phd', { '': 'iit-jammu/phd.html' })).posts;
  assert.equal(cats(phd), 'phd:high');
});

test('IIT Kharagpur (rendered, visitor-cookie data call): faculty rows per post level; IPDF from its own page', async () => {
  const f = await crawlFx('iit-kgp-faculty', { '': 'iit-kgp/faculty.json' });
  assert.equal(f.items.length, 6, 'the 2023 advert is long past (maxExpiredDays)');
  assert.equal(new Set(f.items.map((it) => it.sourceId)).size, 6, 'advert number + post code keys each row');
  const prof = f.find(/^Professor: Rolling Advertisement for various Faculty Positions$/);
  assert.equal(prof.deadline, '2026-12-31');
  assert.equal(prof.posted, '2026-01-01');
  assert.equal(cats(prof), 'faculty:medium');
  assert.ok(prof.pdfUrls[0].startsWith('https://erp.iitkgp.ac.in/Jobs/auth/showpdf.htm?advt_no=R/01/2026'));
  assert.equal(prof.corrigenda, undefined, 'no addenda captured, none attached');
  // Phase 10: the addenda the same page load lists attach to their advert (by advert number).
  const fa = await crawlFx('iit-kgp-faculty', { '': 'iit-kgp/faculty.json', 'https://erp.iitkgp.ac.in/Jobs/auth/facapps.htm#also': 'iit-kgp/addenda.json' });
  const profA = fa.find(/^Professor: Rolling Advertisement for various Faculty Positions$/);
  assert.deepEqual(profA.corrigenda.map((c) => c.title.split(':')[0]), ['Addendum', 'Corrigendum', 'Addendum']);
  assert.match(profA.corrigenda[1].title, /^Corrigendum: Modification in the area of specialization/);
  assert.equal(profA.deadline, '2026-12-31', 'an addendum with no date leaves the deadline');
  assert.ok(fa.items.filter((it) => /R\/13\/2026/.test(it.ref ?? '')).every((it) => !it.corrigenda), 'other adverts untouched');
  const i = await crawlFx('iit-kgp-ipdf', { '': 'iit-kgp/ipdf.json' });
  assert.equal(i.posts.length, 1, 'the 2025 IPDF advert is long past');
  assert.equal(cats(i.posts[0]), 'postdoc:high,fellowship:high');
  assert.equal(i.posts[0].deadline, '2026-12-31');
});

test('IIT Jodhpur project staff (rendered): an empty list is the page\'s own state', async () => {
  const j = await crawlFx('iit-j-projects', { '': 'iit-j/projects-empty.json' });
  assert.equal(j.items.length, 0);
  assert.equal(j.items.listFound, true);
  assert.equal(src('iit-j-projects').emptyOk, true);
});

test('IIT Madras PhD: the active admission cycle from the portal\'s public endpoint (json-api, single object)', async () => {
  const [c] = (await crawlFx('iit-m-phd', { '': 'iit-m/site-assets.json' })).posts;
  assert.equal(c.title, 'IIT Madras Ph.D. and M.S. (Research) admissions: January 2027 Admissions');
  assert.equal(c.posted, '2026-04-10', 'open_date 2026-04-09T18:30Z is 10 April in IST');
  assert.equal(c.deadline, '2026-10-30');
  assert.equal(cats(c), 'phd:high');
  assert.ok(c.pdfUrls.some((u) => /Admission%20Brochure%20JAN%202027/.test(u)));
  await assert.rejects(crawlFx('iit-m-phd', { '': 'iit-m/site-assets.json' }, { source: { rows: 'result.quickLinks' } }), /no object at rows/);
});

test('IITB IRCC (rendered after its Start search): one posting per advert code, dates from their cells', async () => {
  const r = await crawlFx('iit-b-ircc', { '': 'iit-b/ircc-search.html' });
  assert.equal(r.calls[0], `RENDER ${src('iit-b-ircc').url}`);
  assert.equal(r.posts.length, 5);
  const ra = r.find(/^Research Associate$/);
  assert.equal(ra.deadline, '2026-12-14');
  assert.equal(ra.posted, '2026-11-30');
  assert.equal(cats(ra), 'postdoc:medium');
  const pras = r.posts.filter((p) => p.title === 'Project Research Assistant');
  assert.equal(pras.length, 2);
  assert.notEqual(pras[0].url, pras[1].url, 'same title, told apart by the advert code anchor (anchor: ref)');
  assert.ok(pras[0].url.endsWith('#ircc-ext452-2026'));
  assert.equal(cats(r.find(/^Junior Research Fellow$/)), 'phd:medium');
});
