// Phase 9: the headless browser's rules, without launching Chromium (crawler/lib/browser.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { allowRequest, isChallenge, browserUA } from '../crawler/lib/browser.mjs';
import { UA } from '../crawler/lib/http.mjs';
import { readFile } from 'node:fs/promises';

const http = (blocked = []) => ({ robotsBlock: async (u) => (blocked.some((b) => u.includes(b)) ? 'disallowed' : null) });

test('a rendered page loads only its document, scripts and data requests', async () => {
  for (const type of ['document', 'script', 'xhr', 'fetch']) assert.equal((await allowRequest({ url: 'https://www.iittp.ac.in/x', type }, http())).ok, true, type);
  for (const type of ['image', 'font', 'media', 'stylesheet', 'websocket', 'manifest', 'other']) {
    assert.deepEqual(await allowRequest({ url: 'https://www.iittp.ac.in/x', type }, http()), { ok: false, why: 'type' }, type);
  }
});

test('analytics and robots-disallowed requests are blocked', async () => {
  for (const url of ['https://www.googletagmanager.com/gtag/js?id=G-1', 'https://www.google-analytics.com/collect', 'https://static.hotjar.com/c/h.js', 'https://www.clarity.ms/tag/x']) {
    assert.equal((await allowRequest({ url, type: 'script' }, http())).why, 'analytics', url);
  }
  assert.deepEqual(await allowRequest({ url: 'https://www.iitp.ac.in/api/vacancies', type: 'fetch' }, http(['/api/'])), { ok: false, why: 'robots' });
  assert.equal((await allowRequest({ url: 'data:image/png;base64,AAAA', type: 'image' }, http())).ok, true, 'inline data is not a request');
  // Stylesheets only on a source's opt-in (render.styles); fonts and images never.
  assert.equal((await allowRequest({ url: 'https://ep.iitb.ac.in/x.css', type: 'stylesheet' }, http(), { styles: true })).ok, true);
  assert.equal((await allowRequest({ url: 'https://ep.iitb.ac.in/x.woff2', type: 'font' }, http(), { styles: true })).ok, false);
  assert.equal((await allowRequest({ url: 'https://ep.iitb.ac.in/x.css', type: 'stylesheet' }, http(['x.css']), { styles: true })).why, 'robots');
});

test('a bot challenge is recognised (it means link-out); an ordinary page or error is not', () => {
  assert.equal(isChallenge(403, { server: 'cloudflare', 'cf-ray': 'x' }, '<title>Just a moment...</title>'), 'HTTP 403');
  assert.equal(isChallenge(200, { 'cf-mitigated': 'challenge' }, ''), 'cf-mitigated');
  assert.equal(isChallenge(200, {}, '<html><head><title>Attention Required! | Cloudflare</title>'), 'challenge page');
  assert.equal(isChallenge(200, { server: 'nginx' }, '<title>IIT Tirupati</title>'), null);
  assert.equal(isChallenge(500, { server: 'nginx' }, '<title>Application Server Error</title> This browser is not supported'), null, 'IITB IRCC: a plain refusal, an HTTP error');
});

test('the browser identifies itself (Googlebot-style UA with our name) and never keeps a context', async () => {
  const src = await readFile(new URL('../crawler/lib/browser.mjs', import.meta.url), 'utf8');
  assert.match(src, /newContext\(\{ userAgent: browserUA\(b\.version\(\)\),/);
  assert.equal(browserUA('156.0.8078.4'), 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; academic-jobs/0.1; +https://github.com/bhaskarspace/academic-jobs/issues) Chrome/156.0.8078.4 Safari/537.36');
  assert.doesNotMatch(browserUA('1'), /HeadlessChrome|@/);
  // Node fetches never send the browser string.
  const http = await readFile(new URL('../crawler/lib/http.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(http, /browserUA|Mozilla/);
  assert.doesNotMatch(src, /storageState|launchPersistentContext|userDataDir/);
  assert.match(src, /finally \{[^}]*ctx\.close\(\)/s);
  assert.doesNotMatch(UA, /HeadlessChrome|Mozilla|@/);
});
