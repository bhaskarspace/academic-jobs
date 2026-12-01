// Raw adapter item -> Posting (see PLAN.md "Normalisation"), and merging of items that resolved
// to the same stable ID.
import { snippet, clean, englishText, englishTitle, stripEmails } from './text.mjs';
import { extractDeadlineInfo, rollingCue, reviewStart, closedCue } from './dates.mjs';
import { extensionDate } from './corrigenda.mjs';
import { restrictedCue, restrictedTo } from './eligibility.mjs';
import { advertFacts, postDescription } from './advert.mjs';
import { dropGarbled } from './garble.mjs';

const PRIORITY = { inspire: 3, ajo: 2, mathjobs: 2 };
const prio = (src) => PRIORITY[src] ?? 1;
const RANK = { high: 3, medium: 2, low: 1 };

// Where the deadline came from, strongest first: the list/table or a board's own field (high),
// the page text (medium), the PDF advert (medium; low for "within N days of publication").
// A standing call ("applications are accepted throughout the year", "on a rolling basis") has no
// deadline: the source says so (`rolling:`), or the text does. An explicit "last date / deadline"
// in the same text still wins over the text's rolling phrase (a rolling programme with a dated
// round), but a walk-in or "within N days" date doesn't.
function deadlineOf(raw, title, body, pdfText, ocrText = '') {
  if (raw.deadline && raw.scheme) {
    // AJO / MathJobs: a deadline without the "deadline enforced" star only starts the review; the
    // advert stays listed (and open) until its listed-until date. The advert text can say the same
    // ("review begins on <that date> … until filled") before the job page has been read.
    const listed = raw.listedUntil && raw.listedUntil > raw.deadline ? raw.listedUntil : null;
    if (raw.enforced === false && listed) return { rolling: true, from: 'source', cue: 'deadline not enforced', confidence: 'high', reviewFrom: raw.deadline, until: listed };
    const rs = raw.enforced !== true ? reviewStart(body) : null;
    if (rs && rs.date === raw.deadline) return { rolling: true, from: 'page', cue: rs.cue, confidence: 'medium', reviewFrom: rs.date, until: listed };
  }
  if (raw.deadline) return { date: raw.deadline, kind: 'deadline', confidence: 'high', from: raw.scheme ? 'source' : 'list' };
  // A standing call ("apply any time") has no deadline, whatever dates its page mentions.
  if (raw.rolling) return { rolling: true, from: 'list' };
  // Boards (INSPIRE, AJO, MathJobs) give their own deadline field; their text dates are not used,
  // but a board advert with no deadline that says "on a rolling basis" is a rolling call.
  if (raw.scheme) {
    const rs = reviewStart(body);
    if (rs) return { rolling: true, from: 'page', cue: rs.cue, confidence: 'medium', reviewFrom: rs.date };
    const cue = rollingCue(body);
    return cue ? { rolling: true, from: 'page', cue, confidence: 'medium' } : null;
  }
  // OCR text of a scanned PDF last (crawler/lib/ocr.mjs): a misread digit is a wrong date, so whatever it gives is low.
  for (const [from, text] of [['page', `${title}\n${body}`], ['pdf', pdfText], ['ocr', ocrText]]) {
    if (!text) continue;
    if (from === 'ocr') {
      const d0 = extractDeadlineInfo(text, { posted: raw.posted ?? null, latest: Boolean(raw.admissions) });
      // A scan also carries old dates (a reference to a 2019 order): an OCR date before the posting date, or more
      // than a year old with no posting date, is not this advert's deadline.
      const floor = raw.posted ?? `${new Date().getUTCFullYear() - 1}-01-01`;
      const d = d0 && d0.date >= floor ? d0 : null;
      const cue = rollingCue(text);
      if (d?.kind === 'deadline' || (d && !cue)) return { date: d.date, kind: d.kind, confidence: 'low', from, cue: d.cue };
      if (cue) return { rolling: true, from, cue, confidence: 'low' };
      continue;
    }
    const d = extractDeadlineInfo(text, { posted: raw.posted ?? null, latest: Boolean(raw.admissions) });
    // A stated last date wins over a rolling phrase, except when that date only starts the review
    // of a call that runs until filled ("review will begin on …", "priority deadline").
    const rs = reviewStart(text);
    if (rs && (d?.kind !== 'deadline' || d.date === rs.date)) return { rolling: true, from, cue: rs.cue, confidence: 'medium', reviewFrom: rs.date };
    if (d?.kind === 'deadline') return { date: d.date, kind: d.kind, confidence: d.confidence, from, cue: d.cue };
    const cue = rollingCue(text);
    if (cue) return { rolling: true, from, cue, confidence: 'medium' };
    if (d) return { date: d.date, kind: d.kind, confidence: d.confidence, from, cue: d.cue };
  }
  return null;
}

/**
 * A corrigendum that extends the advert (crawler/lib/corrigenda.mjs): its title's date (list data, high),
 * else an "extended to <date>" in its PDF (medium: the card marks it "?"), when later than the deadline.
 * A rolling call stays rolling.
 */
function applyCorrigenda(raw, dl) {
  if (!raw.corrigenda?.length || dl?.rolling) return dl;
  const fromTitle = raw.corrigenda.map((c) => c.date).filter(Boolean).sort().at(-1) ?? null;
  const fromPdf = extensionDate(raw.corrigendumText);
  const [date, confidence] = fromTitle && (!fromPdf || fromTitle >= fromPdf) ? [fromTitle, 'high'] : fromPdf ? [fromPdf, 'medium'] : [null];
  if (!date || (dl?.date && dl.date >= date)) return dl;
  return { date, kind: 'deadline', confidence, from: 'corrigendum', cue: 'extended by corrigendum', was: dl?.date ?? null };
}

// An admissions call that covers physics covers all of it: tag the subfields, so the call shows in
// the general-calls section of any physics topic search.
// The same holds for an institute-wide rolling faculty advert that lists Physics among its departments
// (most IITs keep one): a general call, not a topic.
const PHYSICS_SUBFIELDS = ['hep-th', 'hep-ph', 'cond-mat', 'gr-qc', 'astro-ph', 'quant-ph', 'math-ph', 'nucl'];
function fieldsWithAdmissions(raw, fields, general = false) {
  const out = new Set(fields);
  if ((raw.admissions || raw.generalCall || general) && out.has('physics')) for (const f of PHYSICS_SUBFIELDS) out.add(f);
  return [...out].sort();
}

export function normalize(raw, { categorize, fieldsOf, sourceName, gone = null, goneSoft = false }) {
  const board = Boolean(raw.scheme);
  // Institute pages and their PDFs may be typed in legacy Hindi fonts: drop the gibberish lines.
  const body = board ? clean(raw.body ?? '') : dropGarbled(clean(raw.body ?? '')).text;
  const pdfText = board ? '' : String(raw.pdfText ?? '');
  const titleRaw = raw.titleOriginal ?? raw.title ?? '';
  const pdfDesc = pdfText ? postDescription(pdfText) : '';
  // OCR text of scanned PDFs: indexed (low weight) and a low-confidence fallback; never shipped.
  const ocrText = board ? '' : String(raw.ocrText ?? '');
  const dl = applyCorrigenda(raw, deadlineOf(raw, titleRaw, body, pdfText, ocrText));
  let categories = categorize({ scheme: raw.scheme, values: raw.values, fixed: raw.fixedCategories, title: raw.title ?? '', body: pdfText ? `${body}\n${pdfDesc}` : body,
    institution: [raw.institution, raw.institutionAlt].filter(Boolean).join('; ') });
  // A scanned advert's list title is often bare ("Advertisement No. 12/2026"): when nothing more specific than
  // "other" fired, the categories of the scan's opening (where the post is named) are added, each at low confidence.
  // A whole page mentions PhD, postdoc and faculty alike, so more than two at once is no answer.
  if (ocrText && categories.every((c) => c.category === 'other')) {
    const fromOcr = categorize({ title: '', body: ocrText.slice(0, 800), institution: '' }).filter((c) => c.category !== 'other');
    if (fromOcr.length && fromOcr.length <= 2) categories = fromOcr.map((c) => ({ category: c.category, confidence: 'low' }));
  }
  // An institute-wide rolling faculty advert names its departments further down than the usual
  // window ("in the departments of Aerospace Engineering, …, Physics, …"): read all of it.
  const generalFaculty = !board && Boolean(dl?.rolling) && categories.some((c) => c.category === 'faculty');
  // Institute names and blurbs ("Science Education and Research", "Ministry of Education") are not
  // the post's field.
  const subjectText = raw.subject ?? (board ? '' : (generalFaculty
    ? `${raw.title ?? ''}\n${body.slice(0, 8000)}\n${pdfDesc.slice(0, 8000)}`
    : `${raw.title ?? ''}\n${body.slice(0, 600)}\n${pdfDesc.slice(0, 1500)}`)
    .replace(/science\s+education(?:\s+and\s+research)?|ministry\s+of\s+education|education\s+(?:and|&)\s+research/gi, ' '));
  // An advert that says it no longer takes applications is closed, rolling or not. Institute pages
  // only (a board removes a closed advert from its feed).
  const closed = board ? null
    : (closedCue(`${titleRaw}\n${body}`) && { cue: closedCue(`${titleRaw}\n${body}`), from: 'page' })
      ?? (closedCue(pdfText) && { cue: closedCue(pdfText), from: 'pdf' }) ?? null;
  // Reserved-category drives: flagged on the card, never filtered out.
  const restrictedTitle = restrictedCue(titleRaw, { title: true });
  const restrictedBody = !restrictedTitle && !board ? restrictedCue(body) : null;
  const restrictedPdf = !restrictedTitle && !restrictedBody && !board ? restrictedCue(pdfText) : null;
  const restricted = restrictedTitle || restrictedBody
    ? { cue: restrictedTitle || restrictedBody, confidence: 'medium', to: restrictedTo(`${titleRaw}\n${body}`) }
    : restrictedPdf ? { cue: restrictedPdf, confidence: 'low', to: restrictedTo(pdfText) } : null;
  // Snippet: the post description, not the letterhead. A one-line page summary ("Temporary and
  // contractual ... in Physics department") is followed by the PDF's description.
  const pageEn = englishText(body);
  const pageDesc = board ? pageEn : postDescription(body) || pageEn;
  const snippetText = !board && pdfDesc && pageEn.length < 200 ? [pageEn, pdfDesc].filter(Boolean).join(' — ') : pageDesc;
  const facts = board ? {} : advertFacts(`${body}\n${pdfText}`, { listRef: raw.ref ?? null, listPi: raw.pi ?? null });
  return {
    sources: [{ source: raw.source, name: sourceName, url: raw.url, sourceId: raw.sourceId, ...(gone ? { gone } : {}) }],
    gone: gone ?? null,
    goneSoft: Boolean(gone && goneSoft),
    url: raw.url,
    applyUrl: raw.applyUrl ?? null,
    // Cleaned here, not in the adapter, so clean-up fixes apply to cached items without a recrawl.
    title: stripEmails(englishTitle(raw.titleOriginal ?? raw.title ?? '')),
    institution: clean(raw.institution ?? '').replace(/\s+/g, ' '),
    institutionAlt: raw.institutionAlt ?? null,
    country: raw.country ?? null,
    region: raw.region ?? null,
    city: raw.city ?? null,
    subject: raw.subject ?? null,
    ref: raw.ref ?? null,
    categories,
    // Union with the source's fixed fields (an IISER PhD admissions page covers its departments).
    fields: fieldsWithAdmissions(raw, [...new Set([...fieldsOf({ arxiv: raw.arxiv, subject: subjectText }), ...(raw.fixedFields ?? [])])],
      generalFaculty),
    posted: raw.posted ?? null,
    // Institute pages often give the date only in prose or in the PDF ("Walk-in interviews on ...").
    deadline: dl?.date ?? null,
    deadlineInfo: dl?.date ? { kind: dl.kind, confidence: dl.confidence, from: dl.from, ...(dl.was ? { was: dl.was } : {}) } : null,
    // Corrigenda/addenda folded into this advert (title and link only), newest last.
    corrigenda: raw.corrigenda?.length ? raw.corrigenda.map((c) => ({ title: clean(c.title), url: c.url })) : undefined,
    rolling: Boolean(dl?.rolling),
    rollingInfo: dl?.rolling && dl.from !== 'list' ? { from: dl.from, cue: dl.cue, confidence: dl.confidence } : null,
    // A rolling call's review-start date ("review of applications will begin on …"): shown, never a deadline.
    reviewFrom: dl?.reviewFrom ?? null,
    // A soft board deadline's listed-until date: the rolling call is hidden after it.
    until: dl?.until ?? null,
    closed,
    restricted,
    pdfUrls: raw.pdfUrls ?? [],
    pdfInfo: raw.pdfInfo ?? [],
    facts,
    snippet: snippet(snippetText),
    body,
    pdfText,
    ocrText: ocrText || undefined,
    _prio: prio(raw.source),
  };
}

const titleKey = (t) => String(t ?? '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/**
 * Merge the items of one posting. Fields come from the highest-priority source, except the title:
 * if exactly one of the distinct titles names a subject (`namesSubject`, search/subject.mjs), that
 * one is used. The other titles are kept as `altTitles` (shown and searchable).
 */
export function mergePostings(list, { namesSubject = null } = {}) {
  // Live copies first: a posting is "removed from source" only when every source removed it.
  list.sort((a, b) => Boolean(a.gone) - Boolean(b.gone) || b._prio - a._prio);
  const [p, ...rest] = list;
  const out = { ...p, sources: [...p.sources] };
  const cats = new Map(p.categories.map((c) => [c.category, c.confidence]));
  const fields = new Set(p.fields);
  const bodies = [p.body];
  for (const q of rest) {
    for (const s of q.sources) if (!out.sources.some((x) => x.sourceId === s.sourceId)) out.sources.push(s);
    for (const c of q.categories) {
      const prev = cats.get(c.category);
      if (!prev || RANK[c.confidence] > RANK[prev]) cats.set(c.category, c.confidence);
    }
    q.fields.forEach((f) => fields.add(f));
    if (out.deadline == null && q.deadline) { out.deadline = q.deadline; out.deadlineInfo = q.deadlineInfo; }
    for (const k of ['posted', 'country', 'institution', 'institutionAlt', 'applyUrl', 'subject']) out[k] ??= q[k];
    for (const [k, f] of Object.entries(q.facts ?? {})) if (!out.facts?.[k] || RANK[f.confidence] > RANK[out.facts[k].confidence]) out.facts = { ...out.facts, [k]: f };
    if (q.pdfText && !(out.pdfText ?? '').includes(q.pdfText)) out.pdfText = [out.pdfText, q.pdfText].filter(Boolean).join('\n\n');
    for (const c of q.corrigenda ?? []) if (!(out.corrigenda ?? []).some((x) => x.title === c.title && x.url === c.url)) out.corrigenda = [...(out.corrigenda ?? []), c];
    if (q.ocrText && !(out.ocrText ?? '').includes(q.ocrText)) out.ocrText = [out.ocrText, q.ocrText].filter(Boolean).join('\n\n');
    out.pdfInfo = [...(out.pdfInfo ?? []), ...(q.pdfInfo ?? []).filter((i) => !(out.pdfInfo ?? []).some((x) => x.url === i.url))];
    if (q.body && !bodies.includes(q.body)) bodies.push(q.body);
    out.pdfUrls = [...new Set([...out.pdfUrls, ...q.pdfUrls])];
  }
  if (cats.size > 1) cats.delete('other');
  out.categories = [...cats].map(([category, confidence]) => ({ category, confidence }))
    .sort((a, b) => RANK[b.confidence] - RANK[a.confidence]);
  out.fields = [...fields].sort();
  out.body = bodies.join('\n\n');
  const titles = [];
  for (const q of list) if (q.title && !titles.some((t) => titleKey(t) === titleKey(q.title))) titles.push(q.title);
  if (namesSubject && titles.length > 1) {
    const withSubject = titles.filter((t) => namesSubject(t));
    if (withSubject.length === 1) out.title = withSubject[0];
  }
  out.altTitles = titles.filter((t) => titleKey(t) !== titleKey(out.title));
  out.gone = list.every((q) => q.gone) ? list.map((q) => q.gone).sort().at(-1) : null;
  // "No longer on the list page" (stays visible until its deadline) only if every source that
  // dropped it is a list page; a job board dropping it means it closed.
  out.goneSoft = Boolean(out.gone) && list.every((q) => q.goneSoft);
  delete out._prio;
  return out;
}
