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

const cfg = await loadConfig();
const cat = makeCategorizer(cfg.categories);
const fieldsOf = makeFieldTagger(cfg.fields);
const simple = (r) => r.map((c) => `${c.category}:${c.confidence}`);
const ADAPTER = { 'html-list': htmlList, 'html-table': htmlTable, 'html-page': htmlPage, rss };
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
  const items = await ADAPTER[s.adapter].crawl(s, { http: h, log: () => {}, cache: { get: async (k) => m.get(k) ?? null, set: async (k, v) => { m.set(k, v); } }, today });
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

async function crawlAjo({ perRun, cached = {} } = {}) {
  const feed = await fx('ajo/feed-soft.json');
  const pages = { 'https://academicjobsonline.org/ajo/jobs/32461': 'ajo/job-32461-enforced.html', 'https://academicjobsonline.org/ajo/jobs/32236': 'ajo/job-32236-soft.html',
    'https://academicjobsonline.org/ajo/jobs/32304': 'ajo/job-32236-soft.html' };
  const calls = [];
  const http = {
    json: async (u) => { calls.push(u); return { data: JSON.parse(feed) }; },
    get: async (u, o) => { calls.push(u); assert.equal(o?.conditional, false, 'one-off page, no 304 body cache'); return { url: u, body: await fx(pages[u]) }; },
  };
  const m = new Map(Object.entries(cached));
  const items = await ajo.crawl({ ...src('ajo'), enforcedPerRun: perRun }, { http, log: () => {}, cache: { get: async (k) => m.get(k) ?? null, set: async (k, v) => { m.set(k, v); } }, today });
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
