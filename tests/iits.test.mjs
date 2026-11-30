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
