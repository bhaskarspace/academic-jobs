import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeApproachTagger } from '../search/approach.mjs';
import { loadYaml } from '../crawler/lib/config.mjs';

// Short excerpts of live postings (2026-11-22) whose tags were wrong in Phase 2.
const tag = makeApproachTagger(await loadYaml('config/approach.yaml'));
const tags = (p) => Object.fromEntries(tag(p).map((a) => [a.approach, a.confidence]));

test('UCSD theoretical cond-mat: Theory, not just Computational?', () => {
  const t = tags({
    title: 'Postdoctoral Scholar at University of California San Diego',
    unit: 'University of California, San Diego, Theoretical Physics',
    body: 'The Department of Physics invites applications for a postdoctoral position in theoretical condensed matter physics. Topics: quantum geometry; quantum many-body numerics (especially tensor network methods).',
  });
  assert.equal(t.theory, 'high');
});

test('Academia Sinica Quantum Matter Theory Group: Theory from the group name', () => {
  const t = tags({ title: 'Postdoc', unit: 'Academia Sinica, Quantum Matter Theory Group, Institute of Physics', body: 'The research topics cover quantum phenomena in nanoscale systems.' });
  assert.deepEqual(t, { theory: 'high' });
});

test('IHES "Postdoctoral position in Physics": Theory, high', () => {
  const t = tags({ title: 'Postdoctoral position in Physics', unit: 'IHES, Bures-sur-Yvette', body: 'IHES is advertising one post-doctoral position in theoretical physics with a starting date in the fall 2027.' });
  assert.equal(t.theory, 'high');
});

test('Florida theoretical/computational QI: no Experimental from the department blurb', () => {
  const t = tags({
    title: 'Postdoctoral Associate in Theoretical and computational quantum information',
    unit: 'University of Florida, Department of Physics',
    body: 'A position in theoretical and computational quantum information science and condensed matter physics. The department has faculty across theory and experiment and operates the Microkelvin Laboratory.',
  });
  assert.equal(t.theory, 'high');
  assert.equal(t.computational, 'high');
  assert.ok(!t.experimental, JSON.stringify(t));
});

test('an explicit experimental phrase still tags a theory posting', () => {
  const t = tags({ title: 'Postdoc in theoretical physics', body: 'The candidate will also join an experimental group and work hands-on with the apparatus.' });
  assert.equal(t.theory, 'high');
  assert.ok(t.experimental);
});

test('an Experimental title at a theory-named institute stays experimental', () => {
  const t = tags({ title: 'Postdoctoral Position in Experimental Particle Physics', unit: 'Beijing, Inst. Theor. Phys.', body: 'Detector R&D.' });
  assert.equal(t.experimental, 'high');
  assert.ok(!t.theory);
});

// Phase 12: the 26 hand-labelled cards (trimmed). The computational tag must agree with the labels except on the four
// documented borderline cards, and its precision/recall must not fall below the Phase 12 numbers (a small sample).
test('computational tag on the 26 labelled cards: resource sentences and unit names do not count; method cues do', async () => {
  const { readFile } = await import('node:fs/promises');
  const tagger = tag;
  const { cards } = JSON.parse(await readFile(new URL('./fixtures/approach/labelled.json', import.meta.url), 'utf8'));
  assert.equal(cards.length, 26);
  const KNOWN = {
    pd33f4ed5cf47: 'FP: machine learning applications in an experimental HEP post',
    p82edf98c7f79: 'FP: "computational physics" in a list of the institute\'s preferred fields',
    p0e8c17f9361b: 'FP: numerical methods and research code in an engineer post labelled experimental',
    pc5f749077740: 'FN: an analog quantum simulator built in a cleanroom (probably a labelling slip)',
  };
  let tp = 0, fp = 0, fn = 0;
  const wrong = [];
  for (const c of cards) {
    const got = tagger({ title: c.title, body: c.excerpt, unit: c.institution }).some((t) => t.approach === 'computational');
    const want = c.labels.includes('computational');
    if (got && want) tp++; else if (got) fp++; else if (want) fn++;
    if (got !== want) wrong.push(c.id);
  }
  assert.deepEqual(wrong.sort(), Object.keys(KNOWN).sort());
  assert.ok(tp / (tp + fp) >= 0.66 && tp / (tp + fn) >= 0.85, `precision ${tp}/${tp + fp}, recall ${tp}/${tp + fn}`);
});

test('computational: a cue inside a resource sentence or a unit name does not count', () => {
  const comp = (body) => tag({ title: 'Postdoc', body }).some((x) => x.approach === 'computational');
  assert.ok(!comp('You will have access to world-class computational and AI resources. The group studies holography.'));
  assert.ok(!comp('The Department of Computational and Data Sciences hosts the position. Work on string theory.'));
  assert.ok(comp('The project involves code development for tensor-network methods.'));
  assert.ok(comp('Experience with numerical simulations and GPU programming.'));
});
