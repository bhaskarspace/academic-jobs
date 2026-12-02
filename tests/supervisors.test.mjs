// Phase 15, "Find a supervisor": matching, counting, the career filters, OpenAlex's key handling, the daily join.
// Fixtures are real API responses (INSPIRE and OpenAlex metadata are CC0), fetched with `fields=`/`select=` that leave
// out email addresses; abstracts trimmed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, mkdtemp, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { inspect } from 'node:util';
import { loadYaml } from '../crawler/lib/config.mjs';
import { buildVariants } from '../search/tokenize.js';
import * as A from '../crawler/supervisors/aggregate.mjs';
import { paperOf as inspirePaper, authorOf, months } from '../crawler/supervisors/inspire.mjs';
import { paperOf as oaPaper, abstractText, redact, OpenAlex, worksFilter } from '../crawler/supervisors/openalex.mjs';
import { shipConcept, makeInstitutionMatch, staleOverrides } from '../tools/supervisors.mjs';
import { supervisorLeaks } from '../tools/check-emails.mjs';

const fx = async (f) => JSON.parse(await readFile(new URL(`./fixtures/supervisors/${f}`, import.meta.url), 'utf8'));
const c = await loadYaml('concepts/physics.yaml');
const matcher = A.makeConceptMatcher(c.concepts, buildVariants(c.variants ?? []));
const NOW = new Date('2026-12-01T00:00:00Z');

test('INSPIRE papers: reduced to id, date, categories, author ids; many-body localization papers match "localization"', async () => {
  const lit = await fx('inspire-literature.json');
  const papers = lit.hits.hits.map(inspirePaper);
  assert.equal(papers.length, 3);
  for (const p of papers) {
    assert.match(p.id, /^inspire:\d+$/);
    assert.ok(p.authors.every((a) => /^\d+$/.test(a)));
    assert.ok(matcher.match(p).includes('localization'), p.text.slice(0, 80));
    assert.ok(!matcher.match(p).includes('holography'));
  }
});

test('category gate: the "physics" group is not an arXiv category (no superconducting cavities under superconductivity)', () => {
  const paper = (cats) => ({ text: 'Superconducting radio-frequency cavities with high quality factor.', cats, primary: cats[0] });
  assert.deepEqual(matcher.match(paper(['physics.acc-ph'])).filter((x) => x === 'superconductivity'), []);
  assert.deepEqual(matcher.match(paper(['cond-mat.supr-con'])).filter((x) => x === 'superconductivity'), ['superconductivity']);
  // Primary category only: a cross-list to cond-mat does not make an astro-ph paper a localization paper.
  const loc = (cats) => matcher.match({ text: 'Anderson localization of waves in a disordered medium.', cats, primary: cats[0] }).includes('localization');
  assert.equal(loc(['astro-ph.GA', 'cond-mat.dis-nn']), false);
  assert.equal(loc(['cond-mat.dis-nn', 'astro-ph.GA']), true);
  assert.equal(inspirePaper({ metadata: { control_number: 1, arxiv_eprints: [{ categories: ['gr-qc', 'astro-ph.CO'] }] } }).primary, 'gr-qc');
  assert.ok(A.categoriesPass(['hep-th'], ['hep-th']) && !A.categoriesPass(['hep-ph'], ['hep-th']) && A.categoriesPass(['cond-mat.str-el'], ['cond-mat']));
});

test('a one-word query matches its own form, plurals and curated variants, not what Porter stemming alone joins', () => {
  const m = (text, primary = 'cond-mat.dis-nn') => matcher.match({ text, primary });
  assert.ok(m('Many-body localization in disordered spin chains').includes('localization'));
  assert.ok(m('Anderson localisation of light').includes('localization'));
  for (const t of ['Local quench dynamics in a CFT', 'Locality and operator growth', 'Localized states at an edge']) assert.ok(!m(t).includes('localization'), t);
  assert.ok(m('Holographic duals of strange metals', 'hep-th').includes('holography'), 'curated variant holography/holographic');
  assert.ok(m('Signatures of quantum chaos in spectra', 'quant-ph').includes('chaos'));
});

test('counting: topic papers and every recent paper per author; listed from 2; "mainly" from one third; order ignores citations', () => {
  const papers = [
    { id: 1, date: '2026-05-01', authors: ['a', 'b'], concepts: ['chaos'] },
    { id: 2, date: '2025-01-01', authors: ['a'], concepts: ['chaos'] },
    { id: 3, date: '2026-11-01', authors: ['b', 'c'], concepts: ['chaos'] },
    { id: 4, date: '2024-01-01', authors: ['b'], concepts: [] },
    { id: 5, date: '2024-01-01', authors: ['b'], concepts: [] },
    { id: 6, date: '2024-02-01', authors: ['b'], concepts: [] },
    { id: 7, date: '2024-03-01', authors: ['b'], concepts: [] },
  ];
  const topic = A.countTopic(papers, 'chaos');
  const all = A.countAll(papers);
  assert.deepEqual([topic.get('a'), topic.get('b'), topic.get('c')], [{ n: 2, latest: '2026-05-01' }, { n: 2, latest: '2026-11-01' }, { n: 1, latest: '2026-11-01' }]);
  assert.deepEqual([all.get('a'), all.get('b')], [2, 6]);
  assert.equal(A.share(2, 2), 'mainly');
  assert.equal(A.share(2, 6), 'mainly', 'exactly one third');
  assert.equal(A.share(2, 7), 'partly');
  const listed = [...topic].filter(([, e]) => e.n >= A.MIN_TOPIC).map(([k, e]) => ({ name: k, ...e, citations: k === 'a' ? 9999 : 0 }));
  assert.deepEqual(listed.sort(A.byTopicThenRecency).map((p) => p.name), ['b', 'a'], 'same count: the more recent first, whatever the citations');
});

test('INSPIRE author records: current positions, homepage, ORCID; never an email; career filter', async () => {
  const recs = (await fx('inspire-authors.json')).hits.hits.map((h) => authorOf(h.metadata, NOW));
  assert.ok(!JSON.stringify(recs).includes('@'));
  assert.ok(recs.every((r) => r.name && Array.isArray(r.positions)));
  const pos = (rank, current = true) => ({ positions: [{ rank, current, institution: 'X', inst: '1' }] });
  assert.equal(A.keptPosition(pos('SENIOR'))?.rank, 'SENIOR');
  assert.equal(A.keptPosition(pos('JUNIOR'))?.rank, 'JUNIOR');
  assert.equal(A.keptPosition(pos('STAFF'))?.rank, 'STAFF');
  assert.equal(A.keptPosition(pos('POSTDOC')), null);
  assert.equal(A.keptPosition(pos('SENIOR', false)), null, 'a past position does not count');
  assert.ok(A.knownNotFaculty(pos('POSTDOC')) && !A.knownNotFaculty(pos(undefined)) && !A.knownNotFaculty(pos('SENIOR')));
  const r = authorOf({ control_number: 1, name: { value: 'Doe, Jane' }, positions: [], urls: [{ value: 'mailto:someone@example.org' }, { value: 'https://example.org/~jd' }], ids: [{ schema: 'ORCID', value: '0000-0001-2345-6789' }] }, NOW);
  assert.deepEqual([r.name, r.urls, r.orcid], ['Jane Doe', ['https://example.org/~jd'], '0000-0001-2345-6789']);
  assert.equal(A.safeUrl('mailto:someone@example.org'), null);
});

test('OpenAlex works: subfield as the field, abstract rebuilt from the inverted index, matched like INSPIRE', async () => {
  const works = (await fx('openalex-works.json')).results.map(oaPaper);
  assert.deepEqual(works.map((w) => w.cats), [['cond-mat'], ['cond-mat']]);
  // The review says "localization"; the second paper only "localized", which counts only under the concept's own
  // terms, not its query words (the supervisor lists use the query words: see the one-word-form test).
  assert.deepEqual(works.map((w) => matcher.match(w).includes('localization')), [true, false]);
  assert.equal(abstractText({ chaos: [1], quantum: [0] }), 'quantum chaos');
  assert.match(worksFilter({ since: '2021-12-01', words: ['quantum chaos', 'chaotic'] }), /authors_count:<11.*subfield\.id:2610\|3104.*title_and_abstract\.search:quantum chaos\|chaotic/);
});

test('OpenAlex "estimated faculty": university or facility, first paper 8+ years ago, 5+ papers in 5 years', async () => {
  const by = Object.fromEntries((await fx('openalex-authors.json')).results.map((a) => [a.display_name, A.estimatedFaculty(a, NOW)]));
  assert.deepEqual(by, { 'Jakub Zakrzewski': true, 'Piotr Sierant': true, 'Pedro R. Nicácio Falcão': false });
  assert.equal(A.estimatedFaculty({ last_known_institutions: [{ type: 'company' }], counts_by_year: [{ year: 2010, works_count: 5 }, { year: 2025, works_count: 9 }] }, NOW), false);
});

test('the OpenAlex key: sent to the API, never in logs, errors, JSON or inspect output', async () => {
  const KEY = 'test-key-0123456789abcdef';
  const sent = [], logged = [];
  const fake = async (url) => { sent.push(url); return { ok: false, status: 403, json: async () => ({}) }; };
  const oa = new OpenAlex({ key: KEY, log: (m) => logged.push(m), gapMs: 0, fetchImpl: fake });
  await assert.rejects(oa.get('/works', { filter: 'x' }), (e) => !e.message.includes(KEY) && /api_key=\*\*\*|403/.test(e.message));
  assert.ok(sent[0].includes(`api_key=${KEY}`), 'the request itself carries it');
  oa.log(`GET https://api.openalex.org/works?filter=x&api_key=${KEY}`);
  assert.ok(logged.every((m) => !m.includes(KEY)), logged.join('\n'));
  assert.ok(!JSON.stringify(oa).includes(KEY) && !inspect(oa).includes(KEY));
  assert.equal(redact(`?api_key=${KEY}&x=1`, KEY), '?api_key=***&x=1');
  assert.throws(() => new OpenAlex({ key: '' }), /not set/);
});

test('months: calendar windows covering five years', () => {
  const m = months('2021-12-01', '2026-12-02');
  assert.equal(m.length, 61);
  assert.deepEqual(m[0], ['2021-12-01', '2022-01-01']);
  assert.deepEqual(m.at(-1), ['2026-12-01', '2027-01-01']);
});

test('daily join: exclude list, OpenAlex only where shipped, regions, open positions at the institution', async () => {
  const { regions } = await loadYaml('config/regions.yaml');
  const { aliases } = await loadYaml('config/institutions.yaml');
  const raw = {
    id: 'chaos', label: 'quantum chaos', built: '2026-11-29T01:20:00Z', since: '2021-11-29', openalexShipped: false,
    people: [
      { key: 'inspire:1', src: 'inspire', name: 'A', inst: 'University of Oxford', country: 'GB', n: 5, total: 14, share: 'mainly', inspire: '1' },
      { key: 'inspire:2', src: 'inspire', name: 'B', inst: 'Tata Institute of Fundamental Research', country: 'IN', n: 3, total: 30, share: 'partly', inspire: '2' },
      { key: 'inspire:3', src: 'inspire', name: 'C', inst: 'Nowhere U.', country: 'US', n: 2, total: 2, share: 'mainly', inspire: '3' },
      { key: 'openalex:A9', src: 'openalex', est: true, name: 'D', inst: 'Jagiellonian University', country: 'PL', n: 4, total: 40, share: 'partly', openalex: 'A9' },
    ],
  };
  const docs = [
    { t: 'Postdoc in theoretical physics', u: 'https://x/1', i: 'U. Oxford (main)', d: '2027-01-10' },
    { t: 'Old Oxford post', u: 'https://x/2', i: 'University of Oxford', d: '2026-01-10' },
    { t: 'Reader', u: 'https://x/3', i: 'Tata Institute of Fundamental Research, Mumbai', roll: 1 },
    { t: 'Elsewhere', u: 'https://x/4', i: 'Max Planck Institute for Physics', d: '2027-02-01' },
  ];
  const out = shipConcept(raw, { docs, built: '2026-12-01T00:43:00Z', exclude: ['inspire:3'], regions, aliases });
  assert.deepEqual(out.people.map((p) => p.name), ['A', 'B'], 'C excluded; D (OpenAlex) not shipped for this concept');
  assert.deepEqual(out.people[0].jobs.map((j) => j.u), ['https://x/1'], 'Oxford: the open post only, via the alias table');
  assert.deepEqual(out.people[1].jobs.map((j) => j.u), ['https://x/3']);
  assert.deepEqual(out.people.map((p) => p.rn), [['europe'], ['asia', 'india']]);
  const shipped = shipConcept({ ...raw, openalexShipped: true }, { docs, built: '2026-12-01T00:43:00Z', regions, aliases });
  assert.ok(shipped.people.some((p) => p.est && p.name === 'D'));
  const off = shipConcept({ ...raw, openalexShipped: true }, { docs, built: '2026-12-01T00:43:00Z', regions, aliases, openalex: false });
  assert.ok(!off.people.some((p) => p.src === 'openalex') && !off.openalexShipped, 'openalex.ship: false wins over a passed check');
  const im = makeInstitutionMatch(aliases);
  assert.equal(im.same(im.sig('Max Planck Institute for Physics'), im.sig('Max Planck Institute for Plasma Physics, Garching')), false, 'another institute of the same society');
  assert.equal(im.same(im.sig('University of Oxford'), im.sig('Oxford Brookes University')), false);
  assert.equal(im.same(im.sig('Harvard U.'), im.sig('Harvard University, Department of Physics')), true);
});

test('check-emails --supervisors: any "@", or the key, in any output file fails', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'sup-'));
  await mkdir(path.join(dir, 'out'));
  await writeFile(path.join(dir, 'out', 'ok.json'), JSON.stringify({ people: [{ name: 'A', home: 'https://example.org/~a' }] }));
  assert.deepEqual(await supervisorLeaks(dir, { key: 'secret-key-123456' }), []);
  await writeFile(path.join(dir, 'out', 'bad.json'), '{"x":"someone@example.org"}');
  await writeFile(path.join(dir, 'out', 'key.json'), '{"u":"https://api.openalex.org/works?api_key=secret-key-123456"}');
  const leaks = await supervisorLeaks(dir, { key: 'secret-key-123456' });
  assert.equal(leaks.length, 2, leaks.join('\n'));
  // An open position joined from the jobs index: a title with "@" is not an address; an address is.
  await writeFile(path.join(dir, 'out', 'bad.json'), JSON.stringify({ people: [{ name: 'A', jobs: [{ t: '@NDB Hub Postdoctoral Fellow', u: 'https://x/1' }] }] }));
  await writeFile(path.join(dir, 'out', 'key.json'), '{}');
  assert.deepEqual(await supervisorLeaks(dir, { key: 'secret-key-123456' }), []);
  await writeFile(path.join(dir, 'out', 'bad.json'), JSON.stringify({ people: [{ name: 'A', jobs: [{ t: 'Write to someone@example.org', u: 'https://x/1' }] }] }));
  assert.equal((await supervisorLeaks(dir)).length, 1);
});

test('a position typed in without an institution record: the ICN, else only the country of a free-text match', async () => {
  const { institutionsByName } = await import('../crawler/supervisors/inspire.mjs');
  const asked = [];
  const http = { json: async (url) => {
    const q = decodeURIComponent(new URL(url).searchParams.get('q'));
    asked.push(q);
    const hit = (m) => ({ data: { hits: { hits: m ? [{ metadata: m }] : [] } } });
    if (q === 'legacy_ICN:"Princeton U."') return hit({ institution_hierarchy: [{ name: 'Department of Physics' }, { name: 'Princeton University' }], addresses: [{ country_code: 'US' }] });
    if (q === 'Niels Bohr Institute') return hit({ institution_hierarchy: [{ name: 'Niels Bohr Institute' }], addresses: [{ country_code: 'DK' }] });
    return hit(null);
  } };
  const m = {};
  const cache = { get: async (k) => m[k], set: async (k, v) => { m[k] = v; } };
  const out = await institutionsByName(http, ['Princeton U.', 'Niels Bohr Institute', 'Nowhere'], cache);
  assert.deepEqual(out.get('Princeton U.'), { name: 'Princeton University, Department of Physics', country: 'US' });
  assert.deepEqual(out.get('Niels Bohr Institute'), { name: 'Niels Bohr Institute', country: 'DK' });
  assert.deepEqual(out.get('Nowhere'), { name: 'Nowhere', country: null });
  const n = asked.length;
  await institutionsByName(http, ['Princeton U.'], cache);
  assert.equal(asked.length, n, 'cached');
});

test('per-concept overrides: hidden from that concept only; logged once the INSPIRE record changes', () => {
  const person = { key: 'inspire:1067459', src: 'inspire', inspire: '1067459', name: 'S. B.', inst: 'X', n: 9, total: 30, share: 'partly' };
  const other = { key: 'inspire:2', src: 'inspire', inspire: '2', name: 'Other', inst: 'Y', n: 3, total: 9, share: 'mainly' };
  const overrides = [{ inspire: 1067459, concept: 'localization', reason: 'mixed record', papers: 9 }];
  const ship = (id) => shipConcept({ id, label: id, built: 'x', people: [person, other] }, { docs: [], built: '2026-12-02T00:00:00Z', overrides });
  assert.deepEqual(ship('localization').people.map((p) => p.name), ['Other']);
  assert.deepEqual(ship('chaos').people.map((p) => p.name), ['S. B.', 'Other'], 'other concepts keep him');
  assert.ok(!JSON.stringify(ship('localization')).includes('mixed record'), 'the reason is never shipped');
  const raws = (people) => ({ localization: { id: 'localization', people } });
  assert.deepEqual(staleOverrides(overrides, raws([person, other])), [], 'unchanged: quiet');
  assert.match(staleOverrides(overrides, raws([{ ...person, n: 7 }]))[0], /9 topic papers when added, 7 now/);
  assert.match(staleOverrides(overrides, raws([other]))[0], /no longer in the weekly data/);
  assert.match(staleOverrides([{ ...overrides[0], concept: 'localisaton' }], raws([person]))[0], /no weekly data for concept/);
});

test('scrubAt: nothing with an "@" is written to the data branch, as a value or a key', () => {
  const { value, dropped } = A.scrubAt({
    '123': { name: 'A', positions: [{ rank: 'SENIOR', institution: 'Hong Kong U.someone@example.org', inst: null }] },
    'inspire-inst-name:X U.someone@example.org': { name: 'X', country: null },
    A9: { name: 'email: someone@example.org', orcid: null },
    list: ['ok', 'a@b.c'],
  });
  assert.equal(dropped, 4);
  assert.ok(!JSON.stringify(value).includes('@'));
  assert.deepEqual(value['123'].positions[0], { rank: 'SENIOR', inst: null });
  assert.deepEqual(value.A9, { orcid: null });
  assert.deepEqual(value.list, ['ok']);
});
