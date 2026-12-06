// Phase 17: the hand check of OpenAlex "estimated faculty". Shared by label.mjs (the local labelling page) and
// report.mjs (precision per topic). Everything personal stays on your machine, in LABEL_DIR:
//   openalex-sample.json  the sample (the artifact `openalex-sample-<run id>` of a branch run of supervisors.yml)
//   marks.json            your marks: {"<concept>|<openalex id>": "f" | "n" | "u"}, saved at every key
//   homepages.json        homepage links looked up for the page (INSPIRE record, ORCID researcher URLs), cached
// Only how many people were checked per topic and the precision go into git (config/supervisors.yaml).
import { readFile, writeFile, rename, mkdir } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

export const LABEL_DIR = process.env.SUP_LABEL_DIR ?? path.join(os.homedir(), '.cache/academic-jobs/supervisors-label');
export const MARKS = { f: 'faculty or permanent', n: 'not', u: "can't tell" };
export const MIN_PRECISION = 0.8;

export async function readJson(file, fallback) {
  try { return JSON.parse(await readFile(path.join(LABEL_DIR, file), 'utf8')); } catch { return fallback; }
}
let writing = Promise.resolve();
/** Atomic write into LABEL_DIR, one at a time. */
export function writeJson(file, value) {
  writing = writing.then(async () => {
    await mkdir(LABEL_DIR, { recursive: true });
    const p = path.join(LABEL_DIR, file);
    await writeFile(`${p}.tmp`, `${JSON.stringify(value, null, 1)}\n`);
    await rename(`${p}.tmp`, p);
  });
  return writing;
}

export const markKey = (p) => `${p.concept}|${p.openalex}`;

/**
 * Precision per topic: the share of the sampled people marked faculty or permanent staff; "can't tell" counts as not
 * (decided 2026-12-05). A topic is complete when every sampled person is marked; it passes at MIN_PRECISION or more.
 * Also, for information only, the precision among the sampled people whose lead share reaches 0.33 and 0.5 (S stays
 * 0.25: a stricter S would need a fresh sample at that S, never these marks).
 * @returns {Object<string, {sampled, marked, f, n, u, precision, complete, passes, atLead: {0.33, 0.5}}>}
 */
export function precisionByTopic(sample, marks) {
  const out = {};
  for (const p of sample.people ?? []) {
    const t = (out[p.concept] ??= { sampled: 0, marked: 0, f: 0, n: 0, u: 0, rows: [] });
    t.sampled++;
    const m = marks[markKey(p)];
    if (m && MARKS[m]) { t.marked++; t[m]++; }
    t.rows.push({ lead: p.lead ?? 0, m });
  }
  for (const t of Object.values(out)) {
    t.precision = t.marked ? t.f / t.marked : null;
    t.complete = t.marked === t.sampled;
    t.passes = t.complete && t.precision >= MIN_PRECISION - 1e-9;
    t.atLead = {};
    for (const s of [0.33, 0.5]) {
      const r = t.rows.filter((x) => x.lead >= s && x.m);
      t.atLead[s] = { n: r.length, precision: r.length ? r.filter((x) => x.m === 'f').length / r.length : null };
    }
    delete t.rows;
  }
  return out;
}
