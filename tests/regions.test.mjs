// Phase 14: the region filter. Country -> region from config/regions.yaml; INSPIRE's region when there is no country.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { loadYaml } from '../crawler/lib/config.mjs';
import { makeRegionMapper, regionFacet, REGION_KEYS } from '../search/regions.js';
import { buildIndex } from '../search/build-index.mjs';
import { prepare, search } from '../search/query.js';

const { regions } = await loadYaml('config/regions.yaml');
const regionOf = makeRegionMapper(regions);
// Metadata only (title, institution, country, INSPIRE region) of real postings, from the 2026-12-01 snapshot.
const fixture = JSON.parse(await readFile(new URL('./fixtures/regions/postings.json', import.meta.url), 'utf8'));
const byNote = Object.fromEntries(fixture.map((p) => [p.note, p]));

test('config/regions.yaml: the eight regions, no country listed twice except Turkey and India', () => {
  assert.deepEqual(Object.keys(regions).sort(), [...REGION_KEYS].sort());
  const seen = new Map();
  for (const [k, codes] of Object.entries(regions)) for (const c of codes) seen.set(c, [...(seen.get(c) ?? []), k]);
  const twice = [...seen].filter(([, ks]) => ks.length > 1).map(([c, ks]) => `${c}:${ks.sort().join('+')}`).sort();
  assert.deepEqual(twice, ['IN:asia+india', 'TR:europe+middle-east']);
});

test('country to region, as INSPIRE groups them', () => {
  const want = {
    'IL, INSPIRE': ['middle-east'], RU: ['europe'], TR: ['europe', 'middle-east'], IN: ['asia', 'india'], US: ['north-america'],
    LB: ['middle-east'], MX: ['north-america'],
  };
  for (const [note, keys] of Object.entries(want)) assert.deepEqual(regionOf(byNote[note]), keys, note);
});

test('no country: INSPIRE\'s region is used as given (one or several); neither: no region at all', () => {
  assert.deepEqual(regionOf(byNote['region only']), ['middle-east'], 'Ariel U.');
  assert.deepEqual(regionOf(byNote['regions only, several']), ['europe'], 'Cyprus and others');
  assert.deepEqual(regionOf({ country: null, region: 'Europe, Asia' }), ['asia', 'europe']);
  assert.deepEqual(regionOf(byNote.VarLoc), [], 'AJO "VarLoc" (various locations) is not a country');
  assert.deepEqual(regionOf({ country: 'IL', region: 'Europe' }), ['middle-east'], 'the country wins over the region');
});

test('search: several regions match any of them; India alone gives only Indian postings; counts per region', () => {
  const postings = fixture.map((p, i) => ({
    id: `r${i}`, url: `https://x/${i}`, sources: [{ source: p.source, name: p.source, url: `https://x/${i}`, sourceId: `s:${i}` }],
    title: `Postdoc: ${p.title}`, institution: p.institution, country: p.country, region: p.region, body: '', snippet: '',
    categories: [{ category: 'postdoc', confidence: 'high' }], fields: ['physics'], firstSeen: '2026-11-30T00:00:00Z',
  }));
  const idx = buildIndex(postings, { regions, built: '2026-12-01T00:00:00Z' });
  const engine = prepare(JSON.parse(JSON.stringify(idx)));
  const today = '2026-12-01';
  const ids = (rg) => search(engine, 'postdoc', { today, regions: rg }).results.map((r) => fixture[Number(r.doc.id.slice(1))].note).sort();
  assert.deepEqual(ids(['india']), ['IN']);
  assert.deepEqual(ids(['middle-east']), ['IL, INSPIRE', 'LB', 'TR', 'region only']);
  assert.deepEqual(ids(['europe', 'india']), ['IN', 'RU', 'TR', 'regions only, several']);
  assert.equal(ids([]).length, fixture.length, 'All regions: every posting, including the one with no region');
  const { counts } = search(engine, 'postdoc', { today, regions: ['india'] });
  assert.equal(counts.regions.all, fixture.length);
  assert.equal(counts.regions['north-america'], 2);
  assert.equal(counts.all, 1, 'the other facets count within the chosen regions');
  assert.ok(regionFacet({ rn: ['asia', 'india'] }, ['asia']) && !regionFacet({}, ['asia']) && regionFacet({}, []));
});
