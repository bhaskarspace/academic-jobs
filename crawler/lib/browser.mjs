// Headless Chromium for sources marked `adapter: js-rendered` (Phase 9): pages whose list exists only
// after the page's own JavaScript runs (data compiled into a bundle, or loaded by a call that needs the
// ordinary session cookie every visitor gets). Launched on first use, so a run without such a source
// never starts a browser; closed by crawler/run.mjs at the end.
//
// The same rules as crawler/lib/http.mjs:
//   - our User-Agent (never HeadlessChrome's or a browser's);
//   - robots.txt checked for the page and for every script and data request it makes;
//   - the page load runs in the host's queue (per-host gap, crawl-delay);
//   - only the document, its scripts and its data requests (xhr/fetch) load; images, fonts, media,
//     stylesheets and analytics are blocked;
//   - a fresh browser context per page: no cookies or storage kept between pages or runs, no logins.
//     A cookie the site sets for every visitor lives only for that page load.
//   - a bot challenge (Cloudflare and the like) is an error (BOT_CHALLENGE): such a site is a link-out.
import { UA, HttpError, Aborted, RobotsDisallowed } from './http.mjs';

const LOAD_TYPES = new Set(['document', 'script', 'xhr', 'fetch']);
const ANALYTICS = /(google-analytics|googletagmanager|googlesyndication|doubleclick|gtag\/js|analytics\.|facebook\.net|connect\.facebook|hotjar|clarity\.ms|matomo|piwik|plausible\.io|segment\.(io|com)|newrelic|nr-data\.net|mc\.yandex|mixpanel|amplitude|statcounter|histats|addthis|sharethis)/i;
const CHALLENGE = /just a moment|attention required|checking your browser|cf-chl|challenge-platform|captcha|ddos protection|access denied by security/i;

let launching = null;

export async function browser() {
  launching ??= import('playwright').then(({ chromium }) => chromium.launch({ headless: true }));
  return launching;
}

export async function closeBrowser() {
  if (!launching) return;
  const b = await launching.catch(() => null);
  launching = null;
  await b?.close().catch(() => {});
}

export class BotChallenge extends Error {
  constructor(url, why) { super(`bot challenge at ${url} (${why}): link-out`); this.code = 'BOT_CHALLENGE'; }
}

/** Is a response a bot challenge rather than the page? */
export function isChallenge(status, headers, html) {
  if (headers['cf-mitigated'] === 'challenge') return 'cf-mitigated';
  if ([403, 429, 503].includes(status) && (/cloudflare|ddos-guard|sucuri|akamai/i.test(headers.server ?? '') || CHALLENGE.test(html.slice(0, 5000)))) return `HTTP ${status}`;
  if (/<title>\s*(just a moment|attention required)/i.test(html)) return 'challenge page';
  return null;
}

/** The request filter: what a rendered page may load. Exported for tests. */
export async function allowRequest({ url, type }, http) {
  if (!/^https?:/i.test(url)) return { ok: true };               // data:, blob:
  if (!LOAD_TYPES.has(type)) return { ok: false, why: 'type' };
  if (ANALYTICS.test(url)) return { ok: false, why: 'analytics' };
  if (await http.robotsBlock(url)) return { ok: false, why: 'robots' };
  return { ok: true };
}

/**
 * Render a page. Returns { url, status, body, captured } where body is the rendered HTML, or with
 * `capture` (a regex for a data request's URL) the text of the first such response.
 * @param {object} o
 * @param {import('./http.mjs').Http} o.http
 * @param {string} [o.waitFor]  CSS selector that appears once the list has rendered
 * @param {string} [o.capture]  regex: wait for this data response and return its body
 * @param {number} [o.timeoutMs]
 */
export async function render(url, { http, waitFor, capture, timeoutMs = 45_000, signal, log = () => {} }) {
  const why = await http.robotsBlock(url);
  if (why) throw new RobotsDisallowed(url, why);
  return http.slot(url, async () => {
    if (signal?.aborted) throw new Aborted(url);
    const b = await browser();
    const ctx = await b.newContext({ userAgent: UA, serviceWorkers: 'block', acceptDownloads: false, locale: 'en-IN', javaScriptEnabled: true });
    const blocked = { type: 0, analytics: 0, robots: 0 };
    const onAbort = () => ctx.close().catch(() => {});
    signal?.addEventListener('abort', onAbort, { once: true });
    try {
      await ctx.route('**/*', async (route) => {
        const req = route.request();
        const v = await allowRequest({ url: req.url(), type: req.resourceType() }, http).catch(() => ({ ok: false, why: 'robots' }));
        if (v.ok) return route.continue();
        blocked[v.why]++;
        return route.abort('blockedbyclient');
      });
      const page = await ctx.newPage();
      page.setDefaultTimeout(timeoutMs);
      const re = capture ? new RegExp(capture, 'i') : null;
      const got = re ? page.waitForResponse((r) => re.test(r.url()) && r.request().resourceType() !== 'document', { timeout: timeoutMs }) : null;
      got?.catch(() => {});
      const res = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: timeoutMs });
      if (!res) throw new HttpError(url, 0);
      const status = res.status();
      const html0 = await res.text().catch(() => '');
      const challenge = isChallenge(status, await res.allHeaders(), html0);
      if (challenge) throw new BotChallenge(url, challenge);
      if (status >= 400) throw new HttpError(url, status);
      let body;
      if (re) {
        const r = await got;
        if (!r.ok()) throw new HttpError(r.url(), r.status());
        body = await r.text();
      } else {
        if (waitFor) await page.waitForSelector(waitFor, { state: 'attached', timeout: timeoutMs });
        await page.waitForLoadState('networkidle', { timeout: 15_000 }).catch(() => {});
        body = await page.content();
      }
      http.stats.bytes += body.length;
      const n = blocked.type + blocked.analytics + blocked.robots;
      if (n) log(`rendered ${url}: blocked ${blocked.type} images/fonts/styles, ${blocked.analytics} analytics, ${blocked.robots} by robots.txt`);
      return { url: page.url(), status, body };
    } finally {
      signal?.removeEventListener('abort', onAbort);
      await ctx.close().catch(() => {});
    }
  });
}
