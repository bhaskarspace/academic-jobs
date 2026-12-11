// Status page: renders data/health.json (written by crawler/run.mjs).
const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) if (v != null && v !== false) (k === 'class' ? (e.className = v) : e.setAttribute(k, v));
  for (const k of kids.flat(Infinity)) if (k != null && k !== false) e.append(k);
  return e;
};
const when = (iso) => (iso ? new Date(iso).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' }) : 'never');
const STREAK_WARN = 3;
// Problems first: failing, then suspect/warning, then skipped, then fine, then link-outs.
const ORDER = { fail: 0, warn: 1, skip: 2, fill: 3, ok: 3, idle: 4 };

function state(s) {
  if (s.linkOut) return ['idle', 'Link-out'];
  if (!s.crawled) return ['idle', 'Not crawled this run'];
  if (s.skipped) return ['skip', `Skipped: ${s.skipped}`];
  // One failed run (a timeout; the previous postings are kept) is a warning; three in a row fail, as the health issue
  // opens then (ISSUE_STREAK in crawler/lib/health.mjs; failed runs count in zeroStreak).
  if (!s.ok) return s.zeroStreak >= STREAK_WARN ? ['fail', 'Failed'] : ['warn', 'Warning'];
  if (s.zeroStreak >= STREAK_WARN) return ['fail', `No items for ${s.zeroStreak} runs`];
  if (s.suspect) return ['warn', s.items ? 'Suspect drop' : 'Returned nothing'];
  // More new PDFs than one run may fetch (120 per source): working through the backlog.
  if (s.pdf?.deferred) return ['fill', `Backfilling, ${s.pdf.deferred} waiting`];
  // Job pages read once per posting, capped per run (AJO's "deadline enforced" star).
  if (s.backlog?.waiting) return ['fill', `Backfilling, ${s.backlog.waiting} waiting`];
  // Scanned PDFs waiting for OCR (at most 40 a run, run-wide).
  if (s.ocr?.waiting) return ['fill', `Backfilling, ${s.ocr.waiting} waiting`];
  return ['ok', 'OK'];
}

function note(s) {
  const bits = [];
  if (s.linkOut && s.note) bits.push(s.note);
  if (s.linkOut && s.frozenItems) bits.push(`${s.frozenItems} earlier postings kept (no longer read)`);
  if (s.error && !s.skipped) bits.push(s.ok ? s.error : `${s.error}${s.zeroStreak > 1 ? ` (${s.zeroStreak} runs in a row)` : ' (this run)'}`);
  if (s.suspect) bits.push(s.suspect);
  if (s.staleItems) bits.push(`showing ${s.staleItems} items from the last good run`);
  if (s.firstRun) bits.push('first run: no previous list to compare');
  if (s.backlog?.waiting) bits.push(`${s.backlog.waiting} ${s.backlog.what} still to read (at most ${s.backlog.perRun} a run)`);
  if (s.ocr?.waiting) bits.push(`${s.ocr.waiting} scanned PDFs waiting for OCR (at most 40 a run)`);
  if (s.ocr?.read) bits.push(`${s.ocr.read} scanned PDFs read by OCR this run`);
  return bits.join('; ');
}

// Phase 11: corrigenda that matched no advert on any page of their institution (kept in state, never postings).
function renderNotices(sources) {
  const rows = Object.entries(sources ?? {}).flatMap(([id, s]) => (s.notices ?? []).map((n) => ({ id, ...n })))
    .sort((a, b) => String(b.firstSeen ?? '').localeCompare(String(a.firstSeen ?? '')));
  if (!rows.length) return;
  $('notices-section').hidden = false;
  $('notices').tBodies[0].replaceChildren(...rows.map((n) => el('tr', {},
    el('th', { scope: 'row' }, n.id),
    el('td', { class: 'note' }, n.url ? el('a', { href: n.url }, n.title) : n.title),
    el('td', {}, n.firstSeen ? String(n.firstSeen).slice(0, 10) : ''))));
}

function renderPdfs(p) {
  if (!p || (!p.skipped?.length && !p.truncated?.length && !p.imageOnly && !p.deferred && !p.ocr?.waiting)) return;
  $('pdfs-section').hidden = false;
  $('pdfs-note').textContent = [
    p.skipped?.length ? `${p.skipped.length} skipped` : '',
    p.truncated?.length ? `${p.truncated.length} read only in part (first 10 pages)` : '',
    p.imageOnly ? `${p.imageOnly} scanned (no text layer)` : '',
    // OCR (crawler/lib/ocr.mjs): English pages of open scanned adverts, at most 40 new PDFs a run.
    p.ocr ? `OCR: ${p.ocr.read} read this run, ${p.ocr.cached} read before${p.ocr.hindiPages ? `, ${p.ocr.hindiPages} Hindi pages skipped` : ''}${p.ocr.waiting ? `, ${p.ocr.waiting} waiting (at most 40 a run)` : ''}${p.ocr.failed?.length ? `, ${p.ocr.failed.length} failed` : ''}` : '',
    p.deferred ? `${p.deferred} waiting for the next run (at most 120 new PDFs per source per run)` : '',
  ].filter(Boolean).join(' · ') + '.';
  $('pdfs').tBodies[0].replaceChildren(...[...(p.skipped ?? []), ...(p.truncated ?? [])].map((x) => el('tr', {},
    el('th', { scope: 'row' }, x.source),
    el('td', { class: 'note' }, el('a', { href: x.url }, decodeURIComponent(x.url.split('/').pop()).slice(0, 60))),
    el('td', {}, x.reason))));
}

async function main() {
  const res = await fetch('data/health.json');
  if (!res.ok) throw new Error(`health ${res.status}`);
  const h = await res.json();
  const ageH = (Date.now() - Date.parse(h.built)) / 3_600_000;
  if (ageH > 26) {
    $('stale').hidden = false;
    $('stale').textContent = `The data is ${Math.round(ageH)} hours old: no crawl has succeeded since ${when(h.built)}. Check the Actions tab for the scheduled runs.`;
  }
  renderPdfs(h.pdfs);
  renderNotices(h.sources);
  $('lede').replaceChildren(...[`Last crawl ${when(h.built)}: ${h.postings} postings`, h.gone ? `, ${h.gone} of them removed from their source` : '', '. ',
    h.run ? el('a', { href: h.run }, 'Run log') : ''].filter((x) => x !== ''));
  if (h.warnings?.length) {
    $('warnings').hidden = false;
    $('warnings').replaceChildren(...h.warnings.map((w) => el('li', {}, w)));
  }
  const rows = Object.entries(h.sources).map(([id, s]) => ({ id, s, st: state(s) }));
  // Summary line: "5 OK · 1 link-out · 0 warnings · 0 failing".
  const n = (k) => rows.filter((r) => r.st[0] === k).length;
  const linkOuts = rows.filter((r) => r.s.linkOut).length;
  const parts = [[n('ok'), 'OK'], [linkOuts, linkOuts === 1 ? 'link-out' : 'link-outs'], [n('warn'), n('warn') === 1 ? 'warning' : 'warnings'], [n('fail'), 'failing']];
  if (n('fill')) parts.push([n('fill'), 'backfilling PDFs']);
  if (n('skip')) parts.push([n('skip'), 'skipped (robots.txt)']);
  const idle = n('idle') - linkOuts;
  if (idle) parts.push([idle, 'not crawled this run']);
  $('summary').replaceChildren(...parts.flatMap(([k, label], i) => [i ? ' · ' : '', el('span', { class: (label === 'failing' || /^warning/.test(label)) && k ? 'bad' : null }, `${k} ${label}`)]));
  // Each institution's pages under one name; groups with problems first.
  const groups = new Map();
  for (const r of rows) {
    const g = r.s.institution ?? r.s.name ?? r.id;
    if (!groups.has(g)) groups.set(g, []);
    groups.get(g).push(r);
  }
  const worst = (list) => Math.min(...list.map((r) => ORDER[r.st[0]]));
  const sorted = [...groups].map(([g, list]) => [g, list.sort((a, b) => ORDER[a.st[0]] - ORDER[b.st[0]] || a.id.localeCompare(b.id))])
    .sort(([ga, a], [gb, b]) => worst(a) - worst(b) || ga.localeCompare(gb));
  const row = ({ id, s, st: [cls, label] }, grouped) => el('tr', { class: grouped ? 'page' : null },
    el('th', { scope: 'row' }, el('a', { href: s.url }, grouped ? (s.page ?? id) : s.name ?? id), el('span', { class: 'id' }, id)),
    el('td', {}, el('span', { class: `pill ${cls}` }, label)),
    el('td', { class: 'num' }, s.linkOut ? '–' : String(s.items ?? 0)),
    el('td', { class: 'num' }, s.new == null ? '–' : String(s.new)),
    el('td', { class: 'num' }, s.gone == null ? '–' : String(s.gone)),
    el('td', { class: 'date' }, s.linkOut ? '–' : when(s.lastOk)),
    el('td', { class: 'note' }, note(s)));
  $('sources').tBodies[0].replaceChildren(...sorted.flatMap(([g, list]) => (list.length === 1
    ? [row(list[0], false)]
    : [el('tr', { class: 'inst' }, el('th', { scope: 'rowgroup', colspan: '7' }, g, el('span', { class: 'count' }, `${list.length} pages`))),
      ...list.map((r) => row(r, true))])));
  $('robots').tBodies[0].replaceChildren(...Object.entries(h.robots ?? {}).map(([origin, r]) => el('tr', {},
    el('th', { scope: 'row' }, origin.replace(/^https?:\/\//, '')),
    el('td', {}, r.source === 'live' ? `fetched (${r.status})` : r.source === 'cache' ? `unreachable (${r.error || r.status}); used the copy from ${when(r.cachedAt)}` : `unreachable (${r.error || r.status}), no cached copy: nothing fetched`))));
  $('certs').tBodies[0].replaceChildren(...(h.certs ?? []).map((c) => el('tr', {},
    el('th', { scope: 'row' }, c.file), el('td', {}, c.subject),
    el('td', { class: c.daysLeft <= 30 ? 'soon' : '' }, `${c.notAfter.slice(0, 10)} (${c.daysLeft} days)`))));
}

main().catch((e) => { console.error(e); $('lede').textContent = 'The health report could not be loaded.'; });
