// Announcement noise (Phase 10). Recruitment and notice pages (NITs above all) list tenders, quotations,
// GeM/e-procurement notices, expressions of interest, interview and test schedules and result lists next to
// the adverts. None of them is a posting: crawler/lib/listing.mjs drops a row whose title is one of them,
// for every listing source (a source's own `exclude:` still adds to this).
//
// Only heading-like phrases count, so an advert that mentions them in passing stays: "Walk-in interview for
// JRF" is an advert; "Schedule of interview for JRF" is not. "NIT" alone is the institute, never a tender
// ("Notice Inviting Tender" is written out, or "NIT No.").
const KINDS = [
  ['tender', /\b(?:e-?)?tenders?\b|\bnotice\s+inviting\s+(?:e-?)?(?:tender|bid)s?\b|\bNIT\s*(?:no\b|number\b|ref\b|[:.]\s*\d)|\bbid\s+(?:document|no\b|number)|\b(?:pre-?bid|rate\s+contract|e-?auction|auction\s+notice|disposal\s+of\s+(?:old|condemned|scrap))\b/i],
  ['quotation', /\bquotations?\b|\bNIQ\b|\bnotice\s+inviting\s+quotations?\b|\blimited\s+enquiry\b/i],
  ['procurement', /\bGeM\b|\bgovernment\s+e-?marketplace\b|\be-?procurement\b|\bpurchase\s+of\b|\bprocurement\s+of\b|\bsupply\s+(?:and|&)\s+installation\b/i],
  ['eoi', /\bEOI\b|\bexpressions?\s+of\s+interest\b|\brequest\s+for\s+(?:proposal|quotation)\b|\bRFP\b/i],
  ['schedule', /\b(?:interview|test|exam(?:ination)?|skill\s+test|written\s+test|trade\s+test|presentation|seminar)\s+schedule\b|\bschedule\s+(?:of|for)\s+(?:the\s+)?(?:interview|written|test|exam|skill|trade|presentation|selection)|\b(?:call|admit)\s+(?:letter|card)s?\b|\binterview\s+(?:notice|intimation)\s+(?:for|to)\s+(?:the\s+)?(?:shortlisted|eligible)\b/i],
  ['result', /^\s*(?:final\s+|revised\s+|provisional\s+)?results?\b|\bresults?\s+(?:of|for)\s+(?:the\s+)?(?:interview|written|test|exam|walk[- ]?in|selection|recruitment)|\b(?:list|names?)\s+of\s+(?:the\s+)?(?:provisionally\s+)?(?:selected|shortlisted|short-listed|eligible|ineligible|qualified|recommended|waitlisted|not\s+shortlisted)\b|\b(?:provisionally\s+)?(?:selected|shortlisted|short-listed|qualified|recommended)\s+candidates?\b|\bmerit\s+list\b|\bwait(?:ing)?\s*-?\s*list\b|\banswer\s+key\b|\bshort-?listing\s+criteria\b/i],
];

// An expression of interest is noise only when it names no position: boards and institutes also call for
// EOIs for postdoc and PhD positions, or for engaging a consultant.
const POSITION = /\b(?:post-?doc|post-?doctoral|ph\.?\s?d|doctoral|fellow(?:ship)?s?|research(?:er)?|faculty|professor|scientist|positions?|posts?\s+of|engagement|consultant|residency|award)\b/i;

/** The kind of announcement a title is ('tender', 'quotation', 'procurement', 'eoi', 'schedule', 'result'), or null. */
export function noiseKind(title) {
  const t = String(title ?? '');
  for (const [kind, re] of KINDS) if (re.test(t) && !(kind === 'eoi' && POSITION.test(t))) return kind;
  return null;
}
