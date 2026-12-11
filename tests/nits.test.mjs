// Phase 10: the NITs. Fixtures are trimmed pages (and JSON responses) fetched on 2026-12-01: the first
// adverts of each list plus some of the announcements next to them (tenders, results, interview notices),
// which the noise filter must drop (crawler/lib/noise.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { loadConfig } from '../crawler/lib/config.mjs';
import { makeCategorizer, makeFieldTagger } from '../crawler/lib/categorize.mjs';
import { normalize } from '../crawler/lib/normalize.mjs';
import * as htmlList from '../crawler/adapters/html-list.mjs';
import * as htmlTable from '../crawler/adapters/html-table.mjs';
import * as htmlPage from '../crawler/adapters/html-page.mjs';
import * as jsonApi from '../crawler/adapters/json-api.mjs';
import * as jsRendered from '../crawler/adapters/js-rendered.mjs';

const cfg = await loadConfig();
const cat = makeCategorizer(cfg.categories);
const fieldsOf = makeFieldTagger(cfg.fields);
const ADAPTER = { 'html-list': htmlList, 'html-table': htmlTable, 'html-page': htmlPage, 'json-api': jsonApi, 'js-rendered': jsRendered };
const src = (id) => cfg.sources.find((s) => s.id === id);
const fx = (p) => readFile(new URL(`./fixtures/nit/${p}`, import.meta.url), 'utf8');
const today = '2026-12-01';

/** Crawl one source from a fixture standing for its list page (or render, or JSON response). */
async function crawlFx(id, file, { body } = {}) {
  const s = src(id);
  const get = async (u) => {
    if (u !== s.url) throw Object.assign(new Error(`unexpected ${u}`), { code: 'HTTP_404' });
    return { url: u, status: 200, body: body ?? (await fx(file)) };
  };
  const http = { get, json: async (u, o) => { const r = await get(u, o); return { ...r, data: JSON.parse(r.body) }; } };
  const m = new Map();
  const items = await ADAPTER[s.adapter].crawl(s, { http, log: () => {}, cache: { get: async (k) => m.get(k) ?? null, set: async (k, v) => { m.set(k, v); } }, today, render: get });
  const posts = items.map((it) => normalize(it, { categorize: cat, fieldsOf, sourceName: s.name, today }));
  return { items, posts, find: (re) => posts.find((p) => re.test(p.title)) };
}
const cats = (p) => p.categories.map((c) => c.category).sort().join(',');
const titles = (r) => r.posts.map((p) => p.title);

// ---- every NIT ----------------------------------------------------------------------------------

const NITS = ['agartala', 'allahabad', 'andhra', 'arunachal', 'bhopal', 'calicut', 'delhi', 'durgapur', 'goa', 'hamirpur', 'jaipur',
  'jalandhar', 'jamshedpur', 'karnataka', 'kurukshetra', 'manipur', 'meghalaya', 'mizoram', 'nagaland', 'nagpur', 'patna', 'puducherry',
  'raipur', 'rourkela', 'sikkim', 'silchar', 'srinagar', 'surat', 'trichy', 'uttarakhand', 'warangal'];

test('all 31 NITs have sources; Hamirpur, Patna, Manipur and Uttarakhand are link-outs', () => {
  assert.equal(NITS.length, 31);
  const nit = cfg.sources.filter((s) => s.id.startsWith('nit-'));
  for (const k of NITS) assert.ok(nit.some((s) => s.id === `nit-${k}` || s.id.startsWith(`nit-${k}-`)), k);
  assert.deepEqual(nit.filter((s) => s.adapter === 'link-out').map((s) => s.id).sort(), ['nit-hamirpur', 'nit-manipur', 'nit-patna', 'nit-uttarakhand']);
  for (const s of nit) {
    assert.equal(s.country, 'IN', s.id);
    assert.match(s.institution, /National Institute of Technology/, s.id);
    if (s.adapter === 'link-out') assert.ok(s.note, `${s.id}: a link-out says why`);
  }
  // Every crawled NIT has a recruitment or project list; PhD pages are general calls.
  for (const k of NITS.filter((k) => !['hamirpur', 'manipur', 'patna', 'uttarakhand'].includes(k))) {
    assert.ok(nit.some((s) => s.id.startsWith(`nit-${k}-`) && !s.admissions), `${k}: a jobs source`);
  }
  for (const s of nit.filter((s) => s.admissions)) {
    assert.equal(s.emptyOk, true, s.id);
    assert.deepEqual(s.categories, ['phd'], s.id);
  }
});

// ---- list pages: titles, dates and categories (strict) -------------------------------------------

test('NIT Agartala: the recruitment table; tenders, results and a corrigendum are not postings', async () => {
  const r = await crawlFx('nit-agartala-jobs', 'agartala-rec.html');
  assert.equal(r.posts.length, 1);
  const p = r.posts[0];
  assert.match(p.title, /^Applications are invited for the positions of various Project staff/);
  assert.equal(p.posted, '2026-11-13');
  assert.equal(r.items.notices.folded, 1);
  assert.ok(r.items.notices.noise >= 5, 'result lists and schedules dropped');
  assert.ok(!titles(r).some((t) => /medical officer/i.test(t)), 'non-academic posts excluded');
});

test('NIT Durgapur: careers tab with dates in each item', async () => {
  const r = await crawlFx('nit-durgapur-projects', 'durgapur-careers.html');
  assert.equal(r.posts.length, 4);
  const ra = r.find(/^Advertisement RA INSPIRE Faculty Research Grant Maths$/);
  assert.equal(ra.posted, '2026-11-27');
  assert.match(cats(ra), /postdoc/);
  assert.equal(r.items.notices.noise, 4);
});

test('NIT Karnataka: announcements table, adverts kept, notices dropped', async () => {
  const r = await crawlFx('nit-karnataka-jobs', 'karnataka-ann.html');
  assert.deepEqual(titles(r), ['Advertisement for the post of Junior Research Fellow(JRF) in CSE dept.', 'Advertisement for Project Research Scientist I (Non-Medical)']);
  assert.equal(r.posts[0].posted, '2026-11-27');
  assert.equal(cats(r.posts[0]), 'phd');
  assert.ok(r.items.notices.noise >= 5);
});

test('NIT Kurukshetra: each advert is a description block followed by its PDFs', async () => {
  const r = await crawlFx('nit-kurukshetra-jobs', 'kurukshetra-jobs.html');
  assert.equal(r.posts.length, 4);
  const p = r.find(/^Advt\.No\.37\/2026/);
  assert.ok(p, 'the "Notification regarding" lead is cut');
  assert.equal(cats(p), 'phd');
  assert.match(r.items[0].pdfUrls[0], /Advt\.-No\.-36\.2026|36\.2026/i, 'the advert PDF, not the application form');
  assert.equal(r.items[0].pdfUrls.length, 1);
});

test('NIT Nagaland: bold headings with the date, first PDF of the never-closed list', async () => {
  const r = await crawlFx('nit-nagaland-jobs', 'nagaland-rec.html');
  assert.equal(r.posts.length, 7);
  const p = r.posts[0];
  assert.equal(p.title, 'Recruitment of JRF in EIE Department');
  assert.equal(p.posted, '2026-11-26');
  assert.equal(r.items[0].pdfUrls.length, 1);
  assert.match(r.items[0].pdfUrls[0], /CSIR_JRF_Advertisement_2026\.pdf$/);
  assert.equal(cats(r.find(/Temporary\/Ad-hoc Faculty/)), 'faculty');
});

test('NIT Silchar: undated list, posted date from the uniqid() file name', async () => {
  const r = await crawlFx('nit-silchar-jobs', 'silchar-rec.html');
  assert.equal(r.posts.length, 1);
  assert.equal(r.items.notices.unmatched, 1, '"Extension of the advertisement …" is a notice; its advert is not in the fixture');
  const jrf = r.find(/Junior Research Fellow/);
  assert.equal(jrf.posted, '2026-11-25');
  assert.equal(cats(jrf), 'phd');
  assert.ok(r.items.notices.noise >= 4, 'skill test lists, results and admit cards dropped');
});

test('NIT Trichy: vacancy cards with published and due dates', async () => {
  const r = await crawlFx('nit-trichy-jobs', 'trichy-jobs.html');
  const jrf = r.find(/JUNIOR RESEARCH FELLOW/);
  assert.equal(jrf.deadline, '2026-11-30');
  assert.equal(jrf.posted, '2026-11-20');
  assert.doesNotMatch(jrf.title, /November 30, 2026$/, 'the date after the title is cut');
  assert.ok(!titles(r).some((t) => /medical officer/i.test(t)));
  assert.equal(cats(r.find(/^Faculty Recruitment 2026$/)), 'faculty');
});

test('NIT Rourkela: faculty card with last date; SRICCE project cards with advert and last dates', async () => {
  const f = await crawlFx('nit-rourkela-faculty', 'rourkela-faculty.html');
  assert.equal(f.posts.length, 1);
  assert.equal(f.posts[0].deadline, '2026-12-20');
  assert.equal(cats(f.posts[0]), 'faculty');
  const p = await crawlFx('nit-rourkela-projects', 'rourkela-sricce.html');
  assert.equal(p.posts.length, 4);
  assert.equal(p.posts[0].deadline, '2026-12-09');
  assert.equal(p.posts[0].posted, '2026-11-27');
  assert.match(p.items[0].ref, /NITR\/SR\/2026/);
});

test('NIT Meghalaya, Goa, Srinagar: list pages with their noise', async () => {
  const m = await crawlFx('nit-meghalaya-jobs', 'meghalaya-rec.html');
  assert.equal(cats(m.find(/DEPARTMENT OF PHYSICS/)), 'faculty');
  assert.equal(m.find(/DEPARTMENT OF PHYSICS/).posted, '2026-11-18');
  assert.ok(!titles(m).some((t) => /non-teaching/i.test(t)));
  const g = await crawlFx('nit-goa-notices', 'goa-home.html');
  assert.deepEqual(g.posts.map(cats), ['faculty', 'faculty', 'phd']);
  assert.ok(g.items.notices.noise >= 3, 'shortlists, results and question papers dropped');
  const s = await crawlFx('nit-srinagar-faculty', 'srinagar-temp-faculty.html');
  assert.equal(s.posts.length, 2);
  assert.ok(s.posts.every((p) => cats(p) === 'faculty'));
  assert.ok(s.items.notices.noise >= 3, 'interview notices and eligibility lists dropped');
});

test('SVNIT Surat: adverts rows, undated, year folders in links', async () => {
  const s = await crawlFx('nit-surat-jobs', 'surat-jobs.html');
  assert.equal(s.posts.length, 7);
  assert.equal(cats(s.find(/^JRF Position under ISRO RESPOND/)), 'phd');
});

test('NIT Andhra Pradesh: dated rows; the page as served on 2026-12-01 hides them all in a comment', async () => {
  const r = await crawlFx('nit-andhra-jobs', 'andhra-careers-uncommented.html');
  assert.equal(r.posts.length, 3);
  assert.equal(r.posts[0].posted, '2026-09-09');
  assert.equal(cats(r.posts[0]), 'faculty');
  const html = await fx('andhra-careers-uncommented.html');
  const hidden = html.replace(/(<body[^>]*>)([\s\S]*)(<\/body>)/i, '$1<!--$2-->$3');
  const empty = await crawlFx('nit-andhra-jobs', null, { body: hidden });
  assert.equal(empty.items.length, 0, 'commented-out rows are not postings');
  assert.equal(empty.items.listFound, true, 'but the list is there: empty by design, not "no items for N runs"');
  assert.equal(src('nit-andhra-jobs').emptyOk, true);
});

// ---- rendered pages and JSON endpoints -----------------------------------------------------------

test('NIT Warangal (rendered) and Puducherry (rendered)', async () => {
  const w = await crawlFx('nit-warangal-projects', 'warangal-careers-rendered.html');
  assert.equal(w.posts.length, 3);
  const arci = w.find(/ARCI Sponsored/);
  assert.equal(arci.posted, '2026-11-18');
  assert.equal(arci.deadline, '2026-12-05', '"Last Date to apply: 05-12-2026" in the title');
  assert.doesNotMatch(arci.title, /^\d/, 'the leading date is cut');
  assert.ok(w.items.notices.noise >= 3, 'shortlists dropped');
  const p = await crawlFx('nit-puducherry-jobs', 'puducherry-opportunities-rendered.html');
  const t = p.find(/TEACHING RECRUITMENT/);
  assert.equal(cats(t), 'faculty');
  assert.equal(t.posted, '2026-11-13');
});

test('NIT Jamshedpur and NIT Delhi: JSON endpoints the pages load', async () => {
  const j = await crawlFx('nit-jamshedpur-jobs', 'jamshedpur-notices.json');
  assert.equal(j.posts.length, 4);
  assert.equal(j.find(/RA-III/).posted, '2026-11-17', 'Unix milliseconds read in IST');
  assert.ok(j.items.notices.noise >= 4, 'interview notices dropped');
  const d = await crawlFx('nit-delhi-jobs', 'delhi-recruitment.json');
  assert.equal(d.posts.length, 5);
  const ap = d.find(/Assistant Professor/);
  assert.equal(cats(ap), 'faculty');
  assert.equal(ap.posted, '2026-10-19');
  assert.match(d.items[0].pdfUrls[0], /^https:\/\/media\.nitdelhi\.ac\.in\/uploads\//);
});

test('NIT Karnataka detail page: only the advert PDF, not the menu PDFs (brochure, organisation chart)', async () => {
  const { parseDetail } = await import('../crawler/lib/listing.mjs');
  const s = src('nit-karnataka-jobs');
  const u = 'https://www.nitk.ac.in/advertisement-for-project-research-scientist-i-non-medical';
  const d = parseDetail(await fx('karnataka-detail.html'), s, u);
  assert.deepEqual(d.pdfUrls, ['https://www.nitk.ac.in/document/attachments/10374/15_NITK_Advt_MACS_Research_Scientist.pdf']);
  assert.ok(s.detail.v >= 2, 'cached detail pages from before the fix are re-read');
});

test('VNIT Nagpur (React site from 2026-12): the adverts are HTML inside the microsite API\'s JSON; notices dropped', async () => {
  const r = await crawlFx('nit-nagpur-jobs', 'nagpur-recruitment.json');
  assert.equal(r.posts.length, 4, titles(r).join(' | '));
  const srf = r.find(/Senior Research fellow \(SRF\).*Department of Physics/);
  assert.equal(srf.deadline, '2026-12-07');
  assert.equal(cats(srf), 'phd');
  // VNIT's own links, as published (the posting ids already in state).
  assert.equal(srf.url, 'https://vnit.ac.in/applications-are-invited-for-the-post-of-senior-research-fellow-srf-to-work-on-csir-funded-research-project-in-the-department-of-physics-at-vnit-nagpur-last-date-to-apply-07-12-2026/');
  assert.equal(cats(r.find(/^Recruitment of Assistant Professor/)), 'faculty');
  assert.ok(!r.find(/Refund|Score Access|Shortlisted|provisionally allowed/i), 'refund, scores and shortlists dropped');
  // A page served in place of the JSON is an error, not an empty list.
  await assert.rejects(crawlFx('nit-nagpur-jobs', null, { body: '<!doctype html><div id="root"></div>' }));
});

test('MNIT Jaipur: an empty Jobs tab is empty by design (emptyOk), the announcements tab\'s notices dropped; an advert there is read', async () => {
  const r = await crawlFx('nit-jaipur-jobs', 'jaipur-news.html');
  assert.equal(r.posts.length, 0);
  assert.ok(r.items.rowsSeen > 0, 'the list markup is there: rows seen, then filtered out');
  assert.equal(src('nit-jaipur-jobs').emptyOk, true);
  const html = (await fx('jaipur-news.html')).replace(/(id="pills-4"[^>]*>)/, '$1<a href="/news/news.php?newsid=QKSP0Q==" target="_blank">Advertisement for the post of JRF under the project titled "Synthesis of Novel nano-coated electrode for Electrochemical Treatment of wastewater"</a><hr />');
  const one = await crawlFx('nit-jaipur-jobs', null, { body: html });
  assert.equal(one.posts.length, 1);
  assert.match(one.posts[0].title, /^Advertisement for the post of JRF under the project titled "Synthesis of Novel nano-coated electrode/);
  assert.equal(one.posts[0].url, 'https://www.mnit.ac.in/news/news.php?newsid=QKSP0Q==');
  assert.equal(cats(one.posts[0]), 'phd');
});
