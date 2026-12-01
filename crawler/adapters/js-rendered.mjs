// Adapter for a list that exists only after the page's JavaScript runs: data compiled into the site's
// bundle (IIT Tirupati, IIT Jammu), or loaded by a call that needs the ordinary session cookie the
// site gives every visitor (IIT Kharagpur faculty, IIT Jodhpur project staff). Look for a public JSON
// endpoint first (json-api); this adapter is for when there is none.
//
// The list page is rendered in headless Chromium (crawler/lib/browser.mjs: our UA, robots.txt for
// every request, the host's rate limit, only document/script/data requests, no cookies kept). The
// rendered HTML, or the captured data response, is then parsed by an existing adapter, and detail
// pages and PDFs are fetched over plain HTTP as for any other source.
//
// Config:
//   parse:   html-list | html-table | html-page | json-api   (with that adapter's own options)
//   render:  { waitFor: css selector, capture: regex, click: selector, styles: true }
//            waitFor: wait until the list has rendered;
//            capture: return the body of the page's data request whose URL matches (parsed as JSON
//            by json-api) instead of the rendered HTML;
//            click: a read-only search button pressed once the page has loaded (never a login);
//            styles: also load stylesheets, only when the page's script needs them (IITB IRCC).
//   addenda: { capture: regex, rows?: path, ref: template, title: template }   (parse: json-api only)
//            a second data response of the same page load listing corrigenda/addenda; each one whose
//            `ref` equals a row's ref is attached to that row as a corrigendum (IIT Kharagpur faculty).
import { render } from '../lib/browser.mjs';
import { crawlListing } from '../lib/listing.mjs';

const PARSERS = {
  'html-list': () => import('./html-list.mjs'),
  'html-table': () => import('./html-table.mjs'),
  'html-page': () => import('./html-page.mjs'),
  'json-api': () => import('./json-api.mjs'),
};

// ctx.render: a stand-in for the browser (tests pass saved renders).
export async function crawl(source, ctx) {
  const load = PARSERS[source.parse];
  if (!load) throw new Error(`${source.id}: js-rendered needs parse: ${Object.keys(PARSERS).join(' | ')}`);
  const mod = await load();
  const R = source.render ?? {};
  const { http } = ctx;
  // The list page (and its pagination) is rendered; everything else goes over plain HTTP.
  const listUrls = new Set([source.url]);
  const isList = (u) => listUrls.has(u) || Boolean(source.pages && u.startsWith(source.pages.next.split('{n}')[0]));
  const browserHttp = {
    get: async (url, o = {}) => (isList(url)
      ? (ctx.render ?? render)(url, { http, waitFor: R.waitFor, capture: R.capture, captureAlso: source.addenda?.capture, click: R.click, styles: R.styles === true, signal: http.signal, log: ctx.log ?? (() => {}) })
        .then((r) => { if (r.also !== undefined) also = r.also; return r; })
      : http.get(url, o)),
    json: (url, o) => http.json(url, o),
    isAllowed: (url) => http.isAllowed(url),
    robotsBlock: (url) => http.robotsBlock(url),
    slot: (url, fn) => http.slot(url, fn),
    signal: http.signal,
    stats: http.stats,
  };
  let also = null;
  if (source.addenda && source.parse === 'json-api') {
    return crawlListing(source, { ...ctx, http: browserHttp }, (body, s, base) => attachAddenda(mod.parseRows(body, s, base), also, source, mod));
  }
  return mod.crawl(source, { ...ctx, http: browserHttp });
}

const normRef = (v) => String(v ?? '').toUpperCase().replace(/\s+/g, '');
/** Attach the addenda listed in `text` (JSON) to the rows with the same advert number. */
export function attachAddenda(rows, text, source, jsonApi) {
  if (!text) return rows;
  let data;
  try { data = JSON.parse(text); } catch { return rows; }
  const A = source.addenda;
  for (const k of String(A.rows ?? '').split('.').filter(Boolean)) data = data?.[k];
  if (!Array.isArray(data)) return rows;
  for (const a of data) {
    const ref = normRef(jsonApi.render(a, A.ref));
    const title = jsonApi.render(a, A.title).trim();
    if (!ref || !title) continue;
    for (const r of rows) {
      if (normRef(r.ref) !== ref) continue;
      (r.corrigenda ??= []).push({ title, url: source.url, pdfUrls: [], date: null });
    }
  }
  return rows;
}
