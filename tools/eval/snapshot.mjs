#!/usr/bin/env node
// Phase 12: freeze the corpus the labels refer to. The postings (with advert text) stay outside git, in EVAL_DIR
// (~/.cache/academic-jobs/eval); eval/snapshot.json records only the file name, its sha256, the counts and the state
// commit the IDs came from.
//
//   node tools/eval/snapshot.mjs                  crawl every source (dry: no state written), with the IDs of the live
//                                                 `state` branch, then freeze the result
//   node tools/eval/snapshot.mjs --postings f     freeze an existing postings.json instead
//
// The crawl is a normal polite crawl (crawler/run.mjs --all --dry) using a crawl cache under EVAL_DIR, so a second run
// is mostly conditional requests.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { EVAL_DIR, ROOT } from './rank.mjs';

const argv = process.argv.slice(2);
const opt = (n) => { const i = argv.indexOf(`--${n}`); return i >= 0 ? argv[i + 1] : null; };
const git = (...a) => execFileSync('git', a, { cwd: ROOT, encoding: 'utf8' }).trim();

await mkdir(EVAL_DIR, { recursive: true });
let postingsFile = opt('postings');
let stateCommit = null;
if (!postingsFile) {
  const stateDir = path.join(EVAL_DIR, 'state');
  await rm(stateDir, { recursive: true, force: true });
  await mkdir(stateDir, { recursive: true });
  git('fetch', '--depth=1', 'origin', 'state');
  stateCommit = git('rev-parse', 'FETCH_HEAD');
  execFileSync('sh', ['-c', `git archive FETCH_HEAD | tar -x -C "${stateDir}"`], { cwd: ROOT });
  const out = path.join(EVAL_DIR, 'out');
  console.error(`crawling every source (dry) with state ${stateCommit.slice(0, 12)}; this takes 15-25 minutes`);
  execFileSync(process.execPath, ['crawler/run.mjs', '--all', '--dry', '--state', stateDir, '--cache', path.join(EVAL_DIR, 'crawl-cache'), '--out', out],
    { cwd: ROOT, stdio: ['ignore', 'inherit', 'inherit'] });
  postingsFile = path.join(out, 'postings.json');
}
const raw = await readFile(postingsFile);
const { built, postings } = JSON.parse(raw);
const sha256 = createHash('sha256').update(raw).digest('hex');
const file = `snapshot-${built.slice(0, 10)}-${sha256.slice(0, 8)}.json`;
await writeFile(path.join(EVAL_DIR, file), raw);
const meta = {
  file, sha256, built, postings: postings.length,
  sources: new Set(postings.flatMap((p) => p.sources.map((s) => s.source))).size,
  stateCommit,
  note: 'Postings with advert text live outside git, in EVAL_DIR (default ~/.cache/academic-jobs/eval). Only this record is committed.',
};
await writeFile(path.join(ROOT, 'eval/snapshot.json'), `${JSON.stringify(meta, null, 2)}\n`);
console.log(`froze ${postings.length} postings (built ${built}) as ${path.join(EVAL_DIR, file)}`);
