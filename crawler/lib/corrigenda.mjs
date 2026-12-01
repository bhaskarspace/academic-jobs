// Corrigenda and addenda (Phase 10). A notice that extends or changes an advert ("Corrigendum to Advt.
// No. 05/2026", "Extension of last date for the post of JRF") updates its original advert instead of
// becoming a posting of its own.
//
// foldCorrigenda(rows) runs on one source's list rows (crawler/lib/listing.mjs), before the row filters:
//   - a notice row is matched to its original by advert number (the row's ref, or one written in either
//     title), else by title: most of the notice's words, once its corrigendum words are gone, are in
//     exactly one original's title;
//   - the original gets `corrigenda: [{ title, url, pdfUrls, date }]` (date: a date the notice's title
//     gives, the newest one), and the notice row is dropped;
//   - a notice with no original on the page is not a posting either (counted: `unmatched`) when it is only a
//     notice ("Corrigendum to Advt. 5/2026"): foldAcross (Phase 11) then tries the institution's other sources,
//     and what still matches nothing is kept in state and listed on the status page. A row that is an advert with
//     an extension note ("Advertisement for JRF – last date extended to …") stays a posting, its title's
//     "extended to" date read by listing.mjs.
// The new date itself is applied in crawler/lib/normalize.mjs (applyCorrigenda): the notice title's date,
// else an "extended to <date>" in the notice's PDF (read by crawler/lib/pdf.mjs, even when the original
// deadline has passed).
import { findDates } from './dates.mjs';

export const NOTICE = /\b(?:corrigend(?:um|a)|addend(?:um|a)|errat(?:um|a)|extension\s+(?:of|in)\s+(?:the\s+)?(?:last|closing|due|submission)\s+date|(?:last|closing|due)\s+date\s+(?:for\s+[^.]{0,80}?\s+)?(?:is\s+|has\s+been\s+|stands\s+)?extended|date\s+(?:of\s+\w+\s+)?extension|extended\s+(?:last|closing)\s+date|extension\s+notice|extension\s+of\s+(?:the\s+)?(?:advertisement|advt\.?|notification)|revised\s+(?:last|closing)\s+date)\b/i;
// "Advt. No. 05/2026", "Advertisement No.: IITJMU/RC/RP-100393/A-64", "Rolling Advt. No. L-10/25-26"
const ADVT = /\b(?:advt|advertisement|adv|notification|ref(?:erence)?)\.?\s*(?:no|number|code)\.?\s*[:.\-–]?\s*([A-Z0-9][A-Z0-9/().&\- ]{0,40}?\d[A-Z0-9/()\-]*)/i;
// A bare advert code with slashes and digits ("NITC/REC/05/2026", "IRCC/EXT455/2026")
const CODE = /\b([A-Z][A-Z0-9&.\-]*\/[A-Z0-9/&().\-]*\d[A-Z0-9/&().\-]*)/;
const STOP = new Set(['the', 'for', 'and', 'of', 'to', 'in', 'on', 'at', 'with', 'under', 'post', 'posts', 'position', 'positions', 'advertisement', 'advt', 'notice', 'regarding', 'reg', 'date', 'dated', 'last', 'closing', 'extension', 'extended', 'corrigendum', 'addendum', 'erratum', 'from', 'till', 'upto', 'up', 'new', 'no', 'its', 'this', 'that', 'is', 'has', 'been', 'are', 'online', 'application', 'applications', 'submission', 'recruitment']);

const norm = (s) => String(s ?? '').toUpperCase().replace(/\s+/g, '').replace(/[.,;:)\]]+$/, '');
export function advertNo(...texts) {
  for (const t of texts) {
    if (!t) continue;
    const m = ADVT.exec(t) ?? CODE.exec(t);
    if (m) return norm(m[1]);
  }
  return null;
}
const noCode = (t) => String(t ?? '').replace(new RegExp(ADVT.source, 'gi'), ' ').replace(new RegExp(CODE.source, 'g'), ' ');
const words = (s) => new Set(String(s ?? '').toLowerCase().replace(NOTICE, ' ').split(/[^a-z0-9]+/).filter((w) => w.length > 2 && !STOP.has(w) && !/^\d+$/.test(w)));

/** The newest date a notice title names ("… extended up to 15.12.2026"), if any. */
export function noticeDate(title) {
  const ds = findDates(String(title ?? '')).map((d) => d.date).sort();
  return ds.at(-1) ?? null;
}

// A notice says so up front ("Corrigendum to Advt. …", "Extension of last date …"), or names what it
// amends ("… – Corrigendum regarding the last date"). An advert row that merely carries a trailing
// "Corrigendum" link label (IIT Goa) is the advert itself.
const LEAD = /^\s*(?:(?:new|notice|important|updated?)\s*[:\-–]?\s*)?(?:\d{1,2}[./-]\d{1,2}[./-]\d{2,4}\s*[:\-–]?\s*)?$/i;
const leads = (t) => { const m = NOTICE.exec(t); return Boolean(m && LEAD.test(t.slice(0, m.index))); };
export function isNotice(row) {
  const t = String(row.title ?? '');
  const m = NOTICE.exec(t);
  if (!m) return false;
  if (leads(t)) return true;
  return /^\s*(?:no\.?\s*\d+\s*)?(?:to|for|of|in\s+respect\s+of|regarding|reg\.?|w\.?r\.?t\.?|on|in|:|-|–)\s+\S/i.test(t.slice(m.index + m[0].length));
}

/**
 * The one original a notice amends, or null: by advert number (the notice's own, against each original's ref or
 * a number in its title/body), else by title: most of the notice's own words are in one original's title, and in no
 * other's as much.
 * @param {{title, ref?}} n
 * @param {Array<{title, ref?, body?}>} originals
 * @param {Map} [keyOf] original -> its advert number (computed when not given)
 */
export function matchNotice(n, originals, keyOf = null) {
  const key = (o) => (keyOf?.has(o) ? keyOf.get(o) : norm(o.ref) || advertNo(o.title, o.body));
  const code = advertNo(n.title) ?? (n.ref ? norm(n.ref) : null);
  const byCode = code ? originals.filter((o) => { const k = key(o); return k && k === code; }) : [];
  if (byCode.length === 1) return byCode[0];
  // Title words leave advert numbers out: "Corrigendum to Advt. No. SINP/Estt./R-99/2026" names no words of its own,
  // and must not match R-05 through the pieces of its number.
  const nw = words(noCode(n.title));
  if (nw.size < 2) return null;
  const scored = originals.map((o) => { const ow = words(noCode(o.title)); let hit = 0; for (const w of nw) if (ow.has(w)) hit++; return { o, s: hit / nw.size }; })
    .filter((x) => x.s >= 0.6).sort((a, b) => b.s - a.s);
  return scored.length && (scored.length === 1 || scored[0].s > scored[1].s) ? scored[0].o : null;
}

const asCorrigendum = (n) => ({ title: n.title, url: n.url ?? n.pdfUrls?.[0] ?? null, pdfUrls: n.pdfUrls ?? [], date: n.date ?? noticeDate(n.title) });
const attach = (o, c) => {
  o.corrigenda ??= [];
  if (!o.corrigenda.some((x) => x.title === c.title && x.url === c.url)) o.corrigenda.push(c);
};

/**
 * Fold notice rows into their originals. Returns { rows, folded, unmatched, unmatchedRows }: the notices that are
 * only notices and found no advert on the page (`unmatchedRows`, as corrigenda) are tried against the institution's
 * other sources by foldAcross.
 * @param {Array<{title, ref?, url?, pdfUrls?, body?}>} rows
 */
export function foldCorrigenda(rows) {
  const notices = rows.filter(isNotice);
  if (!notices.length) return { rows, folded: 0, unmatched: 0, unmatchedRows: [] };
  const originals = rows.filter((r) => !isNotice(r));
  const kept = [...originals];
  const keyOf = new Map(originals.map((o) => [o, norm(o.ref) || advertNo(o.title, o.body)]));
  let folded = 0;
  const unmatchedRows = [];
  for (const n of notices) {
    const o = matchNotice(n, originals, keyOf);
    if (!o) {
      if (leads(n.title)) unmatchedRows.push({ ...asCorrigendum(n), ref: n.ref ?? null });
      else kept.push(n); // an advert row with an amendment note, and nothing else to attach it to
      continue;
    }
    attach(o, asCorrigendum(n));
    folded++;
  }
  return { rows: rows.filter((r) => kept.includes(r)), folded, unmatched: unmatchedRows.length, unmatchedRows };
}

/**
 * Phase 11: notices with no advert on their own page, matched across all of the institution's sources (Advt. No.
 * first, then title). Matched ones attach to their advert (`corrigenda`, with `via`: the notice's source); the rest
 * are returned, to be kept in state and listed on the status page (never postings).
 * @param {Record<string, Array>} pendingBySource  sourceId -> unmatched notices ({title, url, pdfUrls, date, ref?})
 * @param {Record<string, Array>} itemsBySource    sourceId -> raw items
 * @param {(sourceId:string)=>string|null} institutionOf
 * @returns {{ remaining: Record<string, Array>, matched: number, matches: Array<{from, to, title}> }}
 */
export function foldAcross(pendingBySource, itemsBySource, institutionOf) {
  const byInst = new Map();
  for (const [id, items] of Object.entries(itemsBySource)) {
    const inst = institutionOf(id);
    if (!inst) continue;
    if (!byInst.has(inst)) byInst.set(inst, []);
    byInst.get(inst).push(...(items ?? []).map((it) => ({ it, id })));
  }
  const remaining = {};
  const matches = [];
  for (const [id, notices] of Object.entries(pendingBySource)) {
    const pool = byInst.get(institutionOf(id)) ?? [];
    const originals = pool.map((x) => x.it).filter((it) => !isNotice(it));
    for (const n of notices ?? []) {
      const o = matchNotice(n, originals);
      if (!o) { (remaining[id] ??= []).push(n); continue; }
      attach(o, { ...asCorrigendum(n), via: id });
      matches.push({ from: id, to: pool.find((x) => x.it === o).id, title: n.title });
    }
  }
  return { remaining, matched: matches.length, matches };
}

// "extended up to 15.12.2026", "extended till 05:00 PM, 15.04.2026", "is extended to 20th December 2026",
// "revised last date: 15/12/2026"
const EXTENDED = /\b(?:extended|revised\s+(?:last|closing)\s+date|new\s+(?:last|closing)\s+date|now\s+(?:be\s+)?(?:the\s+)?last\s+date)\b/gi;

/** The newest "extended to <date>" in a notice's text (its PDF). */
export function extensionDate(text) {
  if (!text) return null;
  const dates = findDates(text);
  const found = [];
  let m;
  EXTENDED.lastIndex = 0;
  while ((m = EXTENDED.exec(text))) {
    const end = m.index + m[0].length;
    const d = dates.find((x) => x.index >= end - 1 && x.index - end < 100);
    if (d) found.push(d.date);
  }
  return found.sort().at(-1) ?? null;
}
