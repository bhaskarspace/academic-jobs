// Adapter for a list that a page's own JavaScript loads from a public JSON endpoint (IIT Kharagpur
// SRIC, IIT Bhubaneswar EIMS, IIT Delhi IRD, IIT Madras IC&SR, IIT Ropar). The endpoint is fetched
// like any page: project UA, robots.txt for its path, the per-host gap, no cookies. Rows go through
// crawler/lib/listing.mjs, so filters, detail pages, PDFs, maxAgeDays and carry-forward work as
// they do for HTML lists.
//
// Config (see config/sources.yaml):
//   url:      the endpoint
//   request:  { method: POST, body: {...}, encoding: windows-1252 }   optional. A POST is only for a
//             read-only query API that takes its paging as a body; it is never a form submission.
//   rows:     dotted path to the array in the response ('' or absent: the response is the array)
//   single:   true   `rows` reaches one object, read as a one-row list (IIT Madras's active admission cycle)
//   where:    { field: regex }  keep only rows whose field matches (all must match)
//   map:      { title, url, deadline, posted, ref, pi, subject, body, pdf, rolling, key }
//             (key: a row id, when one advert number covers several posts)
//             Each value is a field path ("last_date", "jobs[].job_name") or a template with
//             {paths} ("{designation} – {project_title}"). A path through an array ("[]") gives one
//             value per element: joined with ", " in text, one URL each for `pdf`. Dates accept
//             DD-MM-YYYY, 27-Nov-2026, ISO dates, ISO timestamps and Unix milliseconds (read in `tz`,
//             default IST).
//   tz:       UTC offset for ISO timestamps (default "+05:30")
import { clean } from '../lib/text.mjs';
import { parseDate } from '../lib/dates.mjs';
import { crawlListing } from '../lib/listing.mjs';

/** Values at a dotted path; "a[].b" walks every element of a. Always an array (may be empty). */
export function valuesAt(obj, path) {
  let cur = [obj];
  for (const part of String(path).split('.')) {
    const arr = part.endsWith('[]');
    const key = arr ? part.slice(0, -2) : part;
    const next = [];
    for (const o of cur) {
      const v = key ? o?.[key] : o;
      if (v == null) continue;
      if (arr) { if (Array.isArray(v)) next.push(...v); } else next.push(v);
    }
    cur = next;
  }
  return cur.filter((v) => v != null && v !== '');
}

const TEMPLATE = /\{([^{}]+)\}/g;

/** Text for a map entry: a template with {paths}, or a bare path. */
export function render(row, spec, sep = ', ') {
  if (spec == null) return '';
  const s = String(spec);
  if (!s.includes('{')) return valuesAt(row, s).map(String).join(sep);
  return s.replace(TEMPLATE, (_, p) => valuesAt(row, p.trim()).map(String).join(sep));
}

/** One string per element for a template over an array path (PDF links); otherwise one string. */
export function renderEach(row, spec) {
  if (spec == null) return [];
  const s = String(spec);
  if (!s.includes('{')) return valuesAt(row, s).map(String);
  const arrayPath = [...s.matchAll(TEMPLATE)].map((m) => m[1].trim()).find((p) => p.includes('[]'));
  if (!arrayPath) {
    const missing = [...s.matchAll(TEMPLATE)].some((m) => !valuesAt(row, m[1].trim()).length);
    return missing ? [] : [render(row, s)];
  }
  return valuesAt(row, arrayPath).map((v) => s.replace(TEMPLATE, (_, p) => (p.trim() === arrayPath ? String(v) : render(row, `{${p}}`))));
}

/** A date from an API field: ISO timestamps are read at the source's UTC offset. */
export function apiDate(v, tz = '+05:30') {
  if (v == null || v === '') return null;
  const s = String(v).trim();
  // Unix time in milliseconds ("1795065570247": NIT Jamshedpur), read at the same offset.
  if (/^1\d{12}$/.test(s)) return apiDate(new Date(Number(s)).toISOString(), tz);
  const stamp = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})(?::\d{2}(?:\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?$/.exec(s);
  if (stamp) {
    const t = Date.parse(stamp[4] ? s : `${s}Z`);
    if (Number.isNaN(t)) return stamp[1];
    const m = /^([+-])(\d{2}):?(\d{2})$/.exec(tz) ?? ['+05:30', '+', '05', '30'];
    const off = (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3]));
    return new Date(t + off * 60_000).toISOString().slice(0, 10);
  }
  return parseDate(s);
}

export function parseRows(body, source, baseUrl) {
  const data = typeof body === 'string' ? JSON.parse(body.replace(/^﻿/, '')) : body;
  const at = source.rows ? valuesAt(data, source.rows) : [data];
  // The path must reach an array (an empty one is fine: no adverts today), or one object with `single`.
  const list = source.single
    ? (at.length === 1 && at[0] && typeof at[0] === 'object' && !Array.isArray(at[0]) ? at : null)
    : at.length && at.every(Array.isArray) ? at.flat() : null;
  if (!Array.isArray(list)) throw new Error(`${source.id}: no ${source.single ? 'object' : 'array'} at rows "${source.rows ?? ''}"`);
  const where = Object.entries(source.where ?? {}).map(([f, re]) => [f, new RegExp(re, 'i')]);
  const M = source.map ?? {};
  const out = [];
  for (const r of list) {
    if (!where.every(([f, re]) => valuesAt(r, f).some((v) => re.test(String(v))))) continue;
    const title = clean(render(r, M.title));
    if (!title) continue;
    const abs = (u) => { try { return new URL(u, baseUrl).toString(); } catch { return null; } };
    const row = { title };
    const url = M.url ? renderEach(r, M.url)[0] : null;
    if (url) row.url = abs(url);
    const deadline = M.deadline && apiDate(valuesAt(r, M.deadline)[0], source.tz);
    if (deadline) row.deadline = deadline;
    const posted = M.posted && apiDate(valuesAt(r, M.posted)[0], source.tz);
    if (posted) row.posted = posted;
    for (const k of ['ref', 'pi', 'subject', 'key']) { const v = clean(render(r, M[k])); if (v) row[k] = v; }
    const body = clean(render(r, M.body, '\n').replace(/<[^>]+>/g, ' '));
    if (body) row.body = body;
    const pdfs = renderEach(r, M.pdf).map(abs).filter(Boolean);
    if (pdfs.length) row.pdfUrls = [...new Set(pdfs)];
    // `rolling: closing_date` -> rolling when that field is empty (an advert with no closing date).
    if (M.rolling && !valuesAt(r, M.rolling).length) row.rolling = true;
    out.push(row);
  }
  // The endpoint answered with its list (possibly empty): an empty list is the source's own state.
  Object.defineProperty(out, 'listFound', { value: true });
  return out;
}

export const crawl = (source, ctx) => crawlListing(source, ctx, parseRows);
