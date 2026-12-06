// "Find a supervisor" (Phase 15): renders supervisors/<concept>.json (built weekly, joined daily with the open
// positions by tools/supervisors.mjs). No API calls: static files only. Phase 17: the approach filter (Theory /
// Experiment / Any), and OpenAlex people in their own collapsed section below the INSPIRE list.
import { REGIONS, REGION_KEYS } from '../search/regions.js';

const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k === 'class') e.className = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else e.setAttribute(k, v);
  }
  for (const k of kids.flat(Infinity)) if (k != null && k !== false) e.append(k);
  return e;
};
const PAGE = 50;
const REPO = 'https://github.com/bhaskarspace/academic-jobs';
const region = (() => { try { return new Intl.DisplayNames(['en'], { type: 'region' }); } catch { return null; } })();
const countryName = (c) => { try { return region?.of(c) ?? c; } catch { return c; } };
const month = (d) => (d ? new Date(`${d.slice(0, 7)}-01T00:00:00Z`).toLocaleString('en-GB', { month: 'short', year: 'numeric', timeZone: 'UTC' }) : '');
const day = (d) => new Date(`${d}T00:00:00Z`).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

// The region choice is shared with the job search (same stored preferences); the URL wins.
const PREFS = 'aj-prefs';
const loadPrefs = () => { try { return JSON.parse(localStorage.getItem(PREFS)) ?? {}; } catch { return {}; } };
const savePrefs = () => { try { localStorage.setItem(PREFS, JSON.stringify({ ...loadPrefs(), regions: state.regions, supApproach: state.ap })); } catch { /* storage blocked */ } };

const APPROACHES = [['', 'Any'], ['theory', 'Theory'], ['experiment', 'Experiment']];
const state = { concept: '', regions: [], openOnly: false, ap: '', shown: PAGE, shownOa: PAGE };
let data = null;
let index = null;

function readUrl() {
  const p = new URLSearchParams(location.search);
  state.concept = p.get('c') ?? '';
  const rg = p.has('rg') ? p.get('rg').split(',') : loadPrefs().regions ?? [];
  state.regions = REGION_KEYS.filter((k) => Array.isArray(rg) && rg.includes(k));
  state.openOnly = p.get('op') === '1';
  const ap = p.has('ap') ? p.get('ap') : loadPrefs().supApproach ?? '';
  state.ap = APPROACHES.some(([k]) => k === ap) ? ap : '';
}
function writeUrl() {
  const p = new URLSearchParams();
  if (state.concept) p.set('c', state.concept);
  if (state.regions.length || loadPrefs().regions?.length) p.set('rg', state.regions.join(','));
  if (state.openOnly) p.set('op', '1');
  if (state.ap) p.set('ap', state.ap);
  history.replaceState(null, '', `?${p}`);
}

const inRegion = (p) => !state.regions.length || (p.rn ?? []).some((k) => state.regions.includes(k));
const hasJobs = (p) => (p.nJobs ?? 0) > 0;
// Any shows everyone, untagged people included; Theory or Experiment only those tagged so (both kinds: under both).
const inApproach = (p) => !state.ap || (p.ap ?? []).includes(state.ap);

function renderApproach(list) {
  const count = (k) => (k ? list.filter((p) => (p.ap ?? []).includes(k)).length : list.length);
  $('approach').replaceChildren(...APPROACHES.map(([k, label]) => el('button', {
    type: 'button', class: 'cat', 'aria-pressed': String(state.ap === k),
    onclick: () => { state.ap = k; savePrefs(); state.shown = state.shownOa = PAGE; render(); },
  }, label, el('span', { class: 'n' }, String(count(k))))));
}

function renderRegions(list) {
  const counts = { all: list.length };
  for (const p of list) for (const k of p.rn ?? []) counts[k] = (counts[k] ?? 0) + 1;
  const toggle = (key) => {
    state.regions = key ? (state.regions.includes(key) ? state.regions.filter((k) => k !== key) : REGION_KEYS.filter((k) => k === key || state.regions.includes(k))) : [];
    savePrefs(); state.shown = PAGE; render();
  };
  $('regions').replaceChildren(
    el('button', { type: 'button', class: 'cat', 'aria-pressed': String(!state.regions.length), onclick: () => toggle('') }, 'All regions', el('span', { class: 'n' }, String(counts.all))),
    ...REGIONS.filter(([k]) => state.regions.includes(k) || counts[k]).map(([k, label]) => el('button', {
      type: 'button', class: `cat${k === 'india' ? ' group' : ''}`, 'aria-pressed': String(state.regions.includes(k)), onclick: () => toggle(k),
    }, label, el('span', { class: 'n' }, String(counts[k] ?? 0)))),
  );
}

function removalUrl(p) {
  const q = new URLSearchParams({ template: 'supervisor-removal.yml', title: `Remove from Find a supervisor: ${p.name}`, id: p.key });
  return `${REPO}/issues/new?${q}`;
}

function person(p) {
  const profile = p.inspire ? `https://inspirehep.net/authors/${p.inspire}` : p.openalex ? `https://openalex.org/${p.openalex}` : null;
  const where = [p.inst, p.country ? countryName(p.country) : null].filter(Boolean).join(' · ');
  const share = el('span', { class: `share ${p.share}`, title: p.share === 'mainly' ? 'At least a third of their recent papers are on this topic' : 'Less than a third of their recent papers are on this topic' }, p.share);
  const jobs = p.nJobs ? el('div', { class: 'jobs-here' },
    el('span', { class: 'lbl' }, `Open position${p.nJobs === 1 ? '' : 's'} here: `),
    p.jobs.map((j, i) => [i ? ' · ' : '', el('a', { href: j.u, rel: 'noopener' }, j.t), j.d ? ` (deadline ${day(j.d)})` : j.roll ? ' (rolling)' : '']),
    p.nJobs > p.jobs.length ? [' · ', el('a', { href: `./?q=${encodeURIComponent(p.inst)}&f=` }, `${p.nJobs - p.jobs.length} more`)] : null) : null;
  return el('li', { class: 'job person' },
    el('h2', {}, profile ? el('a', { href: profile, rel: 'noopener' }, p.name) : p.name,
      p.est ? [' ', el('span', { class: 'badge est', title: 'From OpenAlex, which records no career stage: estimated from their institution and publication record' }, 'estimated')] : null,
      p.norank ? [' ', el('span', { class: 'badge norank', title: 'Their INSPIRE profile gives a current position without a rank, after earlier postdoc positions' }, 'rank not recorded')] : null),
    el('p', { class: 'where' }, where || 'Institution not recorded',
      p.fromPapers ? el('span', { class: 'from-papers', title: 'Their INSPIRE profile gives another current position: this is the affiliation most of their papers on this topic give' }, ' · from recent papers') : null,
      p.ap?.length ? el('span', { class: 'approach', title: 'From their INSPIRE profile\'s arXiv categories, else the wording of their papers on this topic' }, ` · ${p.ap.join(' and ')}`) : null),
    el('p', { class: 'counts' }, `${p.n} of ${p.total} recent papers on this topic · `, share, p.latest ? ` · latest ${month(p.latest)}` : ''),
    el('p', { class: 'links' },
      profile ? el('a', { href: profile, rel: 'noopener' }, p.inspire ? 'INSPIRE profile' : 'OpenAlex profile') : null,
      p.home ? [' · ', el('a', { href: p.home, rel: 'noopener nofollow' }, 'Homepage')] : null,
      p.orcid ? [' · ', el('a', { href: `https://orcid.org/${p.orcid}`, rel: 'noopener' }, 'ORCID')] : null,
      ' · ', el('a', { class: 'removal', href: removalUrl(p), rel: 'noopener' }, 'Request removal')),
    jobs);
}

function render() {
  writeUrl();
  if (!data) return;
  const all = data.people;
  const base = state.openOnly ? all.filter(hasJobs) : all;
  renderRegions(base.filter(inApproach));
  renderApproach(base.filter(inRegion));
  const list = base.filter(inRegion).filter(inApproach);
  // INSPIRE's list, in its own order; OpenAlex people (career stage estimated) below it, collapsed, never mixed in.
  const ins = list.filter((p) => !p.est);
  const oa = list.filter((p) => p.est);
  const anyOa = data.people.some((p) => p.est);
  $('about-est').hidden = !anyOa;
  $('oa').hidden = !anyOa;
  $('summary').textContent = `${ins.length} ${ins.length === 1 ? 'person' : 'people'} publishing on ${data.label}${state.openOnly ? ' at institutions with open positions now' : ''}${anyOa ? `, and ${oa.length} more whose career stage is estimated (below)` : ''}.`;
  $('people').replaceChildren(...ins.slice(0, state.shown).map(person));
  const left = ins.length - state.shown;
  $('more').hidden = left <= 0;
  if (left > 0) $('more').textContent = `Show more (${left} left)`;
  $('oa-n').textContent = String(oa.length);
  $('people-oa').replaceChildren(...oa.slice(0, state.shownOa).map(person));
  const leftOa = oa.length - state.shownOa;
  $('more-oa').hidden = leftOa <= 0;
  if (leftOa > 0) $('more-oa').textContent = `Show more (${leftOa} left)`;
}

async function load() {
  data = null;
  $('people').replaceChildren();
  $('summary').textContent = 'Loading…';
  const r = await fetch(`supervisors/${state.concept}.json`);
  if (!r.ok) throw new Error(`supervisors/${state.concept}.json ${r.status}`);
  data = await r.json();
  $('updated').textContent = `Built ${new Date(data.built).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })} from papers since ${day(data.since)}; open positions as of the latest crawl.`;
  render();
}

async function init() {
  readUrl();
  const r = await fetch('supervisors/index.json');
  index = r.ok ? await r.json() : { concepts: [] };
  const cs = index.concepts.filter((c) => c.n > 0).sort((a, b) => a.label.localeCompare(b.label));
  if (!cs.length) { $('summary').textContent = 'The supervisor lists have not been built yet. Please try again later.'; return; }
  if (!cs.some((c) => c.id === state.concept)) state.concept = cs[0].id;
  $('concept').replaceChildren(...cs.map((c) => el('option', { value: c.id }, `${c.label} (${c.n})`)));
  $('concept').value = state.concept;
  $('openonly').checked = state.openOnly;
  $('concept').addEventListener('change', () => { state.concept = $('concept').value; state.shown = state.shownOa = PAGE; load().catch(fail); });
  $('openonly').addEventListener('change', () => { state.openOnly = $('openonly').checked; state.shown = PAGE; render(); });
  $('more').addEventListener('click', () => { state.shown += PAGE; render(); });
  $('more-oa').addEventListener('click', () => { state.shownOa += PAGE; render(); });
  await load();
}
const fail = (e) => { console.error(e); $('summary').textContent = 'The list could not be loaded. Please try again later.'; };
init().catch(fail);
