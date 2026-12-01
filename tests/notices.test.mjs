// Phase 10: announcement noise and corrigenda/addenda (crawler/lib/noise.mjs, crawler/lib/corrigenda.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { noiseKind } from '../crawler/lib/noise.mjs';
import { foldCorrigenda, isNotice, extensionDate, advertNo } from '../crawler/lib/corrigenda.mjs';
import { normalize } from '../crawler/lib/normalize.mjs';

test('announcement noise: tenders, quotations, GeM, EOIs, schedules and result lists are not postings', () => {
  const noise = {
    tender: ['Notice Inviting e-Tender for Annual Maintenance of Lifts', 'Tender for supply of chemicals – NIT No. 12/2026', 'Pre-bid meeting minutes for the HPC cluster',
      'Retender for AMC Service for Incubator Shaker', 'Bid for Empanelment of Civil Contractors at NIT Warangal', 'Repair Works to Gandhi (HOR) at NITW.',
      'Design, Supply, Installation, Testing and Commissioning of Power Management System', 'CATERING SERVICES TO INSTITUTE FOOD COURTS', 'Bid Due Date Extension for Licence to operate men\'s salon',],
    quotation: ['Quotation for printing of convocation brochures', 'NIQ - Purchase of Equipment (Laptop) under the DST-WISE-PDF project'],
    procurement: ['Procurement of a UV-Vis spectrophotometer through GeM', 'e-Procurement: Supply and installation of a glove box'],
    eoi: ['Expression of Interest (EOI) for empanelment of travel agencies', 'EOI for canteen services'],
    schedule: ['Schedule of interview for the post of JRF in Physics', 'Interview schedule – Project Assistant (ECE)', 'Schedule of selection process for the position of Accountant (Contractual)', 'Admit card for the written test'],
    process: ['List of Applicants who have successfully submitted online applications for recruitment to various posts', 'Notification regarding the cancellation of recruitment for the post of Assistant Registrar',
      'Notice regarding Written Test/ Interview for the post of Library Professional Trainee', 'Live link for Group B and Group C Technical vacant posts', 'Notice regarding Call for Interview Status for the Recruitment of Faculty Posts', 'Postponement of interviews for the selection of Junior Research Fellow (JRF)', 'status of Grievances for Eligible and Not Eligible candidates',
      'schedule and revised guidelines for the recruitment of Non-Teaching posts', 'Question Paper and Answer Keys for the exams held on 11/4/2026', 'Date of Written Test for the posts of Superintendent',
      'Details of Applications received after due date for Group B Positions', 'Notification regarding shortlisting of candidates for interview for the post of JRF',
      'Interview Notice of Eligible applicant for the post of Temporary faculty in ECE Department', 'Eligibility Status of the Applicants for the post of Temporary Faculty', 'Advertisement Cancellation Notice', 'Advertisement Cancellation Noitce',
      'Marks obtained in the written test for the post of Technical Assistant', 'Scheme and Syllabus of the Written Test for the Post of Assistant Librarian', 'Shortlisted of candidates called for personal interview'],
    result: ['Result of the walk-in interview held on 20.11.2026', 'List of shortlisted candidates for the post of Assistant Professor', 'Provisionally selected candidates for Ph.D. admission (January 2027)', 'Merit list – Project Associate-I', 'Selection List- Recruitment of Project Technical Staff-III (ICMR Project)', 'Mr X has been appointed as the JRF 01 (ME) against the advertisement', 'Final Result: JRF under SERB'],
  };
  for (const [kind, titles] of Object.entries(noise)) for (const t of titles) assert.equal(noiseKind(t), kind, t);
  for (const t of ['Advertisement for the post of Junior Research Fellow under SERB CRG project', 'Walk-in interview for Project Associate-I on 12.12.2026',
    'Project Fellow (PF) in Dept. WRD&M (Date and time for interview: December 10, 2026 at 15:00 Hrs.)', 'Call for Expressions of Interest: Postdoctoral Positions in Theoretical Particle Physics',
    'Advertisement for Expression of Interest (EoI) for engagement as a Consultant in a CSR funding project', 'Recruitment of Faculty on Contract Basis – NIT Calicut', 'Rolling advertisement for faculty positions at NIT Sikkim', 'NIT Calicut: Recruitment of Project Staff under DST-SERB'])
    assert.equal(noiseKind(t), null, t);
});

test('corrigenda: a notice folds into its advert by advert number or title; a bare notice with no advert is dropped', () => {
  const rows = [
    { title: 'Advertisement for Junior Research Fellow under SERB project, Advt. No. NITC/SRIC/JRF/12/2026', url: 'https://x/a.pdf', deadline: '2026-12-01' },
    { title: 'Corrigendum: Extension of last date for Advt. No. NITC/SRIC/JRF/12/2026 up to 15.12.2026', url: 'https://x/c.pdf' },
    { title: 'Recruitment of Project Associate-I under ISRO RESPOND project on hyperspectral imaging', url: 'https://x/b.pdf' },
    { title: 'Addendum to the advertisement for Project Associate-I (ISRO RESPOND hyperspectral imaging)', url: 'https://x/d.pdf' },
    { title: 'Corrigendum regarding the Hindi version of the faculty advertisement', url: 'https://x/e.pdf' },
    { title: 'Advertisement for JRF in Chemistry – last date extended to 20.12.2026', url: 'https://x/f.pdf' },
  ];
  const r = foldCorrigenda(rows);
  assert.equal(r.folded, 2);
  assert.equal(r.unmatched, 1, 'the Hindi-version corrigendum has no advert on the page');
  assert.deepEqual(r.rows.map((x) => x.url), ['https://x/a.pdf', 'https://x/b.pdf', 'https://x/f.pdf'], 'an advert row with an extension note stays a posting');
  assert.equal(r.rows[0].corrigenda[0].date, '2026-12-15');
  assert.equal(r.rows[1].corrigenda[0].url, 'https://x/d.pdf');
  assert.equal(isNotice({ title: 'Special Recruitment Drive for Assistant Professors (SC/ST/OBC-NCL/EWS) Corrigendum' }), false, 'IIT Goa: a trailing link label');
  // NIT Silchar: "Extension of the advertisement for recruitment …" folds into the advert by title.
  const sil = foldCorrigenda([
    { title: 'Applications are invited for Project Associate-I in the Department of Mechanical Engineering', url: 'https://x/a.pdf' },
    { title: 'Extension of the advertisement for recruitment Project Associate-I in the Department of Mechanical Engineering', url: 'https://x/b.pdf' },
  ]);
  assert.equal(sil.folded, 1);
  assert.equal(sil.rows.length, 1);
  assert.equal(sil.rows[0].corrigenda[0].url, 'https://x/b.pdf');
  assert.equal(advertNo('Rolling Advt. No. L-10/25-26 for faculty positions'), 'L-10/25-26');
  assert.equal(extensionDate('The last date for submission of online applications is extended up to 20th December 2026 (5 PM).'), '2026-12-20');
});

test('corrigenda: the newer date wins, from the notice title (high) or its PDF (medium, "?" on the card)', () => {
  const base = { source: 'x', sourceId: 'x:1', url: 'https://x/a.pdf', title: 'Junior Research Fellow', institution: 'NIT X', deadline: '2026-12-01' };
  const opts = { categorize: () => [], fieldsOf: () => [], sourceName: 'X', today: '2026-12-01' };
  const t = normalize({ ...base, corrigenda: [{ title: 'Corrigendum … up to 15.12.2026', url: 'https://x/c.pdf', date: '2026-12-15' }] }, opts);
  assert.equal(t.deadline, '2026-12-15');
  assert.deepEqual(t.deadlineInfo, { kind: 'deadline', confidence: 'high', from: 'corrigendum', was: '2026-12-01' });
  assert.equal(t.corrigenda[0].url, 'https://x/c.pdf');
  const p = normalize({ ...base, corrigenda: [{ title: 'Corrigendum', url: 'https://x/c.pdf', date: null }], corrigendumText: 'The last date is hereby extended till 22.12.2026.' }, opts);
  assert.equal(p.deadline, '2026-12-22');
  assert.equal(p.deadlineInfo.confidence, 'medium');
  const o = normalize({ ...base, corrigenda: [{ title: 'Corrigendum regarding eligibility', url: 'https://x/c.pdf', date: null }], corrigendumText: 'Read 55% as 60%.' }, opts);
  assert.equal(o.deadline, '2026-12-01', 'a corrigendum that changes no date leaves the deadline');
});

test('postedFromUrl: uniqid dates a row from its file name (NIT Silchar)', async () => {
  const { crawlListing } = await import('../crawler/lib/listing.mjs');
  const rows = () => [{ title: 'Applications are invited for Junior Research Fellow', pdfUrls: ['https://www.nits.ac.in/storage/CareerDocument/Career_6b06e2f1deb9a.pdf'] }];
  const http = { get: async (url) => ({ url, status: 200, body: '' }) };
  const src = { id: 't', url: 'https://www.nits.ac.in/recruitment-view-all', pdfs: false };
  const [dated] = await crawlListing({ ...src, postedFromUrl: 'uniqid' }, { http, log: () => {}, today: '2026-12-01' }, rows);
  assert.equal(dated.posted, '2026-11-25');
  const [plain] = await crawlListing(src, { http, log: () => {}, today: '2026-12-01' }, rows);
  assert.equal(plain.posted ?? null, null);
});

test('Phase 11: a corrigendum with no advert on its page matches one on another page of the institution', async () => {
  const { foldAcross } = await import('../crawler/lib/corrigenda.mjs');
  const items = {
    'sinp-notices': [],
    'sinp-projects': [
      { sourceId: 'p1', title: 'Advertisement for the post of Junior Research Fellow, Advt. No. SINP/Estt./Advt./R-05/2026', ref: 'SINP/Estt./Advt./R-05/2026' },
      { sourceId: 'p2', title: 'Walk-in interview for Research Associate in the Plasma Physics Division' },
    ],
    'iiser-pune-openings': [{ sourceId: 'x', title: 'Advertisement No. SINP/Estt./Advt./R-05/2026 elsewhere' }],
  };
  const inst = { 'sinp-notices': 'SINP', 'sinp-projects': 'SINP', 'iiser-pune-openings': 'IISER Pune' };
  const pending = {
    'sinp-notices': [
      { title: 'Corrigendum to Advt. No. SINP/Estt./Advt./R-05/2026', url: 'https://x/c1.pdf', pdfUrls: [], date: null },
      { title: 'Corrigendum: last date extended to 15.12.2026 for Research Associate, Plasma Physics Division', url: 'https://x/c2.pdf', pdfUrls: [], date: '2026-12-15' },
      { title: 'Corrigendum to Advt. No. SINP/Estt./Advt./R-99/2026', url: 'https://x/c3.pdf', pdfUrls: [], date: null },
    ],
  };
  const r = foldAcross(pending, items, (id) => inst[id]);
  assert.equal(r.matched, 2);
  assert.deepEqual(items['sinp-projects'][0].corrigenda.map((c) => [c.url, c.via]), [['https://x/c1.pdf', 'sinp-notices']], 'by advert number, within the institution only');
  assert.equal(items['sinp-projects'][1].corrigenda[0].date, '2026-12-15', 'by title; the date still extends the deadline');
  assert.equal(items['iiser-pune-openings'][0].corrigenda, undefined);
  assert.deepEqual(r.remaining['sinp-notices'].map((n) => n.url), ['https://x/c3.pdf']);
  // Run again (the notice kept in state): attached once, not twice.
  foldAcross(pending, items, (id) => inst[id]);
  assert.equal(items['sinp-projects'][0].corrigenda.length, 1);
});

test('Phase 11: corrigenda show on their advert card (titles and links, newest three, no addresses)', async () => {
  const { buildIndex, loadIndexConfig } = await import('../search/build-index.mjs');
  const p = {
    id: 'a', title: 'JRF in plasma physics', body: '', url: 'https://x/a', institution: 'SINP', fields: [], firstSeen: '2026-12-01T00:00:00Z',
    sources: [{ source: 's', name: 'SINP', url: 'https://x/a', sourceId: 's:a' }], categories: [{ category: 'phd', confidence: 'high' }], snippet: '',
    corrigenda: [{ title: 'Addendum 1', url: 'https://x/1.pdf' }, { title: 'Corrigendum (write to jrf@sinp.res.in)', url: 'https://x/2.pdf' }, { title: 'Addendum 3', url: null }, { title: 'Corrigendum 4', url: 'https://x/4.pdf' }],
  };
  const idx = buildIndex([p], { ...(await loadIndexConfig()), built: '2026-12-01T00:00:00Z' });
  assert.deepEqual(idx.docs[0].cg, [['Corrigendum (write to)', 'https://x/2.pdf'], ['Addendum 3', null], ['Corrigendum 4', 'https://x/4.pdf']]);
});
