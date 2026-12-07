#!/usr/bin/env node
// Phase 17: the labelling page for the OpenAlex samples. A local server (127.0.0.1 only):
//   node tools/supervisors-label/label.mjs [--port 4174]     then open http://127.0.0.1:4174/
// Put the sample first: gh run download <run id> -n openalex-sample-<run id> -D ~/.cache/academic-jobs/supervisors-label
// Each key saves your mark at once to marks.json in that folder (never in the repo). Homepages are looked up when a
// card is first shown, one request every 2 s with the project UA: the INSPIRE record's URLs (by its id), else the ORCID
// record's researcher URLs (that endpoint only: no emails are requested), cached in homepages.json.
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { UA } from '../../crawler/lib/http.mjs';
import { LABEL_DIR, MARKS, readJson, writeJson, markKey } from './common.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const port = Number(argv[argv.indexOf('--port') + 1]) || 4174;

const sample = await readJson('openalex-sample.json', null);
if (!sample) throw new Error(`No openalex-sample.json in ${LABEL_DIR}: download the branch run's artifact there first`);
const marks = await readJson('marks.json', {});
const homes = await readJson('homepages.json', {});

const safe = (u) => (typeof u === 'string' && /^https?:\/\//i.test(u) && !u.includes('@') ? u : null);
let next = 0; // the time the next request may start: reserved before waiting, so requests arriving together still queue
async function getJson(url, headers = {}) {
  const at = Math.max(Date.now(), next);
  next = at + 2000;
  if (at > Date.now()) await new Promise((r) => setTimeout(r, at - Date.now()));
  const res = await fetch(url, { headers: { 'user-agent': UA, accept: 'application/json', ...headers } });
  if (!res.ok) throw new Error(`${res.status}`);
  return res.json();
}
/** Homepage links for one person: the INSPIRE record's, else ORCID's researcher URLs; cached. */
async function homepages(p) {
  const key = p.openalex;
  if (homes[key]) return homes[key];
  const out = [];
  try {
    if (p.inspire) {
      const d = await getJson(`https://inspirehep.net/api/authors/${encodeURIComponent(p.inspire)}?fields=urls.value`);
      for (const u of d.metadata?.urls ?? []) if (safe(u.value)) out.push({ label: 'Homepage (INSPIRE)', url: u.value });
    }
    if (!out.length && p.orcid) {
      const d = await getJson(`https://pub.orcid.org/v3.0/${encodeURIComponent(p.orcid)}/researcher-urls`);
      for (const u of d['researcher-url'] ?? []) if (safe(u.url?.value)) out.push({ label: u['url-name'] ? `${u['url-name']} (ORCID)` : 'Homepage (ORCID)', url: u.url.value });
    }
  } catch (e) {
    console.error(`homepage lookup for ${p.name}: ${e.message}`);
    return [];
  }
  homes[key] = out;
  await writeJson('homepages.json', homes);
  return out;
}

const server = http.createServer(async (req, res) => {
  const send = (code, body, type = 'application/json') => { res.writeHead(code, { 'content-type': type, 'cache-control': 'no-store' }); res.end(body); };
  try {
    if (req.method === 'GET' && req.url === '/') return send(200, await readFile(path.join(HERE, 'label.html')), 'text/html; charset=utf-8');
    if (req.method === 'GET' && req.url === '/api/data') {
      return send(200, JSON.stringify({ built: sample.built, seed: sample.seed, lead: sample.lead, marks: MARKS, people: sample.people.map((p) => ({ ...p, key: markKey(p), mark: marks[markKey(p)] ?? null })) }));
    }
    if (req.method === 'GET' && req.url.startsWith('/api/home?')) {
      const key = new URL(req.url, 'http://x').searchParams.get('key');
      const p = sample.people.find((x) => markKey(x) === key);
      if (!p) return send(404, '[]');
      return send(200, JSON.stringify(await homepages(p)));
    }
    if (req.method === 'POST' && req.url === '/api/mark') {
      let raw = '';
      for await (const c of req) { raw += c; if (raw.length > 2000) return send(413, '{}'); }
      const { key, mark } = JSON.parse(raw);
      if (!sample.people.some((x) => markKey(x) === key)) return send(400, '{"error":"unknown person"}');
      if (mark === null) delete marks[key];
      else if (MARKS[mark]) marks[key] = mark;
      else return send(400, '{"error":"mark is f, n or u"}');
      await writeJson('marks.json', marks);
      return send(200, JSON.stringify({ ok: true, marked: Object.keys(marks).length, of: sample.people.length }));
    }
    send(404, '{}');
  } catch (e) {
    send(500, JSON.stringify({ error: e.message }));
  }
});
server.listen(port, '127.0.0.1', () => console.error(`Labelling ${sample.people.length} people: http://127.0.0.1:${port}/  (marks: ${path.join(LABEL_DIR, 'marks.json')})`));
