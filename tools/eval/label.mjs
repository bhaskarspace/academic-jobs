#!/usr/bin/env node
// Phase 12: the labelling page. A local server (127.0.0.1 only) that shows the pooled postings of each query from the
// frozen snapshot and saves every judgement at once to eval/judgements.json (posting IDs and grades, no advert text).
//   node tools/eval/label.mjs [--port 4173]      then open http://127.0.0.1:4173/
// Postings are shuffled per query (by a hash of query and posting), so nothing tells which variant found them.
import http from 'node:http';
import { createHash } from 'node:crypto';
import { readFile, writeFile, rename } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ROOT, loadSnapshot } from './rank.mjs';
import { labelQueries, readJson } from './pool.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const port = Number(argv[argv.indexOf('--port') + 1]) || 4173;
const JUDGEMENTS = path.join(ROOT, 'eval/judgements.json');
const GRADES = new Set([0, 1, 2]);
const TAGS = new Set(['theory', 'computational', 'experimental']);

const snap = await loadSnapshot();
const queries = await labelQueries(); // eval/queries.yaml `label:` order
const poolFile = await readJson('eval/pool.json', null);
if (!poolFile) throw new Error('eval/pool.json missing: run node tools/eval/pool.mjs first');
if (poolFile.snapshot !== snap.meta.sha256) console.error('warning: eval/pool.json was pooled from another snapshot; re-run tools/eval/pool.mjs');

const squash = (s, n) => { const t = String(s ?? '').replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n)} …` : t; };
function card(id) {
  const p = snap.byId.get(id);
  if (!p) return { id, missing: true, title: '(not in this snapshot)' };
  const body = squash(p.body, 900);
  return {
    id, title: p.title, url: p.url ?? p.sources?.[0]?.url ?? null,
    where: [p.institution, p.city, p.country].filter(Boolean).join(' · '),
    deadline: p.deadline ?? (p.rolling ? 'rolling' : null),
    cats: (p.categories ?? []).map((c) => c.category).join(', '),
    fields: (p.fields ?? []).join(', '),
    via: (p.sources ?? []).map((s) => s.name).join(' + '),
    snippet: p.snippet ?? '',
    excerpt: body.length >= 300 ? body : squash(`${body} ${p.pdfText ?? ''} ${p.ocrText ?? ''}`, 900),
  };
}
const order = (qid, ids) => [...ids].sort((a, b) => {
  const h = (x) => createHash('sha1').update(`${qid}\u0000${x}`).digest('hex');
  return h(a) < h(b) ? -1 : 1;
});

async function load() {
  const j = await readJson('eval/judgements.json', null);
  return j ?? { snapshot: snap.meta.sha256, queries: {}, approach: {}, stale: {} };
}
let writing = Promise.resolve();
function save(j) {
  writing = writing.then(async () => {
    const tmp = `${JUDGEMENTS}.tmp`;
    await writeFile(tmp, `${JSON.stringify(j, null, 1)}\n`);
    await rename(tmp, JUDGEMENTS);
  });
  return writing;
}

const server = http.createServer(async (req, res) => {
  const send = (code, body, type = 'application/json') => { res.writeHead(code, { 'content-type': type, 'cache-control': 'no-store' }); res.end(body); };
  try {
    if (req.method === 'GET' && req.url === '/') return send(200, await readFile(path.join(HERE, 'label.html')), 'text/html; charset=utf-8');
    if (req.method === 'GET' && req.url === '/api/data') {
      const j = await load();
      return send(200, JSON.stringify({
        snapshot: { built: snap.meta.built, postings: snap.meta.postings },
        queries: queries.filter((q) => poolFile.queries[q.id]).map((q) => ({
          ...q, pooledFor: poolFile.queries[q.id].query,
          items: order(q.id, poolFile.queries[q.id].ids).map(card),
          labels: j.queries[q.id]?.query === q.query ? j.queries[q.id].labels : {},
        })),
        approach: { items: order('approach', poolFile.approach).map(card), labels: j.approach ?? {} },
      }));
    }
    if (req.method === 'POST' && req.url === '/api/label') {
      let raw = '';
      for await (const c of req) { raw += c; if (raw.length > 10_000) return send(413, '{}'); }
      const m = JSON.parse(raw);
      const j = await load();
      j.snapshot = snap.meta.sha256;
      if (m.kind === 'query') {
        const q = queries.find((x) => x.id === m.qid);
        if (!q || !poolFile.queries[q.id]?.ids.includes(m.id)) return send(400, '{"error":"unknown query or posting"}');
        j.queries[q.id] ??= { query: q.query, labels: {} };
        j.queries[q.id].query = q.query;
        if (m.grade == null) delete j.queries[q.id].labels[m.id];
        else if (GRADES.has(m.grade)) j.queries[q.id].labels[m.id] = m.grade;
        else return send(400, '{"error":"grade is 0, 1 or 2"}');
      } else if (m.kind === 'approach') {
        if (!poolFile.approach.includes(m.id)) return send(400, '{"error":"unknown posting"}');
        j.approach ??= {};
        if (m.tags == null) delete j.approach[m.id];
        else if (Array.isArray(m.tags) && m.tags.every((t) => TAGS.has(t))) j.approach[m.id] = [...new Set(m.tags)].sort();
        else return send(400, '{"error":"tags: theory, computational, experimental"}');
      } else return send(400, '{"error":"kind"}');
      await save(j);
      return send(200, '{"ok":true}');
    }
    send(404, '{}');
  } catch (e) {
    send(500, JSON.stringify({ error: String(e.message) }));
  }
});
server.listen(port, '127.0.0.1', () => console.log(`labelling page: http://127.0.0.1:${port}/  (Ctrl-C to stop; every label is saved as you go)`));
