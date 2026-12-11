// Selector-driven adapter for an HTML page that lists postings as repeated blocks (list items,
// cards, one table per advert), with optional detail pages and pagination (crawler/lib/listing.mjs).
// Config (see config/sources.yaml):
//   list: {
//     item,                    one element per posting
//     title,                   selector; with titleAll: true, every match is joined ("Post A; Post B")
//     link?,                   anchor; without it the posting URL is the page URL + #slug(title)
//     ref?, body?, subject?, pi?   selectors (text)
//     pdf?,                    anchors to PDF adverts inside the item
//     dates?: { sel, label, map: {labelPrefix: deadline|posted} }   one element per date
//     range?,                  selector of a "start – end" date pair: posted and deadline
//     posted?, deadline?       selector of an element holding just that date
//     labels?: { sel, map: {labelPrefix: deadline|posted|ref} }      "Label: value" runs in one text
//             (sel '@self': the whole item's text)
//     scope?: 'next'           the item is a heading; its posting is it plus the siblings up to the next one
//     group?: { closest, title, into: title|body, join? }   the heading of the block an item sits in
//             (join: text between heading and title in the title, default " ")
//             (IIT BHU: "Rolling" / "Special Drive" above each advert button; IIT Delhi: section h3)
//   }
//   Special values: title '@self' (the item's own text), link '@self' (the item's href),
//   pdf '@next' (document links among the item's following siblings, up to the next item: IIT
//   Delhi puts the PDF button after each paragraph), '@next1' (only the first of them: NIT Nagaland), pdf '@attr:data-pdf' (a link in an attribute:
//   IIT BHU's <button data-pdf>, or IIT Roorkee's onclick="window.open('…')").
//   titlePrefix: text put before every title ("Research Scientist positions: ")
//   titleDates: { posted?: regex, deadline?: regex }   a date inside the title (group 1), and
//   fromJson: path      the response is JSON and the list's HTML is in strings at this path (json-api's valuesAt:
//               "data[].linkedPageId.content"), joined into one document (VNIT Nagpur's React site, from 2026-12)
//   titleStrip: regex   text cut from the title (IIT Roorkee: "Advertisement dated November 26, 2026:
//               Advertisement for the position(s) of Project Fellow …")
import * as cheerio from 'cheerio';
import { clean } from '../lib/text.mjs';
import { parseDate, findDates } from '../lib/dates.mjs';
import { crawlListing, byLabel, blockText, parseDetail } from '../lib/listing.mjs';
import { valuesAt } from './json-api.mjs';

export { parseDetail };

const RE_ESC = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** "Advertisement Number: X, Dated: 2026-11-06 Last Date: 01 Dec 2026" -> {ref, posted, deadline, lead}. */
export function labelled(text, map) {
  const labels = Object.keys(map);
  const any = labels.map(RE_ESC).join('|');
  const out = {};
  const first = new RegExp(`(?:${any})\\s*:`, 'i').exec(text);
  out.lead = clean((first ? text.slice(0, first.index) : text).replace(/[,;]\s*$/, ''));
  for (const label of labels) {
    const m = new RegExp(`${RE_ESC(label)}\\s*:\\s*([\\s\\S]*?)(?=(?:${any})\\s*:|$)`, 'i').exec(text);
    if (!m) continue;
    const key = map[label];
    const v = clean(m[1]).replace(/[,;]\s*$/, '').replace(/\s*\bNew\b\s*$/i, '');
    out[key] = key === 'deadline' || key === 'posted' ? parseDate(v) : v;
  }
  return out;
}

/** The HTML strings at `path` in a JSON response, as one document. A response that is not JSON is an error. */
export function htmlFromJson(body, path) {
  const data = typeof body === 'string' ? JSON.parse(body.replace(/^\uFEFF/, '')) : body;
  return valuesAt(data, path).filter((v) => typeof v === 'string').join('\n');
}

export function parseList(html, source, baseUrl) {
  if (source.fromJson && !source._uncommented) html = htmlFromJson(html, source.fromJson);
  const $ = cheerio.load(html);
  const L = source.list;
  const text = ($el, sel) => (sel ? clean($el.find(sel).first().text()) : '');
  const out = [];
  const DOC = /\.(pdf|docx?)(?:$|[?#])/i;
  $(L.item).each((_, el) => {
    // scope 'next': the item is a heading, and its posting runs over the following siblings up to the
    // next heading of the same kind (IIT Palakkad: h2, a "Ref:" line, "Deadline: …", "More Details").
    const $el = L.scope === 'next' ? $('<div></div>').append($(el).clone(), $(el).nextUntil(el.tagName).clone()) : $(el);
    const titles = L.title === '@lead' ? [] : L.title === '@self' ? [clean($el.text())].filter(Boolean) : L.titleAll
      ? [...new Set($el.find(L.title).map((_, t) => clean($(t).text())).get().filter(Boolean))]
      : [clean($el.find(L.title).first().text())].filter(Boolean);
    let title = titles.join('; ');
    const item = {};
    if (L.labels) {
      const v = labelled(L.labels.sel === '@self' ? blockText($, $el[0]).replace(/\n/g, ' ') : clean($el.find(L.labels.sel).first().text()), L.labels.map);
      for (const k of ['ref', 'posted', 'deadline']) if (v[k]) item[k] = v[k];
      if (!title && L.title === '@lead') title = v.lead;
    }
    if (!title) return;
    let group = '';
    if (L.group) group = clean($el.closest(L.group.closest).find(L.group.title).first().text());
    for (const [role, re] of Object.entries(source.titleDates ?? {})) {
      const d = parseDate(new RegExp(re, 'i').exec(title)?.[1] ?? '');
      if (d) item[role] = d;
    }
    const shown = source.titleStrip ? clean(title.replace(new RegExp(source.titleStrip, 'i'), '')) || title : title;
    item.title = `${source.titlePrefix ?? ''}${group && L.group.into !== 'body' ? `${group}${L.group.join ?? ' '}` : ''}${shown}`;
    if (L.link) {
      const href = L.link === '@self' ? $el.attr('href') : $el.find(L.link).first().attr('href');
      if (!href) return;
      try { item.url = new URL(href.trim(), baseUrl).toString(); } catch { return; }
    }
    if (L.ref) {
      const $r = $el.find(L.ref).first().clone();
      $r.find('strong,b,label').remove();
      item.ref = clean($r.text()) || item.ref || null;
    }
    if (L.body) { const b = $el.find(L.body); if (b.length) item.body = b.map((_, e) => blockText($, e)).get().join('\n'); }
    if (group && L.group.into === 'body') item.body = [group, item.body].filter(Boolean).join('\n');
    if (L.subject) item.subject = [...new Set($el.find(L.subject).map((_, t) => clean($(t).text())).get().filter(Boolean))].join('; ') || null;
    if (L.pi) item.pi = text($el, L.pi) || null;
    if (L.pdf) {
      // An attribute may hold the URL itself (data-pdf) or a script call (onclick="window.open('…')").
      const fromAttr = (v) => (v && /window\.open|location/.test(v) ? /['"]([^'"]+)['"]/.exec(v)?.[1] : v);
      const hrefs = L.pdf.startsWith('@attr:') ? [fromAttr($el.attr(L.pdf.slice(6)))]
        : L.pdf === '@next' || L.pdf === '@next1' ? (() => {
          const sib = $el.nextUntil(el.tagName);
          const docs = sib.filter('a').add(sib.find('a')).map((_, a) => $(a).attr('href')).get().filter((h) => DOC.test(h ?? ''));
          return L.pdf === '@next1' ? docs.slice(0, 1) : docs; // '@next1': only the first (NIT Nagaland's lists are never closed, so later adverts nest inside)
        })()
          : $el.find(L.pdf).map((_, a) => $(a).attr('href')).get();
      const abs = (h) => { try { return new URL(h.trim(), baseUrl).toString(); } catch { return null; } };
      item.pdfUrls = [...new Set(hrefs.filter((h) => h && !/\/$/.test(h)).map(abs).filter(Boolean))];
    }
    if (L.range) {
      // "Start/End Dates: ( 20/11/2026 - 06/12/2026 )" (IIT Dharwad): posted, then deadline.
      const ds = findDates(clean($el.find(L.range).first().text()));
      if (ds.length) { item.posted = ds[0].date; if (ds.length > 1) item.deadline = ds[ds.length - 1].date; }
    }
    // A cell or element holding just the date (IITB IRCC's SAP table: one cell per column).
    for (const k of ['posted', 'deadline']) if (L[k]) item[k] = parseDate(text($el, L[k])) ?? item[k] ?? null;
    if (L.dates) {
      $el.find(L.dates.sel).each((_, d) => {
        const $d = $(d);
        const key = byLabel(L.dates.map, $d.find(L.dates.label).first().text());
        const $v = $d.clone();
        $v.find(L.dates.label).remove();
        if (key) item[key] = parseDate(clean($v.text()));
      });
    }
    out.push(item);
  });
  // Every item inside an HTML comment (NIT Andhra Pradesh's careers page): the list's markup is there and empty by the
  // page's own choice, not broken (emptyOk sources then don't count toward "no items for N runs").
  if (!out.length && !source._uncommented && html.includes('<!--')) {
    Object.defineProperty(out, 'listFound', { value: parseList(html.replace(/<!--|-->/g, ''), { ...source, _uncommented: true }, baseUrl).length > 0 });
  }
  return out;
}

export const crawl = (source, ctx) => crawlListing(source, ctx, parseList);
