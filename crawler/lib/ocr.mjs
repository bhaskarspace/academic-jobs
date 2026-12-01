// OCR for scanned PDF adverts (Phase 11): PDFs that pdftotext finds no text in (`imageOnly`, crawler/lib/pdf.mjs).
//   - pages rendered at 300 dpi with poppler's pdftoppm, the first OCR_PAGES only;
//   - each page's script detected first (tesseract --psm 0, the "osd" data): Devanagari pages are skipped, since the
//     tokenizer drops Devanagari anyway and bilingual adverts carry an English page; the rest read with English only.
//     When every page is skipped as Hindi, page 1 is read in English anyway: two-column notices (Hindi left, English
//     right) are common, and OSD calls the page Devanagari;
//   - only lines tesseract is sure of are kept (mean word confidence MIN_LINE_CONF): English OCR of Devanagari makes
//     junk lines ("faa Ve Wrenftiebt ferry …", mean confidence 7–56) where real English lines read 80–97; the garble
//     filter (crawler/lib/garble.mjs) then runs as for pdftotext output;
//   - at most OCR_BUDGET PDFs per run (and OCR_TIME_MS in all), run-wide, scanned NIT adverts first, then the soonest
//     deadline; the rest wait for the next run and show as a backlog on the status page;
//   - cached by URL (`ocr:v2:<url>`) like the pdftotext output, so a PDF is read once;
//   - the text is indexed (the `ocr` field, low weight), may give a low-confidence deadline, and is never shipped.
// Result notices (lists of selected candidates) found in OCR text are dropped like their pdftotext counterparts.
import { execFile } from 'node:child_process';
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { cpus, tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { PDF_MAX_BYTES, isPdf, isResultNotice, usableText } from './pdf.mjs';

const run = promisify(execFile);
export const OCR_PAGES = 3;
export const OCR_DPI = 300;
export const OCR_BUDGET = 40;            // PDFs per run
export const OCR_TIME_MS = 8 * 60_000;   // and in time: a run stays well inside its 20 minutes
const OCR_CACHE_VERSION = 2;             // bump to re-OCR every cached PDF after a change here (2: confident lines, Hindi fallback)
export const ocrKey = (url) => `ocr:v${OCR_CACHE_VERSION}:${url}`;
// tesseract runs one thread per process; pages run side by side instead.
const PARALLEL = Math.max(1, Math.min(4, cpus().length));
const TESS_ENV = { ...process.env, OMP_THREAD_LIMIT: '1' };
export const MIN_LINE_CONF = 65;

/** Lines of tesseract TSV output whose words average at least `min` confidence, in reading order. */
export function confidentLines(tsv, min = MIN_LINE_CONF) {
  const lines = new Map();
  for (const row of String(tsv).split('\n').slice(1)) {
    const c = row.split('\t');
    if (c[0] !== '5' || c.length < 12) continue;
    const word = c.slice(11).join('\t').trim();
    const conf = Number(c[10]);
    if (!word || !(conf >= 0)) continue;
    const key = `${c[1]}-${c[2]}-${c[3]}-${c[4]}`;
    const l = lines.get(key) ?? { words: [], conf: 0 };
    l.words.push(word);
    l.conf += conf;
    lines.set(key, l);
  }
  return [...lines.values()].filter((l) => l.conf / l.words.length >= min).map((l) => l.words.join(' ')).join('\n');
}

async function readEnglish(png) {
  try {
    const { stdout } = await run('tesseract', [png, '-', '-l', 'eng', '--psm', '3', 'tsv'], { timeout: 120_000, maxBuffer: 16 * 1024 * 1024, env: TESS_ENV });
    return confidentLines(stdout);
  } catch (e) {
    if (e.code === 'ENOENT') throw toolMissing();
    throw e;
  }
}

/** Script of one page image ("Latin", "Devanagari", …), or null when tesseract can't tell (too little text). */
export async function scriptOf(png) {
  try {
    const { stdout } = await run('tesseract', [png, '-', '--psm', '0', '-l', 'osd'], { timeout: 60_000, env: TESS_ENV });
    return /^Script:\s*(\S+)/m.exec(stdout)?.[1] ?? null;
  } catch (e) {
    if (e.code === 'ENOENT') throw toolMissing();
    return null;
  }
}

const toolMissing = () => new Error('tesseract not found: install it (brew install tesseract / apt-get install tesseract-ocr)');

async function pool(list, n, fn) {
  const out = new Array(list.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(n, list.length) }, async () => {
    while (next < list.length) { const i = next++; out[i] = await fn(list[i], i); }
  }));
  return out;
}

/**
 * OCR the first `pages` pages of a PDF buffer.
 * @returns {Promise<{text:string, pages:Array<{page:number, script:string|null, skipped?:'hindi'}>}>}
 */
export async function ocrBuffer(buf, { pages = OCR_PAGES, dpi = OCR_DPI, detect = scriptOf } = {}) {
  const dir = await mkdtemp(path.join(tmpdir(), 'aj-ocr-'));
  try {
    const f = path.join(dir, 'a.pdf');
    await writeFile(f, buf);
    try {
      await run('pdftoppm', ['-r', String(dpi), '-f', '1', '-l', String(pages), '-gray', '-png', f, path.join(dir, 'p')], { timeout: 120_000 });
    } catch (e) {
      if (e.code === 'ENOENT') throw new Error('pdftoppm not found: install poppler (brew install poppler / apt-get install poppler-utils)');
      throw e;
    }
    const pngs = (await readdir(dir)).filter((n) => /^p-\d+\.png$/.test(n)).sort((a, b) => parseInt(a.slice(2)) - parseInt(b.slice(2)));
    const read = await pool(pngs, PARALLEL, async (n, i) => {
      const png = path.join(dir, n);
      const script = await detect(png);
      if (script === 'Devanagari') return { page: i + 1, script, skipped: 'hindi', text: '' };
      return { page: i + 1, script, text: await readEnglish(png) };
    });
    // Every page Hindi: a two-column notice's English half is still on page 1.
    if (read.length && read.every((p) => p.skipped === 'hindi')) {
      read[0] = { page: 1, script: read[0].script, fallback: 'english', text: await readEnglish(path.join(dir, pngs[0])) };
    }
    return { text: read.map((p) => p.text).join('\n'), pages: read.map(({ text, ...p }) => p) };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** OCR one PDF URL (fetched again: PDF bytes are never cached) and cache the result. */
export async function ocrAdvert(url, { http, cache, log = () => {} }) {
  const key = ocrKey(url);
  const hit = cache ? await cache.get(key) : null;
  if (hit) return hit;
  const t0 = Date.now();
  let out;
  try {
    const res = await http.get(url, { binary: true, conditional: false, maxBytes: PDF_MAX_BYTES, accept: 'application/pdf,*/*;q=0.5' });
    if (!isPdf(res.body)) out = { url, text: '', skipped: 'not a PDF' };
    else {
      const r = await ocrBuffer(res.body);
      const { text } = usableText(r.text);
      const notice = isResultNotice(text);
      out = { url, text: notice ? '' : text, notice, pages: r.pages, hindiPages: r.pages.filter((p) => p.skipped === 'hindi').length, ms: Date.now() - t0 };
    }
  } catch (e) {
    if (/not found: install/.test(e.message)) throw e;
    log(`ocr failed ${url}: ${e.code || e.message}`);
    return { url, text: '', failed: String(e.code || e.message).slice(0, 120), transient: true }; // retried next run
  }
  if (cache) await cache.set(key, out);
  return out;
}

const openOn = (it, today) => !it.deadline || it.deadline >= today;
const scannedUrls = (it) => (it.pdfInfo ?? []).filter((i) => i.imageOnly && !i.skipped).map((i) => i.url);

/**
 * Order of the OCR queue: scanned NIT adverts first, then the soonest deadline (undated last), then URL.
 * @param {Array<{url, sourceId, deadline}>} c
 */
export function ocrOrder(c) {
  const nit = (x) => (/^nit-/.test(x.sourceId) ? 0 : 1);
  return [...c].sort((a, b) => nit(a) - nit(b) || (a.deadline ?? '9999').localeCompare(b.deadline ?? '9999') || a.url.localeCompare(b.url));
}

/**
 * Attach OCR text (`ocrText`) to every item with a scanned PDF: from the cache, then by reading up to `budget`
 * new PDFs (open adverts only; of the `readFrom` sources when given), in ocrOrder.
 * @param {Record<string, object[]>} itemsBySource
 * @returns {Promise<{read:number, cached:number, waiting:number, hindiPages:number, notices:number, failed:Array<{url, reason}>, ms:number, bySource:Record<string,{read, waiting}>}>}
 */
export async function attachOcr(itemsBySource, { http, cache, log = () => {}, today, budget = OCR_BUDGET, timeMs = OCR_TIME_MS, now = Date.now, readFrom = null } = {}) {
  const t0 = now();
  const report = { read: 0, cached: 0, waiting: 0, hindiPages: 0, notices: 0, failed: [], ms: 0, bySource: {} };
  const src = (id) => (report.bySource[id] ??= { read: 0, waiting: 0 });
  const done = new Map(); // url -> cached result
  const want = new Map(); // url -> {url, sourceId, deadline}
  for (const [sourceId, items] of Object.entries(itemsBySource)) for (const it of items ?? []) {
    for (const url of scannedUrls(it)) {
      if (!done.has(url)) { const hit = cache ? await cache.get(ocrKey(url)) : null; if (hit) done.set(url, hit); }
      if (done.has(url) || !openOn(it, today) || (readFrom && !readFrom.has(sourceId))) continue;
      const w = want.get(url);
      if (!w || (/^nit-/.test(sourceId) && !/^nit-/.test(w.sourceId)) || (it.deadline && (!w.deadline || it.deadline < w.deadline))) want.set(url, { url, sourceId, deadline: it.deadline ?? null });
    }
  }
  report.cached = done.size;
  const queue = ocrOrder([...want.values()]);
  let i = 0;
  for (; i < queue.length && report.read < budget && now() - t0 < timeMs; i++) {
    const q = queue[i];
    const r = await ocrAdvert(q.url, { http, cache, log });
    if (r.failed) { report.failed.push({ url: q.url, reason: r.failed }); continue; }
    done.set(q.url, r);
    report.read++;
    src(q.sourceId).read++;
    report.hindiPages += r.hindiPages ?? 0;
    if (r.notice) report.notices++;
  }
  for (const q of queue.slice(i)) { report.waiting++; src(q.sourceId).waiting++; }
  for (const items of Object.values(itemsBySource)) for (const it of items ?? []) {
    const texts = [];
    for (const info of it.pdfInfo ?? []) {
      if (!info.imageOnly || info.skipped) continue;
      const r = done.get(info.url);
      if (r) info.ocr = r.text ? 'read' : r.hindiPages ? 'hindi' : 'empty';
      else if (openOn(it, today)) info.ocr = 'waiting';
      else delete info.ocr;
      if (r?.text) texts.push(r.text);
    }
    if (texts.length) it.ocrText = texts.join('\n\n');
    else delete it.ocrText;
  }
  report.ms = now() - t0;
  return report;
}
