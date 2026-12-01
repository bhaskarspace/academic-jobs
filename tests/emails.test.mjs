import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildIndex } from '../search/build-index.mjs';
import { findEmails, indexLeaks, fixtureLeaks } from '../tools/check-emails.mjs';
import { snippet } from '../crawler/lib/text.mjs';

const P = (id, body) => ({
  id, title: 'Postdoc', body, url: `https://x/${id}`, sources: [{ source: 's', name: 'S', url: `https://x/${id}` }],
  categories: [{ category: 'postdoc', confidence: 'high' }], fields: [], snippet: '',
});
const BODY = 'Contact Adarsh Patri at adarshpatri@gmail.com, todo(at)nifs.ac.jp, chen_[at]_as.edu.tw or see https://phys.uni.edu/jobs and physics.iisc.ac.in.';

test('findEmails sees raw, URL-encoded and (at) forms, not the placeholder', () => {
  assert.deepEqual(findEmails('a.b@uni.edu x%40y.org todo(at)nifs.ac.jp placeholder@example.org 05%7Cplaceholder%40example.org'),
    ['a.b@uni.edu', 'x%40y.org', 'todo(at)nifs.ac.jp']);
});

test('the guard flags stripped addresses in an index', () => {
  const idx = { index: { adarshpatrigmailcom: [0, 1, 4], holographi: [0, 3, 1] }, docs: [] };
  assert.ok(indexLeaks(idx).some((l) => /adarshpatrigmailcom/.test(l)));
  assert.ok(indexLeaks(idx, { postings: [P('a', BODY)] }).some((l) => /holds adarshpatrigmailcom/.test(l)));
});

test('an index built from text with addresses has none', () => {
  const postings = [P('a', BODY)];
  const idx = JSON.parse(JSON.stringify(buildIndex(postings, {})));
  assert.deepEqual(indexLeaks(idx, { postings }), []);
  assert.ok(idx.index.contact, 'ordinary words are still indexed');
});

test('the fixtures hold no email addresses', async () => {
  assert.deepEqual(await fixtureLeaks('tests/fixtures'), []);
});

test('snippets drop email addresses (IIT Bhilai PI addresses, IITH "Email Id :" reached the index)', () => {
  const cases = [
    'Principal Investigator: Dr. A B, Associate Professor, IIT Bhilai, Chhattisgarh- 491001 pi@example.ac.in Co-Principal Investigator',
    'under the RAMP Program Email Id : office@example.ac.in Website: example.design',
    'apply to hod (at) example [dot] ac [dot] in or pi%40example.org or x_at_example.org',
  ];
  for (const t of cases) assert.deepEqual(findEmails(snippet(t)), [], snippet(t));
  assert.equal(snippet(cases[0]), 'Principal Investigator: Dr. A B, Associate Professor, IIT Bhilai, Chhattisgarh- 491001 Co-Principal Investigator');
  assert.equal(snippet('Assistant Professor at IIT (Physics) at 5 pm'), 'Assistant Professor at IIT (Physics) at 5 pm');
});

test('Phase 10: an address in a list title is removed; a file name with "@" is not an address', async () => {
  const { normalize } = await import('../crawler/lib/normalize.mjs');
  const p = normalize({ sourceId: 't', sourceName: 'NIT Raipur', title: 'Walk-in interview for JRF (Email: jrf.chem@nitrr.ac.in)', url: 'https://www.nitrr.ac.in/a.pdf' }, { categorize: () => [], fieldsOf: () => [], sourceName: 'NIT Raipur', today: '2026-12-01' });
  assert.equal(p.title, 'Walk-in interview for JRF');
  const { findEmails } = await import('../tools/check-emails.mjs');
  assert.deepEqual(findEmails('https://media.nitdelhi.ac.in/uploads/announcements/Recruitment/JRF%20Advt%20Nov2026@nitdelhi07eec522-5433-426a-a6ef-df1ebca6e0a5.pdf'), []);
  assert.equal(findEmails('write to jrf.chem@nitrr.ac.in').length, 1);
});
