// Search page. Loads the prebuilt index once and searches in the browser.
import { prepare, search, highlight, isExpired, mergePdfIndex, parseQuery } from '../search/query.js';
import { REGIONS, REGION_KEYS } from '../search/regions.js';

const PAGE = 50;
const GENERAL_PAGE = 10;
const STALE_DAYS = 120;
const CATS = [
  ['', 'All'], ['phd', 'PhD'], ['postdoc', 'Postdoc'], ['faculty', 'Faculty'], ['fellowship', 'Fellowship'], ['other', 'Other'],
];
const CAT_LABEL = Object.fromEntries(CATS.slice(1));
// Field facets. `physics` is the group of every physics field (hep-*, gr-qc, cond-mat, quant-ph,
// math-ph, astro-ph, nucl-*, nlin, physics.*), so maths and CS postings drop out in one click.
const FIELDS = [
  ['', 'All fields'], ['physics', 'Physics'], ['hep-th', 'hep-th'], ['cond-mat', 'cond-mat'], ['quant-ph', 'quant-ph'],
  ['gr-qc', 'gr-qc'], ['math-ph', 'math-ph'], ['hep-ph', 'hep-ph'], ['hep-ex', 'hep-ex'], ['hep-lat', 'hep-lat'],
  ['astro-ph', 'astro-ph'], ['nucl', 'nucl'], ['math', 'math'], ['cs', 'cs'],
];
const FIELD_KEYS = FIELDS.slice(1).map(([k]) => k);
const APPROACHES = { theory: 'Theory', computational: 'Computational', experimental: 'Experimental' };
const FIELD_HINT = { 1: 'title', 2: 'institution/subject', 4: 'ad text', 8: 'PDF advert' };
const STALE_HOURS = 26; // two daily crawls (00:43 and 12:43 UTC) plus slack

/* global __LINKOUTS__ */
const LINKOUTS = typeof __LINKOUTS__ === 'undefined' ? { boards: [], static: [] } : __LINKOUTS__;
const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k === 'class') e.className = v;
    else if (k in e && typeof v !== 'string') e[k] = v;
    else e.setAttribute(k, v);
  }
  for (const k of kids.flat(Infinity)) if (k != null && k !== false) e.append(k);
  return e;
};

const today = new Date().toLocaleDateString('en-CA'); // local YYYY-MM-DD
const region = (() => { try { return new Intl.DisplayNames(['en'], { type: 'region' }); } catch { return null; } })();
const countryName = (c) => { try { return region?.of(c) ?? c; } catch { return c; } };
const fmtDate = (d) => new Date(`${d}T00:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
const daysBetween = (a, b) => Math.round((new Date(`${b}T00:00:00`) - new Date(`${a}T00:00:00`)) / 86_400_000);

// "New since your last visit": a visit starts when the page is opened more than 6 h after the
// previous one, so reloads within a session keep the markers.
const visits = (() => {
  const KEY = 'aj-visits';
  const now = Date.now();
  let v = null;
  try { v = JSON.parse(localStorage.getItem(KEY)); } catch { /* storage blocked */ }
  if (!v || now - v.current > 6 * 3600_000) v = { previous: v?.current ?? null, current: now };
  try { localStorage.setItem(KEY, JSON.stringify(v)); } catch { /* ignore */ }
  return v;
})();
const lastVisitDay = visits.previous ? new Date(visits.previous).toISOString().slice(0, 10) : null;

const state = { q: '', category: '', field: '', approach: '', sort: 'relevance', expired: false, regions: [], shown: PAGE, generalShown: GENERAL_PAGE, relatedShown: GENERAL_PAGE };
let engine = null;

// The field facet, the approach filter and the regions are remembered (a physicist picks Physics once). A URL
// parameter, when present, wins over the stored choice.
const PREFS = 'aj-prefs';
const loadPrefs = () => { try { return JSON.parse(localStorage.getItem(PREFS)) ?? {}; } catch { return {}; } };
const savePrefs = () => { try { localStorage.setItem(PREFS, JSON.stringify({ field: state.field, approach: state.approach, regions: state.regions })); } catch { /* storage blocked */ } };

function readUrl() {
  const p = new URLSearchParams(location.search);
  const prefs = loadPrefs();
  state.q = p.get('q') ?? '';
  state.category = CAT_LABEL[p.get('cat')] ? p.get('cat') : '';
  const f = p.has('f') ? p.get('f') : prefs.field;
  state.field = FIELD_KEYS.includes(f) ? f : '';
  const ap = p.has('ap') ? p.get('ap') : prefs.approach;
  state.approach = APPROACHES[ap] ? ap : '';
  const rg = p.has('rg') ? p.get('rg').split(',') : prefs.regions ?? [];
  state.regions = REGION_KEYS.filter((k) => Array.isArray(rg) && rg.includes(k));
  state.sort = ['relevance', 'deadline', 'newest'].includes(p.get('sort')) ? p.get('sort') : 'relevance';
  state.expired = p.get('expired') === '1';
  $('q').value = state.q;
  $('sort').value = state.sort;
  $('approach').value = state.approach;
  $('expired').checked = state.expired;
}

function writeUrl() {
  const p = new URLSearchParams();
  if (state.q) p.set('q', state.q);
  if (state.category) p.set('cat', state.category);
  // Written even when empty if a non-empty choice is stored, so a shared link means the same thing.
  const prefs = loadPrefs();
  if (state.field || prefs.field) p.set('f', state.field);
  if (state.approach || prefs.approach) p.set('ap', state.approach);
  if (state.regions.length || prefs.regions?.length) p.set('rg', state.regions.join(','));
  if (state.sort !== 'relevance') p.set('sort', state.sort);
  if (state.expired) p.set('expired', '1');
  const qs = p.toString();
  history.replaceState(null, '', qs ? `?${qs}` : location.pathname);
}

function renderCats(counts) {
  const box = $('cats');
  box.replaceChildren(...CATS.map(([key, label]) => {
    const n = key ? counts[key] ?? 0 : counts.all;
    return el('button', {
      type: 'button', role: 'radio', class: 'cat', 'aria-checked': String(state.category === key),
      onclick: () => { state.category = key; resetPages(); update(); },
    }, label, el('span', { class: 'n' }, String(n)));
  }));
}

function renderFields(counts) {
  const box = $('fields');
  // Show a field only when something is in it (always keep the chosen one and the two groups).
  const shown = FIELDS.filter(([key]) => !key || key === 'physics' || key === state.field || (counts.fields[key] ?? 0) > 0);
  box.replaceChildren(...shown.map(([key, label]) => {
    const n = key ? counts.fields[key] ?? 0 : counts.anyField;
    return el('button', {
      type: 'button', role: 'radio', class: `cat${key === 'physics' ? ' group' : ''}`, 'aria-checked': String(state.field === key),
      title: key === 'physics' ? 'Every physics field: hep, gr-qc, cond-mat, quant-ph, math-ph, astro-ph, nucl, nlin' : null,
      onclick: () => { state.field = key; savePrefs(); resetPages(); update(); },
    }, label, el('span', { class: 'n' }, String(n)));
  }));
}

// Regions: several can be chosen (any of them matches); "All regions" clears the choice. A region shows when something
// is in it under the other filters, or when it is chosen.
function renderRegions(counts) {
  const toggle = (key) => {
    state.regions = key ? (state.regions.includes(key) ? state.regions.filter((k) => k !== key) : REGION_KEYS.filter((k) => k === key || state.regions.includes(k))) : [];
    savePrefs(); resetPages(); update();
  };
  const shown = REGIONS.filter(([key]) => state.regions.includes(key) || (counts[key] ?? 0) > 0);
  $('regions').replaceChildren(
    el('button', { type: 'button', class: 'cat', 'aria-pressed': String(!state.regions.length), onclick: () => toggle('') }, 'All regions', el('span', { class: 'n' }, String(counts.all ?? 0))),
    ...shown.map(([key, label]) => el('button', {
      type: 'button', class: `cat${key === 'india' ? ' group' : ''}`, 'aria-pressed': String(state.regions.includes(key)),
      title: key === 'india' ? 'Postings in India (also counted under Asia)' : null,
      onclick: () => toggle(key),
    }, label, el('span', { class: 'n' }, String(counts[key] ?? 0)))),
  );
}

// A query that names a topic with a supervisor list links to it (supervisors/index.json, loaded once).
let supIndex = null;
fetch('supervisors/index.json').then((r) => (r.ok ? r.json() : null)).then((j) => { supIndex = j; if (engine) renderSupLink(); }).catch(() => {});
function renderSupLink() {
  const have = new Map((supIndex?.concepts ?? []).filter((c) => c.n > 0).map((c) => [c.id, c]));
  const ids = state.q.trim() && engine ? [...new Set(parseQuery(engine, state.q).clauses.flatMap((c) => c.concepts))].filter((id) => have.has(id)) : [];
  $('suplink').hidden = !ids.length;
  if (ids.length) $('suplink').replaceChildren('Find a supervisor: ', ...ids.flatMap((id, i) => [i ? ' · ' : '', el('a', { href: `supervisors.html?c=${encodeURIComponent(id)}` }, `${have.get(id).label} (${have.get(id).n} people) →`)]));
}

const resetPages = () => { state.shown = PAGE; state.generalShown = GENERAL_PAGE; state.relatedShown = GENERAL_PAGE; };
// A scanned PDF read by OCR (scan 2): its text may be misread, so a hit there says so.
const where = (mask, d) => [1, 2, 4, 8].filter((b) => mask & b).map((b) => (b === 8 && d?.scan === 2 ? 'scanned PDF, read by OCR' : FIELD_HINT[b])).join(', ');

function marked(text, terms) {
  return highlight(text, terms, engine.variants).map((s) => (s.hit ? el('mark', {}, s.text) : s.text));
}

// A special recruitment drive: only the categories it names may apply. `rs` is the confidence
// (m: title or list text, l: PDF only, shown with "?"), plus 'f' for a drive for foreign nationals.
function restrictedBadge(rs) {
  const guess = rs.startsWith('l');
  const foreign = rs.endsWith('f');
  const who = foreign ? 'Foreign nationals only' : 'Reserved categories only';
  const why = foreign ? 'A special recruitment drive for foreign nationals' : 'A special recruitment drive: only candidates from the reserved categories it names (SC/ST/OBC/EWS/PwBD) may apply';
  return el('span', { class: 'badge restricted', title: `${why}${guess ? ' (read from the PDF advert, so uncertain)' : ''}` }, `${who}${guess ? '?' : ''}`);
}

function deadlineLine(d) {
  if (d.g && d.ol) {
    return [deadlineLine({ ...d, g: undefined, ol: undefined }), ' ', el('span', { class: 'dl none', title: 'The institute no longer lists this advert; its deadline has not passed, so it may still be open' }, `· no longer on the list page (since ${fmtDate(d.g)})`)];
  }
  if (d.g) return el('span', { class: 'dl past', title: 'No source lists this advert any more; it was probably filled or withdrawn' }, `Removed from source ${fmtDate(d.g)}`);
  if (d.cl) return el('span', { class: 'dl past', title: d.cl === 'l' ? 'The PDF advert says applications are closed' : 'The advert says it no longer takes applications' }, `Applications closed${d.cl === 'l' ? '?' : ''}`);
  if (d.roll && d.rv && d.un) {
    return el('span', { class: 'dl rolling', title: 'The deadline is not enforced: applications are reviewed from this date, and the advert stays open until it is taken down' },
      `Rolling call · review from ${fmtDate(d.rv)} · listed until ${fmtDate(d.un)}`);
  }
  if (d.roll && d.rv) return el('span', { class: 'dl rolling', title: 'Open until filled; applications are reviewed from this date' }, `Rolling call · review from ${fmtDate(d.rv)}`);
  if (d.roll) return el('span', { class: 'dl rolling' }, 'Rolling call, no fixed deadline');
  if (!d.d) {
    // No deadline is a flag, never a reason to drop the posting. Old ones are marked as possibly closed.
    const since = d.p ?? d.fs;
    const age = since ? daysBetween(since, today) : 0;
    const txt = `No deadline found${d.p ? ` · posted ${fmtDate(d.p)}` : ''}${age > STALE_DAYS ? ' · possibly closed' : ''}`;
    return el('span', { class: 'dl none', title: 'The advert did not state a deadline we could read' }, txt);
  }
  const left = daysBetween(today, d.d);
  const what = d.dk === 'w' ? 'Walk-in interview' : 'Deadline';
  // Read from the advert text rather than given by the list: say so, and how sure it is.
  const how = d.dc
    ? (d.dk === 'r' ? 'Estimated from "within N days of publication" and the posting date'
      : `Read from the ${d.df === 'ocr' ? 'scanned PDF advert by OCR' : d.df === 'pdf' ? 'PDF advert' : 'advert text'}${d.dc === 'l' ? ' (uncertain)' : ''}`)
    : null;
  const mark = d.dc ? el('span', { class: 'guess', title: how }, d.dk === 'r' ? ' ~?' : '?') : null;
  if (left < 0) return el('span', { class: 'dl past', title: how }, `${d.dk === 'w' ? 'Walk-in was' : 'Closed'} ${fmtDate(d.d)}`, mark);
  const hint = left === 0 ? 'today' : left === 1 ? '1 day left' : `${left} days left`;
  return el('span', { class: `dl${left <= 7 ? ' soon' : ''}`, title: how }, `${what} ${fmtDate(d.d)}`, mark, ` (${hint})`);
}

// Advert facts (institute posts), each with a "?" when guessed.
const CONF_NOTE = { h: 'From the list page', m: 'Read from the advert', l: 'Guessed from the advert (uncertain)' };
function factsLine(d, terms) {
  const fx = d.fx;
  if (!fx && !d.scan) return null;
  const bit = (label, [v, c], body = v) => el('span', { class: 'fact', title: CONF_NOTE[c] }, `${label} `, body, c === 'h' ? '' : el('span', { class: 'guess' }, '?'));
  const parts = [];
  if (fx?.a) parts.push(bit('Advt. No.', fx.a));
  if (fx?.pj) parts.push(bit('Project', fx.pj, ['“', marked(fx.pj[0], terms), '”', fx.fu ? ` (${fx.fu[0]})` : '']));
  else if (fx?.fu) parts.push(bit('Funding', fx.fu));
  if (fx?.pi) parts.push(bit('PI', fx.pi));
  if (fx?.ag) {
    const [ages, c] = fx.ag;
    const v = ages.length > 1 ? `${ages[0]}–${ages.at(-1)} years (by post)` : `${ages[0]} years`;
    const relax = fx.ar ? el('span', { class: 'relax', title: fx.ar[0] }, ', relaxation possible') : null;
    parts.push(bit('Age limit', [v, c], [v, relax]));
  }
  if (d.scan) parts.push(d.scan === 2
    ? el('span', { class: 'fact', title: 'The PDF is a scan; its text was read by OCR and is searchable, but may be misread' }, 'Scanned PDF (OCR)')
    : el('span', { class: 'fact', title: 'The PDF is a scan with no text layer; it is waiting to be read by OCR' }, 'Scanned PDF'));
  return el('p', { class: 'facts' }, parts.flatMap((p, i) => (i ? [' · ', p] : [p])));
}

function card({ doc: d, matched }) {
  const terms = new Set(matched.map((m) => m.term));
  const place = [d.i, d.c ? countryName(d.c) : d.rg].filter(Boolean).join(' · ');
  const cats = d.cats.map((c) => {
    const guessed = c.confidence !== 'high';
    return el('span', {
      class: `badge cat-${c.category}${guessed ? ' guessed' : ''}`,
      title: guessed ? `Category guessed from the ${c.confidence === 'medium' ? 'title' : 'advert text'}` : 'Category given by the source',
    }, CAT_LABEL[c.category], guessed ? '?' : '');
  });
  const approaches = d.approaches.filter((a) => a.confidence !== 'low').map((a) => el('span', {
    class: 'badge approach',
    title: a.confidence === 'high' ? 'From the title' : 'Guessed from the advert text',
  }, APPROACHES[a.approach], a.confidence === 'high' ? '' : '?'));
  const isNew = lastVisitDay && d.fs && d.fs >= lastVisitDay;
  // One entry per word the user typed (AdS/CFT yields ads, cft and adscft: show it once), and
  // one chip per concept for words matched through it.
  const bySurface = new Map();
  const byConcept = new Map();
  for (const m of matched) {
    if (m.via) {
      const g = byConcept.get(m.via) ?? new Map();
      g.set(m.surface, (g.get(m.surface) ?? 0) | m.mask);
      byConcept.set(m.via, g);
    } else bySurface.set(m.surface, (bySurface.get(m.surface) ?? 0) | m.mask);
  }
  const why = bySurface.size || byConcept.size
    ? el('p', { class: 'why' },
      'Matched: ',
      [...bySurface].map(([surface, mask], i) => [i ? ', ' : '', el('b', {}, surface), ` (in ${where(mask, d)})`]),
      bySurface.size && byConcept.size ? ' ' : null,
      [...byConcept].map(([id, g]) => {
        const label = engine.concepts[id]?.label ?? id;
        const words = [...g];
        return el('span', { class: 'via', title: `Matched through the concept “${label}” in concepts/physics.yaml` },
          el('i', {}, `via ${label}: `), words.map(([w, mask], i) => [i ? ', ' : '', el('b', {}, w)]),
          el('i', {}, ` (${where(words.reduce((a, [, m]) => a | m, 0), d)})`));
      }))
    : null;
  const sources = d.s.map((name, i) => (d.su ? el('a', { href: d.su[i], class: 'src', target: '_blank', rel: 'noopener' }, name) : el('span', { class: 'src' }, name)));
  return el('li', { class: `job${isExpired(d, today) ? ' expired' : ''}` },
    el('h2', {}, el('a', { href: d.u, target: '_blank', rel: 'noopener' }, marked(d.t, terms))),
    place ? el('p', { class: 'where' }, place) : null,
    d.at ? el('p', { class: 'also', title: 'The same advert under another title on another board' }, 'Also listed as ', d.at.map((t, i) => [i ? '; ' : '', '“', marked(t, terms), '”'])) : null,
    el('p', { class: 'line' }, deadlineLine(d), ...cats, ...approaches,
      d.rs ? restrictedBadge(d.rs) : null,
      isNew ? el('span', { class: 'badge new', title: 'First seen since your last visit' }, 'New') : null),
    d.sn ? el('p', { class: 'snippet' }, marked(d.sn, terms)) : null,
    factsLine(d, terms),
    // Corrigenda/addenda folded into this advert (list titles and links; the newest last).
    d.cg ? el('p', { class: 'corr' }, d.cg.length > 1 ? 'Corrigenda: ' : 'Corrigendum: ',
      d.cg.map(([t, u], i) => [i ? '; ' : '', u ? el('a', { href: u, target: '_blank', rel: 'noopener' }, t) : t])) : null,
    why,
    el('p', { class: 'sources' }, 'Via ', sources.flatMap((s, i) => (i ? [' + ', s] : [s])),
      d.pdf ? [' · ', el('a', { href: d.pdf, target: '_blank', rel: 'noopener' }, 'PDF advert')] : null),
  );
}

// "Also search" row: boards we can't crawl, with the query filled in. When nothing matches here it
// takes the place of the result list.
function renderLinkouts(empty) {
  const q = state.q.trim();
  const box = $('linkouts');
  box.classList.toggle('prominent', empty);
  const boards = LINKOUTS.boards.map((b) => el('a', {
    href: q ? b.search.replace('{q}', encodeURIComponent(q)) : b.home, target: '_blank', rel: 'noopener', class: 'board', title: b.why,
  }, b.name));
  const statics = LINKOUTS.static.map((s) => el('a', { href: s.url, target: '_blank', rel: 'noopener', title: s.why }, s.name));
  box.replaceChildren(
    empty
      ? el('p', { class: 'lo-head' }, q ? `Try “${q}” on the boards this site can't index:` : 'Try the boards this site can\'t index:')
      : el('span', { class: 'lo-label' }, q ? `Also search for “${q}”: ` : 'Also search: '),
    el('span', { class: 'lo-boards' }, boards.flatMap((a, i) => (i ? [empty ? ' ' : ' · ', a] : [a]))),
    el('p', { class: 'lo-static' }, 'Check by hand (not crawlable): ', statics.flatMap((a, i) => (i ? [', ', a] : [a]))),
  );
}

function update() {
  writeUrl();
  const { results, mode, missing, counts, general, related } = search(engine, state.q, {
    category: state.category || null, field: state.field || null, approach: state.approach || null,
    includeExpired: state.expired, sort: state.sort, today, facetKeys: FIELD_KEYS, regions: state.regions,
  });
  renderCats(counts);
  renderFields(counts);
  renderRegions(counts.regions);
  renderSupLink();
  const n = results.length;
  const what = state.category ? CAT_LABEL[state.category].toLowerCase() + ' ' : '';
  let msg = state.q.trim()
    ? `${n} ${what}position${n === 1 ? '' : 's'} matching “${state.q.trim()}”`
    : `${n} open ${what}position${n === 1 ? '' : 's'}`;
  if (mode === 'any' && !missing.length) msg += '. No posting has every word, so these match some of them';
  if (mode === 'none') msg = related?.results?.length ? `Nothing matches “${state.q.trim()}”. Postings on the broader topic are below` : `Nothing matches “${state.q.trim()}”. Try a broader topic or another spelling`;
  // A word no posting has is dropped from the match: say which, as a search engine does ("Missing: Krylov").
  $('summary').replaceChildren(msg + '.', ...(missing.length
    ? [' ', el('span', { class: 'missing' }, 'Missing: ', ...missing.flatMap((w, i) => [...(i ? [', '] : []), el('s', {}, w)]))]
    : []));
  $('results').replaceChildren(...results.slice(0, state.shown).map(card));
  renderLinkouts(n === 0 && Boolean(state.q.trim()));
  const left = n - state.shown;
  $('more').hidden = left <= 0;
  if (left > 0) $('more').textContent = `Show more (${left} left)`;

  // Related: a member term ("SYK") with almost no postings lists its concept's results in their own section,
  // never mixed into the main results.
  const rl = related?.results ?? [];
  $('related').hidden = !rl.length;
  if (rl.length) {
    const words = related.missing.map((w) => `“${w}”`).join(', ');
    const lead = n === 0 ? `No postings mention ${words}.` : `Only ${n} posting${n === 1 ? '' : 's'} match${n === 1 ? 'es' : ''} ${words}.`;
    $('related-head').textContent = `${lead} Related: ${related.labels.join(', ')} (${rl.length})`;
    $('related-note').textContent = `${words} is part of ${related.labels.join(', ')} in the topic list, so these postings on the broader topic may still fit.`;
    $('related-results').replaceChildren(...rl.slice(0, state.relatedShown).map(card));
    const left = rl.length - state.relatedShown;
    $('related-more').hidden = left <= 0;
    if (left > 0) $('related-more').textContent = `Show more (${left} left)`;
  }

  const g = general?.results ?? [];
  $('general').hidden = !g.length;
  if (g.length) {
    const fields = general.fields.slice(0, 4).join(' / ') + (general.fields.length > 4 ? ' …' : '');
    $('general-head').textContent = `Open calls in ${fields} that don't name a topic (${g.length})`;
    $('general-results').replaceChildren(...g.slice(0, state.generalShown).map(card));
    const gl = g.length - state.generalShown;
    $('general-more').hidden = gl <= 0;
    if (gl > 0) $('general-more').textContent = `Show more (${gl} left)`;
  }
}

let timer;
const debounced = () => { clearTimeout(timer); timer = setTimeout(() => { resetPages(); update(); }, 120); };

// The index comes in two files (search/build-index.mjs): data/index.json, the open postings, answers every default
// search; data/index-pdf.json adds the PDF/OCR terms and the expired and removed postings. The service worker (sw.js)
// answers both from the browser's cache at once and fetches newer copies in the background; data/version.json (never
// cached) says when the latest crawl was, so a cached copy older than that is labelled until the new one arrives.
const fmtTime = (iso) => new Date(iso).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' });
const loaded = { core: null, rest: null, restFailed: false, latest: null };
const getJson = async (url) => {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url} ${r.status}`);
  return { json: await r.json(), cached: r.headers.get('x-aj-cache') === 'hit' };
};

function applyIndex() {
  const { core, rest } = loaded;
  loaded.full = Boolean(rest && rest.built === core.built);
  engine = prepare(loaded.full ? mergePdfIndex(core, rest) : core);
  showNotes();
}

function showNotes() {
  const { core } = loaded;
  const waiting = Boolean(core.pdf) && !loaded.full;
  $('pdfnote').hidden = !waiting || (loaded.restFailed && !state.expired);
  $('pdfnote').textContent = loaded.restFailed ? 'Expired postings could not be loaded.' : state.expired ? 'Loading expired postings and PDF text…' : 'Searching PDF text too…';
  $('updated').textContent = `Data updated ${fmtTime(core.built)}. ${core.n} postings indexed.`;
  // A cached copy older than the latest crawl: say which crawl is shown until the new copy is swapped in.
  const behind = loaded.latest && Date.parse(loaded.latest) > Date.parse(core.built);
  $('datanote').hidden = !behind;
  if (behind) $('datanote').textContent = `Data from ${fmtTime(core.built)}; loading the latest crawl (${fmtTime(loaded.latest)})…`;
  // The index is rebuilt only by a successful crawl, so the latest build time is the last good crawl.
  const last = loaded.latest && Date.parse(loaded.latest) > Date.parse(core.built) ? loaded.latest : core.built;
  const age = (Date.now() - Date.parse(last)) / 3_600_000;
  $('stale').hidden = age <= STALE_HOURS;
  if (age > STALE_HOURS) $('stale').replaceChildren(`The data is ${Math.round(age)} hours old: the scheduled crawl hasn't run since ${fmtTime(last)}. Deadlines and new postings may be out of date. `, el('a', { href: 'status.html' }, 'Source status'));
  update();
}

async function loadRest() {
  try {
    const { json } = await getJson(loaded.core.pdf);
    if (!loaded.rest || Date.parse(json.built) >= Date.parse(loaded.rest.built)) loaded.rest = json;
    loaded.restFailed = false;
  } catch (e) {
    console.warn('Second index file not loaded:', e);
    loaded.restFailed = true;
  }
  applyIndex();
}

// The service worker stored a newer copy of one file: read it (now from the cache) and swap it in.
async function onIndexUpdated(file) {
  try {
    const { json } = await getJson(file);
    const key = file.endsWith('index.json') ? 'core' : 'rest';
    if (loaded[key] && Date.parse(json.built) < Date.parse(loaded[key].built)) return;
    loaded[key] = json;
    if (key === 'core' && json.pdf && loaded.rest?.built !== json.built) await loadRest();
    else applyIndex();
  } catch (e) { console.warn('Index update not applied:', e); }
}

async function init() {
  readUrl();
  const first = await getJson('data/index.json');
  loaded.core = first.json;
  document.documentElement.dataset.indexFrom = first.cached ? 'cache' : 'network';
  navigator.serviceWorker?.addEventListener('message', (e) => { if (e.data?.type === 'index-updated') onIndexUpdated(e.data.file); });
  $('q').addEventListener('input', () => { state.q = $('q').value; debounced(); });
  $('sort').addEventListener('change', () => { state.sort = $('sort').value; update(); });
  $('approach').addEventListener('change', () => { state.approach = $('approach').value; savePrefs(); resetPages(); update(); });
  $('expired').addEventListener('change', () => { state.expired = $('expired').checked; resetPages(); showNotes(); });
  $('more').addEventListener('click', () => { state.shown += PAGE; update(); });
  $('general-more').addEventListener('click', () => { state.generalShown += GENERAL_PAGE; update(); });
  $('related-more').addEventListener('click', () => { state.relatedShown += GENERAL_PAGE; update(); });
  applyIndex();
  // When was the latest crawl? Tiny, never cached; offline it simply stays unknown.
  fetch('data/version.json', { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).then((v) => {
    if (v?.built) { loaded.latest = v.built; showNotes(); }
  }).catch(() => {});
  if (loaded.core.pdf) await loadRest();
  // Register after both files have loaded, so its first fill comes from the HTTP cache, not a second download.
  if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) navigator.serviceWorker.register('sw.js').catch(() => {});
}

init().catch((e) => {
  console.error(e);
  $('summary').textContent = 'The postings index could not be loaded. Please try again later.';
});
