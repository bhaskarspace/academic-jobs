#!/usr/bin/env node
// Build the static site into dist/:
//   dist/index.html, dist/styles.css, dist/app.js (bundled with esbuild)
//   dist/data/index.json      search index built from .out/postings.json, without the PDF/OCR terms (loads first)
//   dist/data/index-pdf.json  the PDF/OCR terms, merged in the browser once loaded (search/query.js mergePdfIndex)
//   dist/data/version.json the build time alone, for the page to tell a cached index from the latest crawl
//   dist/sw.js             service worker (site/sw.js): the index from the browser's cache, then refreshed
//   dist/data/health.json  last crawl's per-source report
//   dist/supervisors/      "Find a supervisor" (Phase 15): the weekly data (--supervisors DIR, the supervisors-data
//                          branch) joined with today's open positions (tools/supervisors.mjs)
//   dist/data/variant-candidates.yaml  variant pairs for review (also .out/variant-candidates.yaml)
// Usage: node tools/build.mjs [--postings .out/postings.json] [--health .out/health.json] [--out dist] [--supervisors .supervisors]
import { build } from 'esbuild';
import { copyFile, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { buildIndex, loadIndexConfig, variantCandidates, variantCandidatesYaml } from '../search/build-index.mjs';
import { loadConfig } from '../crawler/lib/config.mjs';

const argv = process.argv.slice(2);
const opt = (n, d) => { const i = argv.indexOf(`--${n}`); return i >= 0 ? argv[i + 1] : d; };
const out = opt('out', 'dist');
const postingsFile = opt('postings', '.out/postings.json');
const healthFile = opt('health', '.out/health.json');
const supervisorsDir = opt('supervisors', '.supervisors');

await rm(out, { recursive: true, force: true });
await mkdir(path.join(out, 'data'), { recursive: true });

// Link-outs are bundled into app.js, so they show even when the index can't load.
const cfgAll = await loadConfig();
const linkouts = {
  boards: (cfgAll.linkouts.boards ?? []).map(({ name, search, home, why }) => ({ name, search, home, why })),
  static: [...(cfgAll.linkouts.static ?? []),
    ...cfgAll.sources.filter((s) => s.adapter === 'link-out').map((s) => ({ name: s.name, url: s.url, why: s.note }))],
};
await build({
  entryPoints: ['site/app.js', 'site/status.js', 'site/supervisors.js'],
  define: { __LINKOUTS__: JSON.stringify(linkouts) },
  bundle: true,
  minify: true,
  format: 'esm',
  target: ['es2020'],
  outdir: out,
  logLevel: 'warning',
});
for (const f of ['index.html', 'status.html', 'supervisors.html', 'styles.css']) await copyFile(path.join('site', f), path.join(out, f));

const { built, postings } = JSON.parse(await readFile(postingsFile, 'utf8'));
const cfg = await loadIndexConfig();
const idx = buildIndex(postings, { ...cfg, built });
const unmapped = [...new Set(idx.docs.filter((d) => d.c && !d.rn).map((d) => d.c))];
if (unmapped.length) console.error(`regions: no region for country code(s) ${unmapped.join(', ')} (config/regions.yaml)`);
const json = JSON.stringify(idx.split.core);
const pdfJson = JSON.stringify(idx.split.pdf);
await writeFile(path.join(out, 'data', 'index.json'), json);
await writeFile(path.join(out, 'data', 'index-pdf.json'), pdfJson);
await writeFile(path.join(out, 'data', 'version.json'), JSON.stringify({ built }));
// The service worker's shell cache is named after the page files, so a deploy that changes them replaces it.
const { createHash } = await import('node:crypto');
const shellHash = createHash('sha256');
for (const f of ['index.html', 'status.html', 'supervisors.html', 'styles.css', 'app.js', 'status.js', 'supervisors.js']) shellHash.update(await readFile(path.join(out, f)));
const swVersion = shellHash.digest('hex').slice(0, 12);
await writeFile(path.join(out, 'sw.js'), (await readFile('site/sw.js', 'utf8')).replace('__VERSION__', swVersion));
const review = variantCandidatesYaml(variantCandidates(idx, { rejected: cfg.notVariants }), built);
await writeFile(path.join(out, 'data', 'variant-candidates.yaml'), review);
await mkdir(path.dirname(postingsFile), { recursive: true });
await writeFile(path.join(path.dirname(postingsFile), 'variant-candidates.yaml'), review);
try { await copyFile(healthFile, path.join(out, 'data', 'health.json')); } catch { /* optional */ }

// Find a supervisor: the weekly data joined with today's open positions (empty index when there is no data yet).
const { writeSupervisors, topicFields } = await import('./supervisors.mjs');
const conceptsYaml = (await (await import('../crawler/lib/config.mjs')).loadYaml('concepts/physics.yaml')) ?? {};
const supCfg = (await (await import('../crawler/lib/config.mjs')).loadYaml('config/supervisors.yaml')) ?? {};
const sup = await writeSupervisors({
  dataDir: supervisorsDir, outDir: path.join(out, 'supervisors'), docs: idx.docs, built,
  config: {
    exclude: supCfg.exclude ?? [], overrides: supCfg.overrides ?? [], regions: cfg.regions, aliases: cfgAll.institutions?.aliases ?? {}, umbrellas: supCfg.umbrellas ?? [], names: supCfg.displayNames ?? {}, bodyPostings: supCfg.bodyPostings ?? [],
    openalex: Array.isArray(supCfg.openalex?.ship) ? supCfg.openalex.ship : [], topics: topicFields(conceptsYaml.concepts ?? {}, supCfg.concepts ?? {}),
  },
});
console.error(`supervisors: ${sup.concepts.length ? sup.concepts.map((c) => `${c.id} ${c.n}`).join(', ') : 'no data yet'}`);
// An override whose INSPIRE record changed: an annotation on the Actions run, so it is seen and can be removed.
for (const w of sup.warnings) console.error(`${process.env.GITHUB_ACTIONS ? '::warning title=Supervisor override::' : 'warning: '}${w}`);

const appSize = (await readFile(path.join(out, 'app.js'))).length;
const { gzipSync } = await import('node:zlib');
const mb = (s) => `${(s.length / 1e6).toFixed(2)} MB (${(gzipSync(s).length / 1e6).toFixed(2)} MB gzipped)`;
console.error(`dist: app.js ${(appSize / 1024).toFixed(1)} KB, index ${mb(json)} (${idx.split.core.docs.length} open postings) + deferred part ${mb(pdfJson)} (PDF/OCR terms, ${idx.n - idx.split.core.docs.length} expired or removed), ${idx.n} postings; sw.js ${swVersion}`);
