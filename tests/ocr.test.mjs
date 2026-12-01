// Phase 11: OCR of scanned PDF adverts (crawler/lib/ocr.mjs). Needs poppler and tesseract (eng + osd).
// Fixture: tests/fixtures/ocr/nit-allahabad-jrf-scan.pdf, an image-only PDF made with tools/make-scan-fixture.mjs:
// page 1 is Hindi (our own text), page 2 a short excerpt of MNNIT Allahabad's scanned JRF advert (ANRF/ECRG/2025/000008).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { attachPdfs, pdfToText } from '../crawler/lib/pdf.mjs';
import { attachOcr, ocrBuffer, ocrOrder, ocrKey, confidentLines } from '../crawler/lib/ocr.mjs';
import { normalize } from '../crawler/lib/normalize.mjs';
import { makeCategorizer, makeFieldTagger } from '../crawler/lib/categorize.mjs';
import { loadConfig } from '../crawler/lib/config.mjs';
import { buildIndex, loadIndexConfig } from '../search/build-index.mjs';
import { prepare, search } from '../search/query.js';

const cfg = await loadConfig();
const categorize = makeCategorizer(cfg.categories);
const fieldsOf = makeFieldTagger(cfg.fields);
const SCAN = await readFile(new URL('./fixtures/ocr/nit-allahabad-jrf-scan.pdf', import.meta.url));
// A two-column notice, Hindi left and English right, under a Hindi heading (our own text): OSD calls the page Devanagari.
const TWO_COL = await readFile(new URL('./fixtures/ocr/two-column-bilingual-scan.pdf', import.meta.url));
const URL1 = 'https://www.mnnit.ac.in/images/newstories/2026/Project_Project/ADVERTISEMENT.pdf';
const today = '2026-12-01';
const memCache = () => { const m = new Map(); return { m, get: async (k) => m.get(k) ?? null, set: async (k, v) => { m.set(k, v); } }; };
const pdfHttp = (files) => {
  const calls = [];
  return { calls, get: async (url) => { calls.push(url); if (!files[url]) throw Object.assign(new Error('404'), { code: 'HTTP_404' }); return { status: 200, body: files[url], contentType: 'application/pdf', url }; } };
};

test('the fixture is a scan: pdftotext finds no text', async () => {
  const { text, pages } = await pdfToText(SCAN);
  assert.equal(pages, 2);
  assert.equal(text.replace(/\s+/g, ''), '');
});

test('OCR reads the English page and skips the Hindi one (script detection)', async () => {
  const r = await ocrBuffer(SCAN);
  assert.deepEqual(r.pages.map((p) => [p.page, p.script, p.skipped ?? null]), [[1, 'Devanagari', 'hindi'], [2, 'Latin', null]]);
  assert.match(r.text, /Junior Research Fellow/);
  assert.match(r.text, /efficient frameworks/);
  assert.match(r.text, /ANRF\/ECRG\/2025\/000008/);
});

test('OCR queue: scanned NIT adverts first, then the soonest deadline, undated last', () => {
  const q = ocrOrder([
    { url: 'a', sourceId: 'iit-h-careers', deadline: '2026-12-02' },
    { url: 'b', sourceId: 'nit-delhi-jobs', deadline: null },
    { url: 'c', sourceId: 'nit-goa-faculty', deadline: '2026-12-20' },
    { url: 'd', sourceId: 'iiser-pune-openings', deadline: null },
    { url: 'e', sourceId: 'nit-silchar-jobs', deadline: '2026-12-05' },
  ]);
  assert.deepEqual(q.map((x) => x.url), ['e', 'c', 'b', 'a', 'd']);
});

test('OCR budget, cache, closed adverts and sources not run', async () => {
  const cache = memCache();
  const files = { [URL1]: SCAN, 'https://x/b.pdf': SCAN, 'https://x/closed.pdf': SCAN, 'https://x/other.pdf': SCAN };
  const item = (sourceId, url, deadline = null) => ({ sourceId, deadline, pdfInfo: [{ url, imageOnly: true, skipped: null }] });
  const items = {
    'nit-allahabad-projects': [item('nit-allahabad-projects', URL1, '2026-12-10'), item('nit-allahabad-projects', 'https://x/closed.pdf', '2026-11-01')],
    'iit-h-careers': [item('iit-h-careers', 'https://x/b.pdf', '2026-12-03')],
    'iit-r-projects': [item('iit-r-projects', 'https://x/other.pdf')],
  };
  const http = pdfHttp(files);
  const r1 = await attachOcr(items, { http, cache, today, budget: 1, readFrom: new Set(['nit-allahabad-projects', 'iit-h-careers']) });
  assert.deepEqual(http.calls, [URL1], 'the NIT advert first; one per budget');
  assert.equal(r1.read, 1);
  assert.equal(r1.waiting, 1, 'the IIT Hyderabad scan waits; the closed advert and the source not run are not queued');
  assert.equal(r1.hindiPages, 1);
  assert.match(items['nit-allahabad-projects'][0].ocrText, /frameworks/);
  assert.equal(items['nit-allahabad-projects'][0].pdfInfo[0].ocr, 'read');
  assert.equal(items['iit-h-careers'][0].pdfInfo[0].ocr, 'waiting');
  assert.equal(items['nit-allahabad-projects'][1].pdfInfo[0].ocr, undefined);
  assert.ok(await cache.get(ocrKey(URL1)));
  // Next run: the cached text is attached without a fetch, and the waiting scan is read.
  const fresh = { 'nit-allahabad-projects': [item('nit-allahabad-projects', URL1, '2026-12-10')], 'iit-h-careers': [item('iit-h-careers', 'https://x/b.pdf', '2026-12-03')] };
  const http2 = pdfHttp(files);
  const r2 = await attachOcr(fresh, { http: http2, cache, today });
  assert.deepEqual(http2.calls, ['https://x/b.pdf']);
  assert.equal(r2.cached, 1);
  assert.match(fresh['nit-allahabad-projects'][0].ocrText, /frameworks/);
});

test('acceptance: a scanned NIT advert is searchable by a word that appears only in the scan', async () => {
  const raw = () => ({
    source: 'nit-allahabad-projects', sourceId: `nit-allahabad-projects:${URL1}`, url: URL1, pdfUrls: [URL1],
    title: 'Advertisement for the Post of Junior Research Fellow (On Contract) in a project entitled "GyaanTantraAI"',
    institution: 'Motilal Nehru National Institute of Technology Allahabad', country: 'IN', body: '',
  });
  const build = async (withOcr) => {
    const cache = memCache();
    const http = pdfHttp({ [URL1]: SCAN });
    const it = raw();
    const rep = await attachPdfs([it], { http, cache, log: () => {}, today });
    assert.equal(rep.imageOnly, 1);
    if (withOcr) await attachOcr({ 'nit-allahabad-projects': [it] }, { http, cache, today });
    const p = normalize(it, { categorize, fieldsOf, sourceName: 'MNNIT Allahabad' });
    assert.ok(!/frameworks/i.test(`${p.title} ${p.body} ${p.snippet} ${p.pdfText}`), '"frameworks" is only in the scan');
    const doc = { ...p, id: 'mnnit', firstSeen: '2026-11-30T00:00:00Z' };
    const other = { ...doc, id: 'other', title: 'Postdoc in string theory', ocrText: undefined, pdfInfo: [], sources: [{ ...doc.sources[0], sourceId: 'x' }] };
    const idx = JSON.parse(JSON.stringify(buildIndex([doc, other], { ...(await loadIndexConfig()), built: '2026-12-01T00:00:00Z' })));
    assert.ok(!JSON.stringify(idx).includes('efficient frameworks'), 'OCR text is never shipped');
    return { p, idx };
  };
  const { idx: before } = await build(false);
  assert.equal(search(prepare(before), 'frameworks', { today }).results.length, 0);
  const { p, idx } = await build(true);
  const r = search(prepare(idx), 'frameworks', { today });
  assert.deepEqual(r.results.map((x) => x.doc.id), ['mnnit']);
  assert.equal(r.results[0].doc.scan, 2, 'the card says the scan was read by OCR');
  assert.ok(p.categories.some((c) => c.category === 'phd'), 'JRF from the title');
});

test('OCR text gives only low-confidence facts: a deadline from this advert, categories from its opening', () => {
  const norm = (extra) => normalize({ source: 'nit-x', sourceId: 'nit-x:1', url: 'https://x/1.pdf', title: 'Advertisement No. 12/2026', institution: 'NIT X', body: '', pdfInfo: [{ url: 'https://x/1.pdf', imageOnly: true }], ...extra },
    { categorize, fieldsOf, sourceName: 'NIT X' });
  const a = norm({ posted: '2026-11-20', ocrText: 'Applications are invited for the post of Junior Research Fellow.\nLast date for receipt of applications: 15.12.2026' });
  assert.deepEqual([a.deadline, a.deadlineInfo.from, a.deadlineInfo.confidence], ['2026-12-15', 'ocr', 'low']);
  assert.deepEqual(a.categories, [{ category: 'phd', confidence: 'low' }]);
  const old = norm({ posted: '2026-11-20', ocrText: 'Post of Project Fellow. As per order dated 01.05.2019, last date 01.05.2019.' });
  assert.equal(old.deadline, null, 'a date older than the posting is not its deadline');
  const many = norm({ ocrText: 'Junior Research Fellow, Postdoctoral Fellow and Assistant Professor posts; Ph.D. fellowship' });
  assert.ok(many.categories.every((c) => c.category === 'other'), 'more than two categories from a scan: none');
});

test('a scan whose every page is Hindi: page 1 is read in English anyway, keeping only confident English lines', async () => {
  for (const detect of [async () => 'Devanagari', undefined]) {
    const r = await ocrBuffer(TWO_COL, detect ? { detect } : {});
    assert.match(r.text, /Applications are invited for one post/);
    assert.match(r.text, /Spin liquid states in frustrated/);
    assert.match(r.text, /RP\/07\/2026/);
    // English OCR of the Hindi column is junk ("faa Ve Wrenftiebt ferry emer wren fstar"): none of it is kept.
    const lines = r.text.split('\n').filter((l) => l.trim());
    assert.ok(lines.length <= 10 && lines.every((l) => /[a-z]{3}/i.test(l)), lines.join(' | '));
    if (detect) assert.deepEqual(r.pages, [{ page: 1, script: 'Devanagari', fallback: 'english' }]);
  }
  // A scan with an English page: its Hindi page is skipped, with no fallback.
  const two = await ocrBuffer(SCAN);
  assert.ok(two.pages.every((p) => !p.fallback));
});

test('confidentLines keeps lines tesseract is sure of', () => {
  const row = (line, word, conf, text) => ['5', '1', '1', '1', String(line), String(word), '0', '0', '10', '10', String(conf), text].join('\t');
  const tsv = ['level\tpage_num\tblock_num\tpar_num\tline_num\tword_num\tleft\ttop\twidth\theight\tconf\ttext',
    row(1, 1, 31, 'faa'), row(1, 2, 25, 'Wrenftiebt'), row(1, 3, 40, 'ferry'),
    row(2, 1, 96, 'Junior'), row(2, 2, 95, 'Research'), row(2, 3, 97, 'Fellow'), row(2, 4, -1, '')].join('\n');
  assert.equal(confidentLines(tsv), 'Junior Research Fellow');
});
