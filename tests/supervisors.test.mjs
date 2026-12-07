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
import { paperOf as inspirePaper, authorOf, months, recentOf, institutionOf } from '../crawler/supervisors/inspire.mjs';
import { makeSameInstitute, makeAffiliationRank, displayInstitution } from '../crawler/supervisors/institutes.mjs';
import { paperOf as oaPaper, abstractText, redact, OpenAlex, worksFilter } from '../crawler/supervisors/openalex.mjs';
import { shipConcept, makeInstitutionMatch, staleOverrides, topicJob, topicFields } from '../tools/supervisors.mjs';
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
  assert.deepEqual([topic.get('a'), topic.get('b'), topic.get('c')].map(({ n, latest }) => ({ n, latest })), [{ n: 2, latest: '2026-05-01' }, { n: 2, latest: '2026-11-01' }, { n: 1, latest: '2026-11-01' }]);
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
  assert.match(worksFilter({ since: '2021-12-01', words: ['quantum chaos', 'chaotic'] }), /authors_count:<11.*title_and_abstract\.search:quantum chaos\|chaotic.*subfield\.id:2610\|3104\|3109/);
});

test('OpenAlex author signals: institution type, works in 5 years, first year with works', async () => {
  const by = Object.fromEntries((await fx('openalex-authors.json')).results.map((a) => [a.display_name, A.openalexSignals(a, NOW)]));
  assert.equal(by['Jakub Zakrzewski'].instType, 'education');
  assert.ok(by['Jakub Zakrzewski'].recent >= 5);
  // A company is never a faculty institution; a first paper 10+ years ago, from the yearly counts or (a record giving
  // only recent years) works beyond them.
  const e = { n: 4, lead: 2 };
  assert.deepEqual(A.strictFaculty({ instType: 'company', recent: 9, first: 2010 }, e, { now: NOW }).fails, ['institution']);
  assert.deepEqual(A.strictFaculty({ instType: 'education', recent: 9, first: 2019, works: 20, inWindow: 20 }, e, { now: NOW }).fails, ['first-paper']);
  assert.deepEqual(A.strictFaculty({ instType: 'education', recent: 9, first: 2017, works: 80, inWindow: 40 }, e, { now: NOW }).fails, []);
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
    { t: 'Postdoc in theoretical physics', u: 'https://x/1', i: 'U. Oxford (main)', d: '2027-01-10', cat: ['pd:h'], f: ['hep-th', 'physics'] },
    { t: 'Old Oxford post', u: 'https://x/2', i: 'University of Oxford', d: '2026-01-10', cat: ['pd:h'], f: ['hep-th'] },
    { t: 'Reader', u: 'https://x/3', i: 'Tata Institute of Fundamental Research, Mumbai', roll: 1, cat: ['fac:h'], f: ['physics'] },
    { t: 'Elsewhere', u: 'https://x/4', i: 'Max Planck Institute for Physics', d: '2027-02-01', cat: ['pd:h'], f: ['hep-th'] },
  ];
  const out = shipConcept(raw, { docs, built: '2026-12-01T00:43:00Z', exclude: ['inspire:3'], regions, aliases, topics: topicFields(c.concepts) });
  assert.deepEqual(out.people.map((p) => p.name), ['A', 'B'], 'C excluded; D (OpenAlex) not shipped for this concept');
  assert.deepEqual(out.people[0].jobs.map((j) => j.u), ['https://x/1'], 'Oxford: the open post only, via the alias table');
  assert.deepEqual(out.people[1].jobs.map((j) => j.u), ['https://x/3']);
  assert.deepEqual(out.people.map((p) => p.rn), [['europe'], ['asia', 'india']]);
  // Phase 17: OpenAlex people only for a concept in openalex.ship (its hand-checked precision reached 0.8).
  const shipped = shipConcept(raw, { docs, built: '2026-12-01T00:43:00Z', regions, aliases, openalex: ['chaos'] });
  assert.ok(shipped.people.some((p) => p.est && p.name === 'D') && shipped.openalexShipped);
  const off = shipConcept({ ...raw, openalexShipped: true }, { docs, built: '2026-12-01T00:43:00Z', regions, aliases, openalex: ['cold-atoms'] });
  assert.ok(!off.people.some((p) => p.src === 'openalex') && !off.openalexShipped, 'not in openalex.ship: no OpenAlex people, whatever the weekly data says');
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
    if (q === 'legacy_ICN:"Princeton U."') return hit({ institution_hierarchy: [{ name: 'Department of Physics' }, { name: 'Princeton University' }], institution_type: ['University'], addresses: [{ country_code: 'US', cities: ['Princeton'] }] });
    if (q === 'Niels Bohr Institute') return hit({ institution_hierarchy: [{ name: 'Niels Bohr Institute' }], addresses: [{ country_code: 'DK' }] });
    return hit(null);
  } };
  const m = {};
  const cache = { get: async (k) => m[k], set: async (k, v) => { m[k] = v; } };
  const out = await institutionsByName(http, ['Princeton U.', 'Niels Bohr Institute', 'Nowhere'], cache);
  assert.deepEqual(out.get('Princeton U.'), { name: 'Princeton University, Department of Physics', country: 'US', type: 'University', city: 'Princeton' });
  // A free-text hit gives the country only: its type may be another institution's.
  assert.deepEqual(out.get('Niels Bohr Institute'), { name: 'Niels Bohr Institute', country: 'DK', type: null });
  assert.deepEqual(out.get('Nowhere'), { name: 'Nowhere', country: null, type: null });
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

// ---- Phase 16: supervisor list accuracy. Real INSPIRE author records (CC0) and real postings from the jobs index. ----
const p16 = async () => Object.fromEntries((await fx('inspire-authors-phase16.json')).hits.hits.map((h) => [String(h.metadata.control_number), authorOf(h.metadata, NOW)]));

test('Phase 16 rule 1: the profile subject check drops astro-ph-only records from physics topics (Wang, Tang, Basu)', async () => {
  const r = await p16();
  const gate = (id) => matcher.fields[id];
  assert.deepEqual(r['1046256'].cats, ['astro-ph'], 'Jing-Xiu Wang');
  assert.equal(A.profilePass(r['1046256'].cats, gate('chaos')), false, 'Wang is not listed under quantum chaos');
  assert.equal(A.profilePass(r['1257693'].cats, gate('localization')), false, 'Tang is not listed under localization');
  assert.equal(A.profilePass(r['1067459'].cats, gate('localization')), false, 'Basu: the override is no longer needed');
  assert.equal(A.profilePass(r['1078082'].cats, gate('localization')), true, 'Mahapatra lists cond-mat');
  assert.equal(A.profilePass(r['1078082'].cats, gate('holography')), true, 'and hep-th');
  // A record listing no categories passes; a subcategory matches its archive either way round.
  assert.ok(A.profilePass([], gate('chaos')) && A.profilePass(undefined, gate('chaos')));
  assert.ok(A.profilePass(['cond-mat'], ['cond-mat.dis-nn']) && A.profilePass(['cond-mat.dis-nn'], ['cond-mat']));
  assert.ok(!A.profilePass(['math'], ['math-ph']), '"math" is not "math-ph"');
  // The concept file's fields, not the stricter paper gate: real records from the branch run (2026-12-02).
  assert.ok(A.profilePass(['hep-th'], gate('localization')), 'Subir Sachdev (990796) lists hep-th only');
  assert.ok(A.profilePass(['physics'], gate('chaos')), 'Curt von Keyserlingk (1258760) lists "physics" only');
  assert.ok(!A.profilePass(['nucl-th'], gate('chaos')), 'Antonio Garcia-Garcia (1039177) lists nucl-th only: dropped (reported)');
  // The override file no longer names Basu.
  const sup = await loadYaml('config/supervisors.yaml');
  assert.ok(!(sup.overrides ?? []).some((o) => String(o.inspire) === '1067459'));
});

test('Phase 16 rule 2: a current PHD, MASTER or UNDERGRADUATE position rules a person out, even beside a current JUNIOR one (Tang)', async () => {
  const r = await p16();
  assert.deepEqual(r['1257693'].positions.map((p) => p.rank).sort(), ['JUNIOR', 'PHD']);
  assert.equal(A.currentStudent(r['1257693']), true);
  assert.equal(A.keptPosition(r['1257693']), null);
  assert.equal(A.listedPosition(r['1257693']), null);
  for (const rank of ['PHD', 'MASTER', 'UNDERGRADUATE']) {
    const rec = { positions: [{ rank: 'SENIOR', current: true }, { rank, current: true }] };
    assert.equal(A.listedPosition(rec), null, rank);
    assert.ok(A.knownNotFaculty(rec), `${rank}: OpenAlex does not list them either`);
  }
  // A past student position does not count (authorOf keeps only its rank, as past).
  assert.equal(A.listedPosition(r['1046256'])?.pos.rank, 'SENIOR', 'Wang\'s PhD and undergraduate positions are past');
});

test('Phase 16 rule 3: a current position with no rank is listed as "rank not recorded" after an earlier POSTDOC (Mahapatra)', async () => {
  const r = await p16();
  const m = r['1078082'];
  assert.deepEqual(m.positions.map((p) => [p.rank, p.institution]), [[null, 'Rourkela, NIT']]);
  assert.deepEqual(m.past.sort(), ['PHD', 'POSTDOC']);
  assert.equal(A.keptPosition(m), null, 'no kept rank');
  const l = A.listedPosition(m);
  assert.equal(l.norank, true);
  assert.equal(l.pos.institution, 'Rourkela, NIT');
  // Not listed: no earlier postdoc; a current postdoc or student position; Basu's unranked past positions don't matter
  // (he has a current SENIOR one).
  assert.equal(A.listedPosition({ positions: [{ rank: null, current: true }], past: ['PHD'] }), null);
  assert.equal(A.listedPosition({ positions: [{ rank: null, current: true }, { rank: 'POSTDOC', current: true }], past: ['POSTDOC'] }), null);
  assert.equal(A.listedPosition({ positions: [{ rank: null, current: true }, { rank: 'PHD', current: true }], past: ['POSTDOC'] }), null);
  assert.deepEqual(A.listedPosition(r['1067459']), { pos: r['1067459'].positions[0], norank: false });
  // The page marks it.
  const js = await readFile(new URL('../site/supervisors.js', import.meta.url), 'utf8');
  assert.match(js, /p\.norank \?[^\n]*'rank not recorded'/);
});

test('Phase 16 rule 4: more than 150 recent papers (<= 10 authors) is a likely merged record, for review only', async () => {
  const authors = await p16();
  // Wang had 402 recent papers in the first full read (2026-12-02); Mahapatra and Basu, ordinary counts.
  const totals = new Map([['1046256', 402], ['1078082', 40], ['1067459', 151], ['1257693', 300]]);
  const topics = { chaos: new Map([['1046256', { n: 14 }], ['1078082', { n: 2 }]]), localization: new Map([['1067459', { n: 9 }], ['1257693', { n: 7 }]]) };
  const list = A.reviewList({ authors, totals, topics, fields: matcher.fields });
  assert.deepEqual(list.map((x) => [x.inspire, x.total, x.concepts, x.removedByProfile]), [
    ['1046256', 402, ['chaos'], ['chaos']], // Wang: in the review file; the list drops him through rule 1 only
    ['1067459', 151, ['localization'], ['localization']],
  ], 'Tang (300) is a current student: never listed, so not for review; 150 or fewer: not for review');
  // Report only: a merged-looking record whose profile passes stays listed (the review file removes nobody).
  const big = { ...authors['1078082'] };
  const l2 = A.reviewList({ authors: { 1078082: big }, totals: new Map([['1078082', 200]]), topics: { localization: new Map([['1078082', { n: 3 }]]) }, fields: matcher.fields });
  assert.deepEqual(l2[0].removedByProfile, []);
  const src = await readFile(new URL('../crawler/supervisors/run.mjs', import.meta.url), 'utf8');
  assert.match(src, /writeJson\('out\/review\.json'/);
  assert.doesNotMatch(src, /review[^\n]*\.filter\([^\n]*people/, 'the review list never filters the people lists');
});

test('Phase 16 rule 5: open positions only at the person\'s own institute, PhD/postdoc/faculty/fellowship, in the topic\'s fields', async () => {
  const docs = await fx('jobs-phase16.json');
  const sup = await loadYaml('config/supervisors.yaml');
  const topics = topicFields(c.concepts, sup.concepts);
  const aliases = (await loadYaml('config/institutions.yaml')).aliases;
  const ship = (id, people) => shipConcept({ id, label: id, built: 'x', people }, { docs, built: '2026-12-02T00:00:00Z', aliases, umbrellas: sup.umbrellas, topics }).people;
  const titles = (p) => (p.jobs ?? []).map((j) => j.t);
  const P = (name, inst, country) => ({ key: `inspire:${name}`, src: 'inspire', name, inst, country, n: 2, total: 4, share: 'mainly' });
  // Brandeis (Swingle, quantum chaos): no History chair, no leave fellowship, no engineering or computer science posts.
  const [swingle] = ship('chaos', [P('Swingle', 'Brandeis University, Department of Physics', 'US')]);
  assert.deepEqual(titles(swingle), []);
  // SINP (Kundu): administrative and technical posts are not shown.
  const [kundu] = ship('holography', [P('Kundu', 'Saha Institute of Nuclear Physics', 'IN')]);
  assert.deepEqual(titles(kundu), []);
  // CAS: an IHEP person sees IHEP posts only, never ITP's or Purple Mountain's (the umbrella body).
  const [ihep] = ship('chaos', [P('Zheng', 'Chinese Academy of Sciences, Institute of High Energy Physics', 'CN')]);
  assert.ok(ihep.nJobs > 0);
  assert.ok(titles(ihep).includes('Postdoctoral Position in Theoretical Physics'));
  const all = docs.filter((d) => topicJob(d, topics.chaos)).filter((d) => !/High Energy/.test(d.i));
  assert.ok(all.length > 0 && !titles(ihep).some((t) => all.some((d) => d.t === t)), 'no ITP or Purple Mountain post');
  assert.ok(!titles(ihep).includes('Postdoctoral Position in Atmospheric Neutrinos and Cosmic Rays'), 'hep-ex/nucl-ex only: not a quantum chaos field');
  const [itp] = ship('chaos', [P('Li', 'Chinese Academy of Sciences, Institute of Theoretical Physics', 'CN')]);
  assert.ok(titles(itp).length && (itp.jobs ?? []).every((j) => docs.find((d) => d.u === j.u).i.includes('Theoretical Physics')));
  // Same institute name in another country: IHEP Protvino is not IHEP Beijing.
  const [protvino] = ship('chaos', [P('Denisov', 'Institute of High Energy Physics', 'RU')]);
  assert.deepEqual(titles(protvino), []);
  // "University of California" with no campus is an umbrella: nothing.
  const [uc] = ship('chaos', [P('Altman', 'University of California, Department of Physics', 'US')]);
  assert.deepEqual(titles(uc), []);
  // Penn State is not the University of Pennsylvania; its physics-only posts count (subfield not recorded).
  const [rigol] = ship('chaos', [P('Rigol', 'Pennsylvania State University, Department of Physics', 'US')]);
  assert.ok(!titles(rigol).includes('Postdoctoral Fellowship in Particle Cosmology'));
  assert.ok(titles(rigol).some((t) => /Emergent Quantum Matter|Professor of Physics/.test(t)));
  assert.ok(!titles(rigol).some((t) => /Tenure-Track Assistant, Associate or Professor$|Interdisciplinary/.test(t)), 'no CSE posts');
  // The filter on its own.
  assert.equal(topicJob({ cat: ['oth:m'], f: ['physics'] }, topics.chaos), false, 'other: never');
  assert.equal(topicJob({ cat: ['fac:h'] }, topics.chaos), false, 'no fields: never');
  assert.equal(topicJob({ cat: ['pd:h'], f: ['physics'] }, topics.chaos), true, 'physics only: subfield not recorded');
  assert.equal(topicJob({ cat: ['pd:h'], f: ['hep-ex', 'physics'] }, topics.localization), false);
  assert.equal(topicJob({ cat: ['pd:h'], f: ['cond-mat.dis-nn'] }, topics.localization), true);
  assert.equal(topicJob({ cat: ['fel:m'], f: ['quant-ph', 'physics'] }, topics.localization), true);
});

// ---- Phase 16 follow-up (decided 2026-12-02): real records and papers, fetched with fields= (no email addresses). ----
const followup = async () => {
  const f = await fx('inspire-phase16-followup.json');
  const authors = Object.fromEntries(f.authors.hits.hits.map((h) => [String(h.metadata.control_number), authorOf(h.metadata, NOW)]));
  const insts = new Map(f.institutions.hits.hits.map((h) => [String(h.metadata.control_number), institutionOf(h.metadata, NOW)]));
  // recentOf on the saved responses (the request is checked: one author, <= 10 authors, newest first).
  const latest = {};
  for (const [a, data] of Object.entries(f.latest)) {
    const http = { json: async (u) => { assert.match(decodeURIComponent(u), new RegExp(`sort=mostrecent.*authors\\.record\\.\\$ref:${a} and de >= 2021-12-02 and ac 1->10`)); return { data }; } };
    latest[a] = await recentOf(http, a, '2021-12-02');
  }
  const im = makeInstitutionMatch((await loadYaml('config/institutions.yaml')).aliases, (await loadYaml('config/supervisors.yaml')).umbrellas);
  const same = makeSameInstitute(insts, im);
  const instOf = (pos) => insts.get(pos.inst) ?? null;
  return { authors, insts, latest, same, instOf };
};

test('follow-up 1: the profile check is skipped when a third or more of at most 150 recent papers are on the topic', async () => {
  const { authors } = await followup();
  const gg = authors['1039177'];
  assert.deepEqual(gg.cats, ['nucl-th'], 'Antonio M. Garcia-Garcia');
  const chaos = matcher.fields.chaos;
  assert.equal(A.profilePass(gg.cats, chaos), false);
  assert.equal(A.profileOk(gg, chaos, 12, 25), true, '12 of 25 on quantum chaos: stays listed');
  const r = await p16();
  assert.equal(A.profileOk(r['1046256'], chaos, 14, 402), false, 'Wang, 14 of 402: a merged record, never rescued');
  assert.equal(A.profileOk(r['1046256'], chaos, 140, 402), false, 'not even when mainly on the topic: over 150 papers');
  assert.equal(A.profileOk(r['1067459'], matcher.fields.localization, 9, 30), false, 'Basu, 9 of 30: under a third');
  assert.equal(A.profileOk(r['1067459'], matcher.fields.localization, 10, 30), true, 'a third exactly: kept');
  assert.equal(A.profileOk(gg, chaos, 50, 151), false, '151 papers: the check applies');
  // Tang (7 of 12) would pass the check, but a current PhD position keeps him off the list.
  assert.equal(A.profileOk(r['1257693'], matcher.fields.localization, 7, 12), true);
  assert.equal(A.listedPosition(r['1257693']), null);
});

test('follow-up 2: "rank not recorded" only at a university or research center, and with at least 5 recent papers', async () => {
  const { authors, latest, same, instOf, insts } = await followup();
  const r = await p16();
  insts.set('1252948', insts.get('1252948'));
  // Shunyu Yao: unranked current position at Anthropic, which has no INSPIRE institution record (type unknown).
  assert.deepEqual(authors['1889548'].positions.map((p) => [p.rank, p.institution, p.inst]), [[null, 'Anthropic', null]]);
  assert.deepEqual(A.placePerson(authors['1889548'], { topic: null, total: 9, instOf, same }), { skip: 'type' });
  // Pranjal Nayak: CERN is a Research Center, but 2 recent papers in all.
  assert.equal(insts.get('902725').type, 'Research Center');
  assert.deepEqual(A.placePerson(authors['1480795'], { topic: null, total: 2, instOf, same }), { skip: 'papers' });
  assert.equal(A.placePerson(authors['1480795'], { topic: null, total: 5, instOf, same }).norank, true, '5 papers: listed');
  // Mahapatra: NIT Rourkela is a University; 20 recent papers, all at NIT Rourkela.
  const topicOf = (l) => A.topicInstitute(l.map((x, i) => ({ id: `p${i}`, date: x.date, ids: x.ids })), same);
  const m = A.placePerson(r['1078082'], { topic: topicOf(latest['1078082'].latest), total: latest['1078082'].total, instOf, same });
  assert.equal(latest['1078082'].total, 20);
  assert.deepEqual([m.norank, m.moved, m.rank, m.inst.type, m.inst.country], [true, null, null, 'University', 'IN']);
  // A kept rank needs neither limit (Basu, SENIOR, 3 papers).
  assert.equal(A.placePerson(r['1067459'], { topic: null, total: 3, instOf: () => ({ type: 'University' }), same }).rank, 'SENIOR');
  // ... but a company is never listed, whatever the rank (decided 2026-12-05; see the Zorzetti test).
  assert.deepEqual(A.placePerson(r['1067459'], { topic: null, total: 3, instOf: () => ({ type: 'Company' }), same }), { skip: 'company' });
});

test('follow-up 3 (corrected 2026-12-05): the institute on the topic papers; one the profile never names is flagged, not shown', async () => {
  const { authors, latest, same, instOf, insts } = await followup();
  // Piet Brouwer: the profile says Cornell (unranked; past: Harvard postdoc, Leiden PhD). His topic papers say Freie
  // Universitat Berlin, under two different records; "Unlisted, DE" is ignored.
  const b = latest['1062363'];
  assert.equal(b.total, 9);
  assert.deepEqual(b.latest.map((x) => x.ids), [['1080831'], ['902809']]);
  assert.equal(authors['1062363'].positions[0].inst, '907520');
  assert.deepEqual(authors['1062363'].pastInst, ['902835', '902958']);
  assert.equal(same('1080831', '902809'), true, 'Fachbereich Physik -> its parent, Freie Universitat Berlin');
  assert.equal(same('1080831', '907520'), false);
  // One institute through INSPIRE's parent links: Harvard's particle physics laboratory and its physics department;
  // Cornell's physics department and Cornell.
  assert.equal(insts.get('902835').parent, '921401');
  assert.equal(same('902835', '908519'), true);
  assert.equal(same('907520', '911819'), true);
  // A record whose name is unknown: no judgement.
  assert.equal(same('907520', '999999999'), null);
  // Two institutes under an umbrella body stay apart (the level below the umbrella is compared).
  const cas = new Map([['1', { name: 'Chinese Academy of Sciences', country: 'CN' }], ['2', { name: 'Institute of High Energy Physics', country: 'CN', parent: '1' }], ['3', { name: 'Institute of Theoretical Physics', country: 'CN', parent: '1' }], ['4', { name: 'Theory Division', country: 'CN', parent: '2' }]]);
  const sameCas = makeSameInstitute(cas, makeInstitutionMatch({}, ['Chinese Academy of Sciences']));
  assert.deepEqual([sameCas('2', '3'), sameCas('2', '4')], [false, true]);
  // The topic papers' institute: Berlin's two records count together.
  const tp = b.latest.map((x, i) => ({ id: `p${i}`, date: x.date, ids: x.ids }));
  const topic = A.topicInstitute(tp, same);
  assert.deepEqual(topic, { inst: '1080831', n: 2 });
  // Berlin is in neither his current nor his past positions. His profile passes the topic on its own (cond-mat): a
  // move INSPIRE hasn't recorded, so Berlin is shown "from recent papers", and he goes to the review file
  // (decided 2026-12-06, after the branch run).
  assert.equal(A.profileOwnPass(authors['1062363'], ['cond-mat', 'quant-ph'], 9), true);
  const p = A.placePerson(authors['1062363'], { topic, total: b.total, instOf, same, ownProfile: true });
  assert.deepEqual([p.moved, p.mixed, p.norank, p.rank, p.inst.country], ['1080831', '1080831', true, null, 'DE']);
  assert.match(p.inst.name, /Freie Universit/);
  // The same papers on a profile that passes only as "mainly" on the topic: probably someone else's; not listed.
  assert.deepEqual(A.placePerson(authors['1062363'], { topic, total: b.total, instOf, same, ownProfile: false }), { skip: 'mixed', mixed: '1080831' });
  // A past position at the papers' institute: moved, "from recent papers", the rank not recorded (INSPIRE's rank was
  // for the other institution), and the "rank not recorded" limits apply.
  const was = { ...authors['1062363'], positions: [{ ...authors['1062363'].positions[0], rank: 'SENIOR' }], pastInst: ['902809'] };
  const q = A.placePerson(was, { topic, total: 9, instOf, same });
  assert.deepEqual([q.moved, q.mixed, q.rank, q.norank, q.inst.country], ['1080831', null, null, true, 'DE']);
  assert.match(q.inst.name, /Freie Universit/);
  assert.deepEqual(A.placePerson(was, { topic, total: 4, instOf, same }), { skip: 'papers' });
  // No judgement when one of the profile's records is unknown: neither moved nor flagged.
  const unknown = { ...was, pastInst: ['999999999'] };
  assert.deepEqual(['moved', 'mixed'].map((k) => A.placePerson(unknown, { topic, total: 9, instOf, same })[k]), [null, null]);
  // Corrected 2026-12-06: one topic paper is enough (the papers win whenever they name anyone); a tie goes to the
  // newer paper; only papers with no affiliation at all leave the profile in charge.
  assert.deepEqual(A.topicInstitute(tp.slice(0, 1), same), { inst: '1080831', n: 1 });
  assert.deepEqual(A.topicInstitute([{ id: 'a', date: '2026-01-01', ids: ['1080831'] }, { id: 'b', date: '2025-01-01', ids: ['902725'] }], same), { inst: '1080831', n: 1 });
  assert.equal(A.topicInstitute([{ id: 'a', date: '2026-01-01', ids: [] }], same), null);
  // The same paper counted once (it can be listed under two concepts).
  assert.deepEqual(A.topicInstitute([tp[0], tp[0]], same), { inst: '1080831', n: 1 });
  // Julian Sonner: his papers give the profile's own institute ("Geneva U., Dept. Theor. Phys." = "U. Geneva (main)").
  assert.ok(same('910394', '913279'));
  // The full read's papers carry the same affiliations: topicAffiliations, per concept, newest first.
  const papers = [
    { id: 'i:1', date: '2025-01-07', aff: { 1062363: ['902809'] }, concepts: ['localization'] },
    { id: 'i:2', date: '2026-06-02', aff: { 1062363: ['1080831'] }, concepts: ['localization', 'chaos'] },
    { id: 'i:3', date: '2023-08-24', aff: { 1062363: ['1080831'] }, concepts: [] },
    { id: 'i:4', date: '2026-07-06', authors: ['1062363'], concepts: ['localization'] },
  ];
  const ta = A.topicAffiliations(papers, new Set(['1062363'])).get('1062363');
  assert.deepEqual(Object.fromEntries(Object.entries(ta).map(([k, l]) => [k, l.map((x) => x.id)])), { localization: ['i:2', 'i:1'], chaos: ['i:2'] });
  assert.deepEqual(A.personInstitute(ta, 'localization', same), { inst: '1080831', n: 2 });
  // One institute per person (corrected 2026-12-06): every concept uses all their topic papers together (i:2 once).
  assert.deepEqual(A.personInstitute(ta, 'chaos', same), { inst: '1080831', n: 2 });
  assert.deepEqual(A.personInstitute(ta, 'cft', same), { inst: '1080831', n: 2 });
  // INSPIRE's literature response -> the paper's aff map (Unlisted left out).
  assert.deepEqual(inspirePaper({ metadata: { control_number: 1, authors: [{ record: { $ref: 'https://inspirehep.net/api/authors/1062363' }, affiliations: [{ value: 'Unlisted, DE', record: { $ref: 'https://inspirehep.net/api/institutions/912239' } }, { value: 'Freie U., Berlin (main)', record: { $ref: 'https://inspirehep.net/api/institutions/1080831' } }] }] } }).aff, { 1062363: ['1080831'] });
  // The page says where the affiliation came from.
  const js = await readFile(new URL('../site/supervisors.js', import.meta.url), 'utf8');
  assert.match(js, /p\.fromPapers \?[^\n]*from recent papers/);
});

// ---- Correction to Phase 16 (decided 2026-12-03): neighbouring theory fields pass the profile check, except for
// records with more than 150 recent papers. Real INSPIRE records (CC0), fetched with fields= (no email addresses). ----
test('profile check: a theorist whose profile lists only an old theory field is kept; merged records stay out', async () => {
  const r = Object.fromEntries((await fx('inspire-authors-theory-fields.json')).hits.hits.map((h) => [String(h.metadata.control_number), authorOf(h.metadata, NOW)]));
  const old = await p16();
  const f = matcher.fields;
  assert.deepEqual(f.superconductivity, ['cond-mat', 'quant-ph', 'physics']);
  // Kept: their profiles name no superconductivity field, but a neighbouring theory one; under a third on the topic.
  assert.deepEqual(r['990796'].cats, ['hep-th']);
  assert.equal(A.profileOk(r['990796'], f.superconductivity, 8, 55), true, 'Subir Sachdev, 8 of 55 on superconductivity');
  assert.equal(A.profileOk(r['990796'], f['strongly-correlated'], 5, 55), true, 'and 5 of 55 on strongly correlated systems');
  assert.deepEqual(r['1048035'].cats, ['hep-th']);
  assert.equal(A.profileOk(r['1048035'], f.superconductivity, 3, 40), true, 'Masatoshi Sato (topological superconductivity)');
  assert.deepEqual(r['1274283'].cats, ['gr-qc']);
  assert.equal(A.profileOk(r['1274283'], f.superconductivity, 4, 60), true, 'Heng Fan (superconducting quantum computing)');
  assert.equal(A.profileOk(r['1274283'], f['quantum-information'], 4, 60), true);
  // Still out: more than 150 recent papers, so only the topic's own fields count (and no "mainly" exception).
  assert.deepEqual(r['1873641'].cats, ['gr-qc', 'hep-th']);
  assert.equal(A.profileOk(r['1873641'], f.superconductivity, 3, 263), false, 'Xin-Yang Wang, 263 papers: gr-qc/hep-th is not a superconductivity field');
  assert.equal(A.profileOk(r['1873641'], f.superconductivity, 100, 263), false, '... even mainly on the topic');
  assert.deepEqual(r['1336666'].cats, ['hep-ph']);
  assert.equal(A.profileOk(r['1336666'], f.superconductivity, 2, 321), false, 'Hong-Hao Zhang, hep-ph, 321 papers');
  assert.equal(A.profileOk(r['1336666'], f.superconductivity, 2, 40), false, 'hep-ph is not a theory neighbour, at any count');
  assert.equal(A.profileOk(old['1046256'], f.chaos, 14, 402), false, 'Jing-Xiu Wang, astro-ph, 402 papers');
  assert.equal(A.profileOk(old['1046256'], f.superconductivity, 2, 40), false, 'astro-ph never passes');
  // Experimental particle, nuclear and astro profiles still fail; the theory neighbours are exactly these five.
  for (const cats of [['hep-ex'], ['hep-ph'], ['astro-ph'], ['nucl-ex'], ['hep-ex', 'astro-ph']]) assert.equal(A.profileOk({ cats }, f.superconductivity, 2, 40), false, cats.join('/'));
  // Detector and accelerator profiles count when the topic lists "physics" (decided 2026-12-03: SRF cavities,
  // superconducting nanowires, quantum logic), but not on a record with more than 150 recent papers.
  for (const cats of [['physics.ins-det'], ['physics.acc-ph'], ['hep-ex', 'physics.ins-det']]) {
    assert.equal(A.profileOk({ cats }, f.superconductivity, 2, 40), true, cats.join('/'));
    assert.equal(A.profileOk({ cats }, f.superconductivity, 2, 151), false, `${cats.join('/')}, 151 papers`);
  }
  assert.equal(A.profileOk({ cats: ['physics.acc-ph'] }, f['strongly-correlated'], 2, 40), true);
  assert.equal(A.profileOk({ cats: ['physics.ins-det'] }, ['cond-mat', 'quant-ph'], 2, 40), false, 'a topic without "physics": no');
  assert.deepEqual(A.THEORY_FIELDS, ['hep-th', 'gr-qc', 'math-ph', 'nucl-th', 'quant-ph']);
  // The review list uses the same check: Xin-Yang Wang is removed from superconductivity there too.
  const list = A.reviewList({ authors: { 1873641: r['1873641'] }, totals: new Map([['1873641', 263]]), topics: { superconductivity: new Map([['1873641', { n: 3 }]]), chaos: new Map([['1873641', { n: 3 }]]) }, fields: f });
  assert.deepEqual(list[0]?.removedByProfile, ['superconductivity']);
});

test('subset read: a concept with 10,000 or more papers is read in date windows, halved until each fits', async () => {
  const { readConcepts } = await import('../crawler/supervisors/inspire.mjs');
  const asked = [];
  const http = { json: async (u) => {
    const q = decodeURIComponent(new URL(u).searchParams.get('q'));
    const [, from, to] = /de >= (\S+) and de < (\S+)/.exec(q);
    const days = (Date.parse(to) - Date.parse(from)) / 864e5;
    asked.push([from, to, new URL(u).searchParams.get('size')]);
    // 12,000 papers over the window, spread evenly: a window over ~1/1.2 of it is too big.
    const total = Math.round(12000 * days / (5 * 365));
    if (new URL(u).searchParams.get('size') === '1') return { data: { hits: { total, hits: [] } } };
    return { data: { hits: { total, hits: [{ metadata: { control_number: asked.length, earliest_date: from, authors: [], titles: [{ title: 'quantum information' }] } }] }, links: {} } };
  } };
  const out = await readConcepts(http, ['quantum-information'], { since: '2021-12-03', matcher, log: () => {} });
  const reads = asked.filter((a) => a[2] !== '1');
  assert.ok(reads.length >= 2, 'split into windows');
  assert.equal(out.length, reads.length);
  // The windows cover the whole range without gaps.
  const w = reads.map(([f, t]) => [f, t]).sort();
  assert.equal(w[0][0], '2021-12-03');
  for (let i = 1; i < w.length; i++) assert.equal(w[i][0], w[i - 1][1]);
});

// ---- Superconducting hardware (decided 2026-12-03): concepts/physics.yaml `except:` for superconductivity. Real INSPIRE
// literature records (CC0): every paper since 2021-12 of these authors that mentions superconduct*. ----
test('superconductivity: "superconducting" as quantum hardware does not count; those papers stay quantum information', async () => {
  const f = await fx('inspire-superconducting-hardware.json');
  const byId = new Map(f.hits.hits.map((h) => [h.metadata.control_number, inspirePaper(h)]));
  const on = (who, id) => f.authorOf[who].map((n) => byId.get(n)).filter((p) => matcher.match(p).includes(id)).map((p) => Number(p.id.replace('inspire:', '')));
  // Raza Sabbir Sufian (lattice QCD): three quantum-simulation papers run on "superconducting quantum computers".
  assert.deepEqual(on('1191777', 'superconductivity'), [], 'Sufian: no superconductivity paper');
  assert.equal(on('1191777', 'quantum-information').length, 3, 'all three still quantum information');
  // Randy Lewis (lattice): one "superconducting quantum computer" paper drops; the "superconductivity" one stays, so
  // he is below the two-paper floor.
  assert.deepEqual(on('1000385', 'superconductivity'), [3066770]);
  assert.ok(on('1000385', 'quantum-information').includes(2107137));
  // Wu-Ming Liu is kept: four real superconductivity papers; the transmon qubit array (superconducting quantum chips)
  // is quantum hardware only.
  const liu = on('1025303', 'superconductivity');
  assert.deepEqual(liu.sort(), [2660686, 2749616, 2761635, 2915458]);
  assert.ok(!liu.includes(2755567));
  // A hardware phrase next to a real use still counts (the except covers only the hit inside it).
  const m = (text) => matcher.match({ text, primary: 'cond-mat.supr-con' }).includes('superconductivity');
  assert.equal(m('Superconducting qubits as probes of unconventional superconductivity'), true);
  assert.equal(m('Readout of superconducting qubits'), false);
  assert.equal(m('Benchmarks on a superconducting quantum processor and a superconducting transmon array'), false);
  assert.equal(m('Pair density wave order in a cuprate superconductor'), true);
  // The job search ignores the key: compiled concepts carry no except.
  const { compileConcepts } = await import('../search/concepts.js');
  const c = (await loadYaml('concepts/physics.yaml')).concepts;
  assert.equal(compileConcepts(c).superconductivity.except, undefined);
  assert.ok(c.superconductivity.except.includes('superconducting qubit'));
});

// ---- Corrections of 2026-12-05 (after the first read with #42 and #43): the institution shown comes from the topic
// papers, never an umbrella body, and never a company alone. Real INSPIRE records (CC0), fetched with fields= (no email
// addresses), abstracts trimmed; co-authors keep only their record link. ----
const institutionsFixture = async () => {
  const f = await fx('inspire-institutions.json');
  const authors = Object.fromEntries(f.authors.map((h) => [String(h.metadata.control_number), authorOf(h.metadata, NOW)]));
  const insts = new Map(f.institutions.map((h) => [String(h.metadata.control_number), institutionOf(h.metadata, NOW)]));
  const papers = Object.values(f.papers).flat().map((h) => { const p = inspirePaper(h); return { ...p, concepts: matcher.match(p) }; });
  const im = makeInstitutionMatch((await loadYaml('config/institutions.yaml')).aliases, (await loadYaml('config/supervisors.yaml')).umbrellas);
  const same = makeSameInstitute(insts, im);
  const rank = makeAffiliationRank(insts, im, (await loadYaml('config/supervisors.yaml')).peerBodies);
  const instOf = (pos) => insts.get(pos.inst) ?? null;
  const aff = A.topicAffiliations(papers, new Set(Object.keys(authors)));
  const place = (a, concept, ownProfile = true, from = A.recentFrom(NOW)) => A.placePerson(authors[a], { topic: A.personInstitute(aff.get(a) ?? {}, concept, same, rank, from, A.profileInstitutes(authors[a], { instOf, rank, umbrellaOnly: im.umbrellaOnly })), total: 20, instOf, same, ownProfile });
  return { authors, insts, im, same, rank, instOf, aff, place };
};

test('2026-12-05: the institution comes from the topic papers; never an umbrella body; never a company alone', async () => {
  const { authors, insts, im, same, instOf, aff, place } = await institutionsFixture();
  const shown = (pl, pos) => displayInstitution(pl.inst, pl.moved ? null : pos?.institution, im);

  // Masatoshi Sato (1048035): profile Nagoya (SENIOR). His latest papers overall are a mixed record's (RIKEN quantum
  // diagonalization, a supernova, "Attention as Lattice Gauge Theory"); his topological-phases papers say YITP Kyoto,
  // part of Kyoto U., where his profile has his PhD: moved there, "from recent papers", rank not recorded.
  assert.deepEqual(authors['1048035'].pastInst, ['905071', '902941']);
  assert.deepEqual(A.topicInstitute(aff.get('1048035')['topological-phases'], same), { inst: '902943', n: 4 });
  assert.equal(same('902943', '902941'), true, 'YITP and Kyoto U. share the parent Kyoto University');
  const sato = place('1048035', 'topological-phases', true, ''); // all 5 years
  assert.deepEqual([sato.moved, sato.mixed, sato.norank, sato.rank], ['902943', null, true, null]);
  assert.equal(shown(sato), 'Kyoto University, Yukawa Institute for Theoretical Physics');
  // His superconductivity papers carry no affiliation: all his topic papers together decide, the same institute.
  assert.equal(place('1048035', 'superconductivity', true, '').moved, '902943');
  // Known cost of "the last 2 years first" (2026-12-07): his YITP papers are from 2021-23, and since December 2024 the
  // mixed record has one topic paper each at four places, so the newest (RIKEN, someone else's) is shown and he goes to
  // the review file.
  assert.deepEqual([place('1048035', 'topological-phases').moved, place('1048035', 'topological-phases').mixed], ['1185693', '1185693']);

  // Jonathan Hays (1055572): QMUL hep-ex (SENIOR; past Imperial, Northwestern). The superconductivity papers on his
  // record are at MIT LNS, someone else's: MIT is nowhere in his profile, and his hep-ex profile passes the topic only
  // as "mainly" (7 of 13): not listed for superconductivity, and flagged for review (decided 2026-12-06).
  assert.deepEqual(A.topicInstitute(aff.get('1055572').superconductivity, same), { inst: '903016', n: 5 });
  const scFields = matcher.fields.superconductivity;
  assert.deepEqual([A.profileOwnPass(authors['1055572'], scFields, 13), A.profileOk(authors['1055572'], scFields, 7, 13)], [false, true]);
  assert.deepEqual(place('1055572', 'superconductivity', false), { skip: 'mixed', mixed: '903016' });

  // Michel Devoret (1967411): current SENIOR at UC Santa Barbara and at Yale. INSPIRE names the UCSB record by its
  // system only ("University of California, Department of Physics"); it was shown as "University of California".
  // His superconductivity papers are at Yale: that position is used, rank kept.
  const dev = place('1967411', 'superconductivity');
  assert.deepEqual([dev.pos.institution, dev.moved, dev.mixed, dev.rank], ['Yale U.', null, null, 'SENIOR']);
  assert.equal(shown(dev, dev.pos), 'Yale University, Department of Physics');
  // Never an umbrella body: the UCSB record is shown with its city; with no city, the position's ICN.
  const ucsb = insts.get('903307');
  assert.deepEqual([ucsb.name, ucsb.city], ['University of California, Department of Physics', 'Santa Barbara']);
  assert.equal(im.sig(ucsb.name).length, 0, 'the record name alone is the umbrella');
  assert.equal(displayInstitution(ucsb, 'UC, Santa Barbara', im), 'University of California, Santa Barbara');
  assert.equal(displayInstitution({ ...ucsb, city: null }, 'UC, Santa Barbara', im), 'UC, Santa Barbara');
  assert.equal(displayInstitution({ ...ucsb, city: null }, null, im), null);
  // A record whose whole name reads as a unit names a specific place (INSPIRE 1646177, Chang-Pu Sun's papers): shown
  // as it is, never blank.
  const gs = { name: 'Graduate School of China Academy of Engineering Physics', country: 'CN', type: 'University', city: 'Beijing' };
  assert.equal(im.sig(gs.name).length, 0);
  assert.deepEqual(['University of California', 'University of California, Department of Physics', 'University of California, Santa Barbara', 'Colorado School of Mines', gs.name].map(im.umbrellaOnly), [true, true, false, false, false]);
  assert.equal(displayInstitution(gs, null, im), 'Graduate School of China Academy of Engineering Physics');
  assert.equal(displayInstitution({ ...gs, city: null }, null, im), 'Graduate School of China Academy of Engineering Physics');
  // ... and with no topic papers to go by, the first listed position, UCSB, still shows the campus.
  const noTopic = A.placePerson(authors['1967411'], { topic: null, total: 20, instOf, same });
  assert.equal(shown(noTopic, noTopic.pos), 'University of California, Santa Barbara');
  assert.ok(im.sig(shown(noTopic, noTopic.pos)).length, 'a campus, not the umbrella: open positions can match it');

  // Silvia Zorzetti (1246650): current SENIOR at Rigetti Computing, a company (Fermilab is a past position): not listed.
  assert.equal(insts.get('2101692').type, 'Company');
  assert.deepEqual(A.placePerson(authors['1246650'], { topic: null, total: 30, instOf, same }), { skip: 'company' });
  // A company post beside an academic or research one: listed with the other one.
  const both = { ...authors['1246650'], positions: [...authors['1246650'].positions, { rank: 'SENIOR', current: true, institution: 'Fermilab', inst: '902796' }] };
  const z = A.placePerson(both, { topic: null, total: 30, instOf, same });
  assert.deepEqual([z.pos.institution, z.rank], ['Fermilab', 'SENIOR']);
  // ... including an unranked research post after a postdoc ("rank not recorded"), the company's SENIOR set aside.
  const bare = { ...authors['1246650'], past: ['POSTDOC'], positions: [...authors['1246650'].positions, { rank: null, current: true, institution: 'Fermilab', inst: '902796' }] };
  const zb = A.placePerson(bare, { topic: null, total: 30, instOf, same });
  assert.deepEqual([zb.pos.institution, zb.norank], ['Fermilab', true]);

  // The fixture keeps no email addresses.
  assert.ok(!JSON.stringify(await fx('inspire-institutions.json')).includes('@'));
});

// ---- Corrected 2026-12-06 (review of #49): the topic papers' institute is shown whenever they name one, profile or
// not; one paper is enough; a section under an umbrella gives way to a university or institute on the same paper. ----
test('2026-12-06: Calabrese at SISSA, Yang Qi at Fudan, Devoret at Yale; Hays still not listed', async () => {
  const { authors, insts, im, same, rank, aff, place } = await institutionsFixture();
  const shown = (pl) => displayInstitution(pl.inst, pl.moved ? null : pl.pos?.institution, im);
  // Pasquale Calabrese (1021231): profile current Pisa (JUNIOR); his topic papers give INFN Trieste with SISSA (and
  // ICTP). INFN Trieste is a section of INFN (an umbrella): SISSA counts. SISSA is nowhere in his profile: shown
  // "from recent papers", flagged for review; his profile passes on its own (cond-mat), so he stays listed.
  assert.equal(insts.get('902888').parent, '922207');
  assert.deepEqual([rank('902888'), rank('904416'), rank('902861')], [0, 1, 1]);
  // His recent topic papers give SISSA most often.
  assert.equal(A.personInstitute(aff.get('1021231'), 'superconductivity', same, rank, A.recentFrom(NOW)).inst, '904416');
  // A UC campus record (named by the system, type University) is an institute, never ranked as an umbrella part.
  assert.equal(makeAffiliationRank(new Map([['u', { name: 'University of California', type: 'University' }], ['b', { name: 'University of California, Department of Physics', type: 'University', city: 'Berkeley', parent: 'u' }], ['l', { name: 'Lawrence Berkeley National Laboratory', type: 'Research Center' }]]), im)('b'), 1);
  assert.equal(same('902888', '903129'), false, 'INFN Trieste is not Pisa');
  const cal = place('1021231', 'superconductivity', A.profileOwnPass(authors['1021231'], matcher.fields.superconductivity, 20));
  assert.deepEqual([cal.moved, cal.mixed, cal.rank, cal.norank], ['904416', '904416', null, true]);
  assert.equal(shown(cal), 'Scuola Internazionale Superiore di Studi Avanzati');
  // Yang Qi (1056689): profile current Tsinghua (JUNIOR) and Perimeter (VISITOR); every topic paper gives Fudan, which
  // the profile never names: shown at Fudan "from recent papers", flagged for review.
  assert.ok(authors['1056689'].positions.some((p) => p.current && p.inst === '904826'));
  const qi = place('1056689', 'strongly-correlated');
  assert.deepEqual([qi.moved, qi.mixed, qi.rank], ['903628', '903628', null]);
  assert.equal(shown(qi), 'Fudan University, Department of Physics');
  // One affiliated superconductivity paper (a branch read sees only that one) is enough: still Fudan, not Tsinghua.
  assert.equal(aff.get('1056689').superconductivity.length, 1);
  assert.equal(place('1056689', 'superconductivity').moved, '903628');
  // Michel Devoret: Yale, one of his current positions, rank kept.
  const dev = place('1967411', 'superconductivity');
  assert.deepEqual([dev.moved, dev.rank, shown(dev)], [null, 'SENIOR', 'Yale University, Department of Physics']);
  // Jonathan Hays: MIT papers, a hep-ex profile passing only as "mainly": still not listed.
  assert.deepEqual(place('1055572', 'superconductivity', false), { skip: 'mixed', mixed: '903016' });
  // UC San Diego: INSPIRE's campus record is named by the system with the city La Jolla.
  assert.equal(displayInstitution({ name: 'University of California, Department of Physics', city: 'La Jolla' }, null, im), 'University of California, San Diego');
  // INSPIRE's full umbrella names count as umbrellas: two INFN sections are two institutes.
  assert.equal(im.umbrellaOnly('Istituto Nazionale di Fisica Nucleare'), true);
  const infn = new Map([['1', { name: 'Istituto Nazionale di Fisica Nucleare', country: 'IT' }], ['2', { name: 'Istituto Nazionale di Fisica Nucleare, Sezione di Trieste', country: 'IT', parent: '1' }], ['3', { name: 'Istituto Nazionale di Fisica Nucleare, Sezione di Pisa', country: 'IT', parent: '1' }]]);
  assert.equal(makeSameInstitute(infn, im)('2', '3'), false);
});

test('2026-12-06: HBNI and AcSIR never replace the institute; INAF, CNR (CNR-SPIN), CEA are umbrellas; SISSA, Trieste', async () => {
  const { authors, im, rank, same, aff, place } = await institutionsFixture();
  // Sujay K. Ashok (1025881): SENIOR at IMSc; his papers give IMSc and HBNI (and Turin, INFN Torino on some).
  assert.deepEqual(authors['1025881'].positions.filter((p) => p.current).map((p) => p.inst), ['902994']);
  assert.ok(aff.get('1025881').cft.every((p) => p.ids.includes('902994') && p.ids.includes('1232545')));
  assert.deepEqual([rank('902994'), rank('1232545')], [1, 0], 'IMSc 1, HBNI 0');
  const ash = place('1025881', 'cft');
  assert.deepEqual([ash.moved, ash.rank, ash.inst.name], [null, 'SENIOR', 'Institute of Mathematical Sciences']);
  // HBNI listed first on every paper: IMSc still counts.
  const flipped = aff.get('1025881').cft.map((p) => ({ ...p, ids: ['1232545', ...p.ids.filter((x) => x !== '1232545')] }));
  assert.equal(A.topicInstitute(flipped, same, rank).inst, '902994');
  // The new umbrellas, by INSPIRE's names; a part of one by its name (CNR-SPIN has no parent link).
  for (const n of ['Homi Bhabha National Institute', 'Academy of Scientific and Innovative Research', 'Istituto Nazionale di Astrofisica', 'Consiglio Nazionale delle Ricerche', 'Commissariat à l’Energie Atomique']) assert.equal(im.umbrellaOnly(n), true, n);
  assert.equal(im.underUmbrella('Istituto SPIN, Consiglio Nazionale delle Ricerche'), true);
  const spin = makeAffiliationRank(new Map([['1', { name: 'Istituto SPIN, Consiglio Nazionale delle Ricerche', type: 'Research Center' }], ['2', { name: 'Università degli Studi di Salerno', type: 'University' }]]), im);
  assert.deepEqual([spin('1'), spin('2')], [0, 1]);
  assert.equal(im.underUmbrella('The Institute of Mathematical Sciences'), false);
  // Display override (config/supervisors.yaml displayNames), applied after the open positions are joined.
  const names = (await loadYaml('config/supervisors.yaml')).displayNames;
  assert.equal(names['Scuola Internazionale Superiore di Studi Avanzati'], 'SISSA, Trieste');
  const out = shipConcept({ id: 'x', label: 'x', built: '2026-12-06T00:00:00Z', since: '2021-12-06', people: [{ key: 'inspire:1021231', src: 'inspire', name: 'Pasquale Calabrese', inst: 'Scuola Internazionale Superiore di Studi Avanzati', country: 'IT', n: 2, total: 5, share: 'partly', latest: '2026-01-01' }] }, { docs: [], built: '2026-12-06T00:00:00Z', names });
  assert.equal(out.people[0].inst, 'SISSA, Trieste');
});

// ---- Decided 2026-12-07 (#49): the last 2 years of topic papers first; Max Planck and CAS institutes equal to a
// university; eight more umbrellas; a posting by RIKEN as a whole. ----
test('2026-12-07: the last 2 years of topic papers decide, the 5 years only when those have no affiliation', () => {
  assert.equal(A.recentFrom(new Date('2026-12-07T00:00:00Z')), '2024-12-07');
  const at = (inst, ...dates) => dates.map((date) => ({ id: `${inst}${date}`, date, ids: [inst] }));
  // David Schuster's pattern: Chicago on more papers over 5 years, Stanford on more since December 2024.
  const old = at('chicago', '2022-01-01', '2022-03-01', '2022-06-01', '2023-01-01', '2023-05-01', '2023-09-01');
  const papers = [...old, ...at('stanford', '2023-10-01', '2024-01-01', '2024-06-01'), ...at('chicago', '2025-01-10'), ...at('stanford', '2025-02-01', '2025-08-01', '2026-03-01')];
  const eq = (a, b) => a === b;
  assert.deepEqual(A.personInstitute({ x: papers }, 'x', eq, () => 1), { inst: 'chicago', n: 7 });
  assert.deepEqual(A.personInstitute({ x: papers }, 'x', eq, () => 1, '2024-12-07'), { inst: 'stanford', n: 3 });
  assert.deepEqual(A.personInstitute({ x: old }, 'x', eq, () => 1, '2024-12-07'), { inst: 'chicago', n: 6 });
  assert.equal(A.personInstitute({}, 'x', eq, () => 1, '2024-12-07'), null);
  // One recent paper each at two places: the one with more papers over the 5 years, not the newer.
  assert.deepEqual(A.personInstitute({ x: [...at('issp', '2022-01-01', '2023-01-01', '2025-02-01'), ...at('osu', '2026-02-01')] }, 'x', eq, () => 1, '2024-12-07'), { inst: 'issp', n: 1 });
});

test('2026-12-07: Max Planck and CAS institutes rank with universities, the more frequent wins; the new umbrellas', async () => {
  const cfg = await loadYaml('config/supervisors.yaml');
  const im = makeInstitutionMatch((await loadYaml('config/institutions.yaml')).aliases, cfg.umbrellas);
  const R = 'Research Center', U = 'University';
  // INSPIRE's own names, types and parent links.
  const insts = new Map(Object.entries({
    921767: { name: 'Max-Planck-Gesellschaft zur Förderung der Wissenschaften e.V.', type: R, country: 'DE' },
    905027: { name: 'Max-Planck-Institut für Quantenoptik', type: R, country: 'DE', parent: '921767' },
    1225707: { name: 'Max-Planck-Gesellschaft, Max-Planck-Institut für die Physik des Lichts', type: U, country: 'DE' },
    lmu: { name: 'Ludwig-Maximilians-Universität München', type: U, country: 'DE' },
    1280832: { name: 'Chinese Academy of Sciences', type: R, country: 'CN' },
    903895: { name: 'Chinese Academy of Sciences, Institute of Theoretical Physics', type: R, country: 'CN', parent: '1280832' },
    904492: { name: 'Chinese Academy of Sciences, Institute of Physics', type: R, country: 'CN', parent: '1280832' },
    2694363: { name: 'University of Chinese Academy of Sciences', type: U, country: 'CN', parent: '1280832' },
    904611: { name: 'Chinese Academy of Sciences, Graduate University of Chinese Academy of Sciences', type: U, country: 'CN', parent: '1280832' },
    926589: { name: 'Centre National de la Recherche Scientifique', type: R, country: 'FR' },
    903118: { name: 'Institut National de Physique Nucléaire et de Physique des Particules', type: R, country: 'FR', parent: '926589' },
    902974: { name: 'Institut de Physique Nucléaire de Lyon', type: R, country: 'FR', parent: '903118' },
    902828: { name: 'Laboratoire de Physique Subatomique et de Cosmologie', type: R, country: 'FR', parent: '903118' },
    1297569: { name: cfg.umbrellaRecords['1297569'], type: R, country: 'KR' },
    1850876: { name: 'IBS Center for Theoretical Physics of the Universe', type: null, country: 'KR', parent: '1297569' },
    909218: { name: cfg.umbrellaRecords['909218'], type: U, country: 'BR' },
    903185: { name: 'Universidade Estadual Paulista, Instituto de Fisica Teorica', type: U, country: 'BR', parent: '909218' },
    1225445: { name: 'RIKEN', type: R, country: 'JP', city: 'Saitama' },
    911022: { name: 'RIKEN, Nishina Center for Accelerator-Based Science', type: R, country: 'JP', parent: '1225445' },
  }));
  const rank = makeAffiliationRank(insts, im, cfg.peerBodies);
  const same = makeSameInstitute(insts, im);
  assert.deepEqual(['905027', '1225707', '903895', '904492', 'lmu', '903185'].map(rank), [1, 1, 1, 1, 1, 1]);
  assert.deepEqual(['921767', '1280832', '2694363', '904611', '902974', '1850876', '911022', '1225445'].map(rank), [0, 0, 0, 0, 0, 0, 0, 0], 'bodies, UCAS, and parts of the other umbrellas');
  // MPQ and LMU on one paper: both count, whichever is listed first; the more frequent wins.
  const P = (...l) => l.map((ids, i) => ({ id: `p${i}`, date: `2026-0${9 - i}-01`, ids }));
  assert.deepEqual(A.topicInstitute(P(['lmu', '905027'], ['lmu', '905027'], ['905027']), same, rank), { inst: '905027', n: 3 });
  assert.deepEqual(A.topicInstitute(P(['905027', 'lmu'], ['905027', 'lmu'], ['lmu']), same, rank), { inst: 'lmu', n: 3 });
  // Always both on the same papers: the one listed first more often.
  assert.deepEqual(A.topicInstitute(P(['lmu', '905027'], ['905027', 'lmu'], ['905027', 'lmu']), same, rank), { inst: '905027', n: 3 });
  // UCAS beside a CAS institute never replaces it.
  assert.deepEqual(A.topicInstitute(P(['2694363', '903895'], ['2694363', '903895'], ['2694363']), same, rank), { inst: '903895', n: 2 });
  // Two labs of IN2P3 (itself under CNRS), and two CAS institutes, are different institutes.
  assert.equal(same('902974', '902828'), false);
  assert.equal(same('903895', '904492'), false);
  for (const n of ['IBS', 'IN2P3', 'Czech Academy of Sciences', 'The Academy of Sciences of the Czech Republic', 'Austrian Academy of Sciences', 'Österreichische Akademie der Wissenschaft', 'RIKEN', 'CONICET', 'UNESP', 'Academia Sinica']) assert.equal(im.umbrellaOnly(n), true, n);
  // A centre directly under RIKEN is the institute, not a unit; a department of UC still is a unit.
  assert.equal(im.umbrellaOnly('RIKEN, Center for Emergent Matter Science'), false);
  assert.equal(im.umbrellaOnly('University of California, Center for Cosmology'), true);
  assert.equal(displayInstitution(insts.get('1225445'), null, im), 'RIKEN, Saitama');
});

test('2026-12-07: a posting by RIKEN itself matches every RIKEN centre; a centre\'s posting only that centre', async () => {
  const cfg = await loadYaml('config/supervisors.yaml');
  const doc = (t, i) => ({ t, i, u: `https://example.org/${t}`, c: 'JP', cat: ['pd:h'], f: ['cond-mat'], d: '2027-03-01' });
  const docs = [doc('SPDR', 'RIKEN'), doc('CEMS', 'RIKEN, Center for Emergent Matter Science'), doc('Programme', 'RIKEN, Fundamental Quantum Science Program'), doc('CAS', 'Chinese Academy of Sciences')];
  const who = (name, inst, country = 'JP') => ({ key: `inspire:${name}`, src: 'inspire', name, inst, country, n: 2, total: 5, share: 'partly', latest: '2026-01-01' });
  const people = [who('cems', 'RIKEN, Center for Emergent Matter Science'), who('nishina', 'RIKEN, Nishina Center for Accelerator-Based Science'), who('asi', 'Advanced Science Institute, RIKEN'), who('bare', 'RIKEN, Saitama'), who('rbrc', 'RIKEN, BNL Research Center', 'US'), who('tokyo', 'University of Tokyo'), who('itp', 'Chinese Academy of Sciences, Institute of Theoretical Physics', 'JP')];
  const out = shipConcept({ id: 'x', label: 'x', built: '2026-12-07T00:00:00Z', since: '2021-12-07', people }, { docs, built: '2026-12-07T00:00:00Z', umbrellas: cfg.umbrellas, bodyPostings: cfg.bodyPostings });
  assert.deepEqual(Object.fromEntries(out.people.map((p) => [p.name, p.jobs.map((j) => j.t).sort()])), { cems: ['CEMS', 'SPDR'], nishina: ['SPDR'], asi: ['SPDR'], bare: ['SPDR'], rbrc: [], tokyo: [], itp: [] });
});

test('an institution record with no full name is shown by its INSPIRE short name, never blank', async () => {
  const im = makeInstitutionMatch({}, (await loadYaml('config/supervisors.yaml')).umbrellas);
  const rec = institutionOf({ control_number: 903179, legacy_ICN: 'Saitama U.', institution_type: ['University'], addresses: [{ country_code: 'JP', cities: ['Urawa-shi'] }] }, NOW);
  assert.deepEqual([rec.name, rec.icn], [null, 'Saitama U.']);
  assert.equal(displayInstitution(rec, null, im), 'Saitama U.');
  assert.equal(displayInstitution(rec, 'Saitama University', im), 'Saitama University', "the position's own text first");
  assert.equal(displayInstitution({ name: null, icn: 'RIKEN' }, null, im), null, 'never an umbrella');
  // Display only: two records are not compared by their short names.
  assert.equal(makeSameInstitute(new Map([['a', rec], ['b', { name: 'Saitama University', country: 'JP' }]]), im)('a', 'b'), null);
});

// ---- Phase 17: OpenAlex supervisors and the approach filter. Real OpenAlex records (CC0); authorships cut to author,
// position and corresponding flag, abstracts trimmed. ----
test('Phase 17: Immanuel Bloch (MPQ/LMU) is kept under cold atoms from OpenAlex; the DESY Ingo Bloch is not', async () => {
  const f = await fx('openalex-bloch.json');
  const { fieldOf, TOPICS } = await import('../crawler/supervisors/openalex.mjs');
  const now = new Date('2026-12-06T00:00:00Z');
  // His cold-atom work is in Atomic, Molecular and Optics (3107), read only for its cold-atom topics.
  assert.ok(f.works.some((w) => w.primary_topic?.id?.endsWith('T10425')), 'Cold Atom Physics and Bose-Einstein Condensates');
  assert.equal(TOPICS.T10425, 'quant-ph');
  assert.equal(fieldOf({ primary_topic: { id: 'https://openalex.org/T10682', subfield: { id: 'https://openalex.org/subfields/3107' } } }), null, 'the rest of 3107 is not read');
  const papers = f.works.map(oaPaper).filter((p) => p.cats.length).map((p) => ({ ...p, concepts: matcher.match(p) }));
  const topic = A.countTopic(papers, 'cold-atoms');
  const me = topic.get('A5032954061');
  assert.ok(me.n >= 20, `${me.n} cold-atom papers`);
  // Lead: one of the last two authors or corresponding (he is last on 1 of 23, one of the last two on 21).
  const first = f.works.find((w) => w.authorships.length === 10 && w.authorships[8]?.author?.id?.endsWith('A5032954061'));
  assert.ok(first && oaPaper(first).lead.includes('A5032954061'), 'second-to-last counts');
  const byId = Object.fromEntries(f.authors.map((a) => [a.id.replace(/.*\//, ''), A.openalexSignals(a, now)]));
  assert.equal(byId.A5032954061.first, 1996);
  const s = A.strictFaculty(byId.A5032954061, me, { now });
  assert.ok(s.ok && s.share >= 0.25, JSON.stringify(s));
  // The two DESY "Bloch" records (hep-ex) have no cold-atom papers.
  for (const id of ['A5107850197', 'A5107175056']) {
    assert.equal(topic.get(id), undefined);
    assert.ok(A.strictFaculty(byId[id], topic.get(id), { now }).fails.includes('topic'));
  }
  // Not repeated if already in the topic's INSPIRE list: same ORCID, or same name and country.
  const listed = A.inInspireList([{ name: 'Immanuel Bloch', country: 'DE', orcid: null }, { name: 'X Y', country: 'US', orcid: '0000-0002-0679-4759' }]);
  assert.equal(listed({ orcid: null, name: 'Immanuel Bloch', country: 'DE' }), true);
  assert.equal(listed({ orcid: '0000-0002-0679-4759', name: 'I. Bloch', country: 'FR' }), true);
  assert.equal(listed({ orcid: null, name: 'Immanuel Bloch', country: 'FR' }), false);
});

test('Phase 17: the sample is 30 people drawn at random, the same for the same seed; fewer when fewer are kept', () => {
  const list = Array.from({ length: 100 }, (_, i) => ({ key: `openalex:A${i}` }));
  const a = A.drawSample(list, 30, 7), b = A.drawSample([...list].reverse(), 30, 7), c = A.drawSample(list, 30, 8);
  assert.equal(a.length, 30);
  assert.equal(new Set(a.map((x) => x.key)).size, 30);
  assert.deepEqual(a, b, 'order of the list does not matter');
  assert.notDeepEqual(a, c);
  assert.equal(A.drawSample(list.slice(0, 12), 30, 7).length, 12);
});

test('Phase 17 approach: profile categories decide; else the topic papers\' cues; computational counts as theory', async () => {
  // Subir Sachdev: hep-th profile -> theory. A profile only in hep-ex or accelerator physics -> experiment.
  assert.deepEqual(A.personApproach(['hep-th'], { th: 0, ex: 5 }), ['theory']);
  assert.deepEqual(A.personApproach(['physics.acc-ph'], { th: 3, ex: 0 }), ['experiment'], 'SRF cavities');
  // cond-mat or quant-ph only (or both kinds, or none, or OpenAlex): the papers decide; equal -> both; no cue -> none.
  assert.deepEqual(A.personApproach(['cond-mat.str-el'], { th: 4, ex: 1 }), ['theory']);
  assert.deepEqual(A.personApproach(['hep-th', 'hep-ex'], { th: 1, ex: 3 }), ['experiment']);
  assert.deepEqual(A.personApproach([], { th: 2, ex: 2 }), ['theory', 'experiment']);
  assert.deepEqual(A.personApproach([], {}), []);
  // Paper cues: the job search's tagger on title and abstract (high or medium only).
  const { makeApproachTagger } = await import('../search/approach.mjs');
  const tagger = makeApproachTagger(await loadYaml('config/approach.yaml'));
  assert.equal(A.paperApproach(tagger, { title: 'Experimental realization of a Fermi-Hubbard quantum simulator', abstract: '' }), 'e');
  assert.equal(A.paperApproach(tagger, { title: 'A theory of the pseudogap', abstract: '' }), 't');
  assert.equal(A.paperApproach(tagger, { title: 'DMRG study of the t-J model', abstract: '' }), 't', 'computational');
  assert.equal(A.paperApproach(tagger, { title: 'The pseudogap', abstract: 'We compare with experiments.' }), '', 'one cue in the abstract is too weak');
  // Counted per person and topic, with lead papers.
  const m = A.countTopic([{ concepts: ['x'], authors: ['a', 'b'], lead: ['b'], ap: 'te' }, { concepts: ['x'], authors: ['a'], ap: 'e' }], 'x');
  assert.deepEqual([m.get('a'), m.get('b')].map(({ n, lead, th, ex }) => ({ n, lead, th, ex })), [{ n: 2, lead: 0, th: 1, ex: 2 }, { n: 1, lead: 1, th: 1, ex: 1 }]);
  // The page: chips, the URL parameter, the collapsed OpenAlex section below the list.
  const js = await readFile(new URL('../site/supervisors.js', import.meta.url), 'utf8');
  const html = await readFile(new URL('../site/supervisors.html', import.meta.url), 'utf8');
  assert.match(js, /p\.set\('ap', state\.ap\)/);
  assert.match(html, /<details class="oa" id="oa" hidden>\s*<summary>Also working on this \(career stage estimated from publications\)/);
  assert.ok(html.indexOf('id="people"') < html.indexOf('id="people-oa"'), 'below the INSPIRE list');
});

test('Phase 17 hand check: precision per topic counts "can\'t tell" as not; only counts and precision reach the config; marks are encrypted', async () => {
  const { precisionByTopic } = await import('../tools/supervisors-label/common.mjs');
  const { withPrecision, pack, unpack } = await import('../tools/supervisors-label/report.mjs');
  const people = [
    ...Array.from({ length: 30 }, (_, i) => ({ concept: 'cold-atoms', openalex: `A${i}`, name: `Cold ${i}`, lead: i < 10 ? 0.6 : 0.3 })),
    ...Array.from({ length: 30 }, (_, i) => ({ concept: 'stat-mech', openalex: `B${i}`, name: `Stat ${i}`, lead: 0.3 })),
  ];
  const marks = {};
  people.forEach((p, i) => { if (p.concept === 'cold-atoms') marks[`cold-atoms|${p.openalex}`] = i < 24 ? 'f' : i < 27 ? 'n' : 'u'; });
  people.slice(30, 50).forEach((p) => { marks[`stat-mech|${p.openalex}`] = 'f'; });
  const t = precisionByTopic({ people }, marks);
  assert.deepEqual([t['cold-atoms'].f, t['cold-atoms'].n, t['cold-atoms'].u, t['cold-atoms'].precision, t['cold-atoms'].passes], [24, 3, 3, 0.8, true], '24 of 30: exactly 80%');
  marks['cold-atoms|A0'] = 'u';
  assert.equal(precisionByTopic({ people }, marks)['cold-atoms'].passes, false, "one more can't tell: 23 of 30 fails");
  assert.deepEqual([t['stat-mech'].complete, t['stat-mech'].passes], [false, false], 'not finished: never ships');
  assert.equal(t['cold-atoms'].atLead[0.5].n, 10, 'information only: the people at a stricter lead share');

  const yaml = await readFile(new URL('../config/supervisors.yaml', import.meta.url), 'utf8');
  const out = withPrecision(yaml, t);
  assert.match(out, /^ {2}precision:\n {4}cold-atoms: \{ sampled: 30, precision: 0\.8 \}\n {4}stat-mech: \{ sampled: 30, precision: 1 \}\n/m);
  assert.match(out, /^ {2}ship: \[cold-atoms\]$/m);
  assert.ok(!/Cold 1|A1\b|B1\b/.test(out), 'no names or IDs');
  assert.equal(withPrecision(out, t), out, 'idempotent');
  const parsed = (await import('yaml')).parse(out);
  assert.deepEqual(parsed.openalex.ship, ['cold-atoms']);
  assert.ok(parsed.exclude && parsed.umbrellas.length, 'the rest of the file kept');

  // The marks file, encrypted with a key that stays local: the round trip gives it back; the ciphertext names nobody.
  const dir = await mkdtemp(path.join(tmpdir(), 'marks-'));
  const key = path.join(dir, 'k');
  await writeFile(key, 'not-a-real-key-0123456789abcdef');
  const plain = Buffer.from(JSON.stringify(marks));
  const b64 = pack(plain, key);
  assert.ok(Buffer.from(b64, 'base64').subarray(0, 8).toString() === 'Salted__');
  assert.ok(!b64.includes('cold-atoms') && !Buffer.from(b64, 'base64').toString('latin1').includes('cold-atoms'));
  assert.deepEqual(unpack(b64, key), plain);
});

test('Phase 17: every affiliation counts; the profile wins a tie; a tie of two or more papers goes to the newer ones', () => {
  const eq = (a, b) => a === b;
  const P = (...l) => l.map((ids, i) => ({ id: `p${i}`, date: `2026-${String(12 - i).padStart(2, '0')}-01`, ids }));
  const place = (list, { profile = [], rank = () => 1, wide = [] } = {}) => A.topicInstitute(list, eq, rank, wide, profile);
  // Listed second on every paper, and alone on one more: it wins.
  assert.deepEqual(place(P(['lab', 'uni'], ['lab', 'uni'], ['uni'])), { inst: 'uni', n: 3 });
  // Thomas Iadecola's last 2 years, newest first: Ames 7, Penn State 7, Iowa State (his profile) 4. Penn State is newer.
  const iad = P(['ames', 'iowa', 'psu', 'kitp'], ['psu'], ['ames', 'psu'], ['ames', 'psu'], ['psu'], ['psu'], ['psu'], ['ames'], ['ames', 'iowa'], ['iowa', 'ames'], ['ames', 'iowa']);
  assert.deepEqual(place(iad, { profile: ['iowa'], wide: [...iad, ...P(['ames'], ['ames']).map((p) => ({ ...p, id: `old${p.id}` }))] }), { inst: 'psu', n: 7 });
  // Andrew Millis: one paper, NYU first, Columbia (his profile) second.
  assert.deepEqual(place(P(['nyu', 'columbia']), { profile: ['columbia'] }), { inst: 'columbia', n: 1 });
  // Florian Marquardt: both on every recent paper, Erlangen on one more over the 5 years; the profile says Max Planck.
  const fm = P(['mpl', 'fau'], ['mpl', 'fau']);
  assert.deepEqual(place(fm, { wide: [...fm, { id: 'o', date: '2023-12-28', ids: ['fau'] }], profile: ['mpl'] }), { inst: 'mpl', n: 2 });
  // Angelo Nucciotti: the INFN section gives way to the university on the paper, but it is his profile's institute.
  const rank = (id) => (id === 'infn-mib' ? 0 : 1);
  assert.deepEqual(place(P(['unimib', 'infn-mib']), { rank }), { inst: 'unimib', n: 1 });
  assert.deepEqual(place(P(['unimib', 'infn-mib']), { rank, profile: ['infn-mib'] }), { inst: 'infn-mib', n: 1 });
  // Fewer papers than the winner: the profile does not win (a stale profile).
  assert.deepEqual(place(P(['new'], ['new', 'old']), { profile: ['old'] }), { inst: 'new', n: 2 });
  // Two current positions: the papers still choose between them, and a tie goes to the 5 years, not the newer (Siddiqi).
  assert.deepEqual(place(P(['yale'], ['yale', 'ucsb']), { profile: ['ucsb', 'yale'] }), { inst: 'yale', n: 2 });
  const sid = P(['lbnl'], ['lbnl', 'ucb'], ['ucb']);
  assert.deepEqual(place(sid, { profile: ['lbnl', 'ucb'], wide: [...sid, { id: 'o', date: '2022-01-01', ids: ['ucb'] }] }), { inst: 'ucb', n: 2 });
  // Companies and bodies that are no institute never win as "the profile".
  const pos = (inst) => ({ inst, rank: 'SENIOR', current: true });
  const instOf = (p) => ({ co: { type: 'Company', name: 'Co' }, hbni: { type: 'University', name: 'HBNI' }, imsc: { type: 'Research Center', name: 'IMSc' } })[p.inst];
  assert.deepEqual(A.profileInstitutes({ positions: ['co', 'hbni', 'imsc'].map(pos) }, { instOf, rank: (id) => (id === 'hbni' ? 0 : 1), umbrellaOnly: (n) => n === 'HBNI' }), ['imsc']);
});

test('Phase 17: an INFN section is one institute with its host university, and the university is shown', async () => {
  const cfg = await loadYaml('config/supervisors.yaml');
  const hosts = cfg.hostUniversities;
  // Section -> host physics department, by INSPIRE record id; hosts are never sections themselves.
  assert.equal(Object.keys(hosts).length, 27);
  for (const [s, h] of Object.entries(hosts)) { assert.match(s, /^\d+$/); assert.equal(typeof h, 'string'); assert.ok(!hosts[h], `${h} is a host, not a section`); }
  assert.deepEqual([hosts['902882'], hosts['909939'], hosts['902888']], ['903009', '907960', '903287'], 'Milano, Milano Bicocca, Trieste');
  for (const lab of ['902807', '905508', '903816', '906809', '909688']) assert.equal(hosts[lab], undefined, 'national laboratories and CNAF stay themselves');
  const im = makeInstitutionMatch({}, cfg.umbrellas);
  const R = 'Research Center', U = 'University', IT = 'IT';
  const insts = new Map(Object.entries({
    922207: { name: 'Istituto Nazionale di Fisica Nucleare', type: R, country: IT },
    902882: { name: 'Istituto Nazionale di Fisica Nucleare, Sezione di Milano', type: R, country: IT, parent: '922207' },
    903009: { name: 'Università degli Studi di Milano, Dipartimento di Fisica', type: U, country: IT, parent: '929424' },
    929424: { name: 'Università degli Studi di Milano', type: U, country: IT },
    909939: { name: 'Istituto Nazionale di Fisica Nucleare, Sezione di Milano Bicocca', type: R, country: IT, parent: '922207' },
    907960: { name: 'Università degli studi di  Milano Bicocca, Dipartimento di Fisica "G. Occhialini"', type: U, country: IT },
    902888: { name: 'Istituto Nazionale di Fisica Nucleare, Sezione di Trieste', type: R, country: IT, parent: '922207' },
    903287: { name: 'Università degli Studi di Trieste, Dipartimento di Fisica', type: U, country: IT },
    904416: { name: 'Scuola Internazionale Superiore di Studi Avanzati', type: U, country: IT },
  }));
  const same = makeSameInstitute(insts, im, hosts), rank = makeAffiliationRank(insts, im, cfg.peerBodies);
  // "degli Studi" says nothing about which university.
  const alike = (a, b) => im.same(im.sig(a), im.sig(b));
  assert.deepEqual([alike('Università degli Studi di Milano', 'Università degli studi di Milano Bicocca'), alike('Università degli Studi di Roma "La Sapienza"', 'Università degli Studi di Roma "Tor Vergata"'), alike('Università degli Studi di Padova', 'Università di Padova')], [false, false, true]);
  assert.deepEqual([same('902882', '903009'), same('902882', '929424'), same('902882', '909939'), same('902888', '904416')], [true, true, false, false]);
  const instOf = (p) => insts.get(hosts[p.inst] ?? p.inst) ?? null;
  const shown = (inst, papers, ownProfile) => {
    const rec = { positions: [{ inst, rank: 'SENIOR', current: true, institution: 'INFN' }], past: [] };
    const profile = A.profileInstitutes(rec, { instOf, rank, umbrellaOnly: im.umbrellaOnly });
    const pl = A.placePerson(rec, { topic: A.topicInstitute(papers.map((ids, i) => ({ id: `p${i}`, date: '2026-01-01', ids })), same, rank, [], profile), total: 9, instOf, same, ownProfile });
    return pl.skip ? pl : [displayInstitution(pl.inst, null, im), pl.rank, pl.mixed];
  };
  // Amariti: the University of Milan, rank kept. Nucciotti, whose profile passes only as "mainly": listed, at the university.
  assert.deepEqual(shown('902882', [['903009', '902882']], true), [insts.get('903009').name, 'SENIOR', null]);
  assert.deepEqual(shown('909939', [['907960', '909939']], false), [insts.get('907960').name, 'SENIOR', null]);
  // Only the section on the papers: still the university.
  assert.deepEqual(shown('902882', [['902882']], true), [insts.get('903009').name, 'SENIOR', null]);
  // On one paper the section still gives way to another institute: SISSA with INFN Trieste is SISSA (Calabrese).
  assert.equal(A.topicInstitute([{ id: 'a', date: '2026-01-01', ids: ['902888', '904416'] }], same, rank).inst, '904416');
});

test('display override: Masatoshi Sato at YITP in every topic; a warning once the INSPIRE record changes', async () => {
  const { staleOverrides } = await import('../tools/supervisors.mjs');
  const { overrides, umbrellas } = await loadYaml('config/supervisors.yaml');
  const o = overrides.find((x) => x.inspire === 1048035);
  assert.deepEqual([o.institution, o.reason], ['YITP, Kyoto University', 'INSPIRE record mixes several people named Masatoshi Sato']);
  const sato = { key: 'inspire:1048035', src: 'inspire', inspire: '1048035', name: 'Masatoshi Sato', inst: o.was, country: 'JP', norank: true, fromPapers: true, n: 6, total: 51, share: 'partly', latest: '2026-01-01' };
  const raw = (id, p) => ({ id, label: id, built: '2026-12-07T00:00:00Z', since: '2021-12-07', people: [p, { ...sato, key: 'inspire:1', inspire: '1', name: 'Someone Else' }] });
  const doc = (t, i) => ({ t, i, u: `https://example.org/${t}`, c: 'JP', cat: ['pd:h'], f: ['cond-mat'], d: '2027-03-01' });
  const docs = [doc('yitp', 'Kyoto University, Yukawa Institute for Theoretical Physics'), doc('aics', o.was)];
  for (const id of ['superconductivity', 'topological-phases']) {
    const { people: [me, other] } = shipConcept(raw(id, sato), { docs, built: '2026-12-07T00:00:00Z', overrides, umbrellas });
    assert.deepEqual([me.inst, me.fromPapers, me.jobs.map((j) => j.t)], ['YITP, Kyoto University', undefined, ['yitp']]);
    assert.deepEqual([other.inst, other.fromPapers, other.jobs.map((j) => j.t)], [o.was, true, ['aics']], 'nobody else changes');
    assert.ok(!JSON.stringify(me).includes('mixes'), 'the reason is never shipped');
  }
  const stale = (p) => staleOverrides([o], { a: raw('a', p), b: raw('b', p) });
  assert.deepEqual(stale(sato), []);
  assert.deepEqual(stale({ ...sato, total: 60 }), [], 'ordinary new papers: no warning');
  assert.match(stale({ ...sato, inst: 'Kyoto University' })[0], /the record changed .*"Kyoto University" now/);
  assert.match(stale({ ...sato, total: 20 })[0], /51 recent papers when added, 20 now/);
  assert.match(staleOverrides([o], { a: { people: [] } })[0], /in no topic's weekly data/);
});
