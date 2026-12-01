// Announcement noise (Phase 10). Recruitment and notice pages (NITs above all) list tenders, quotations,
// GeM/e-procurement notices, expressions of interest, interview and test schedules and result lists next to
// the adverts. None of them is a posting: crawler/lib/listing.mjs drops a row whose title is one of them,
// for every listing source (a source's own `exclude:` still adds to this).
//
// Only heading-like phrases count, so an advert that mentions them in passing stays: "Walk-in interview for
// JRF" is an advert; "Schedule of interview for JRF" is not. "NIT" alone is the institute, never a tender
// ("Notice Inviting Tender" is written out, or "NIT No.").
const KINDS = [
  ['tender', /\b(?:e-?)?tenders?\b|\bnotice\s+inviting\s+(?:e-?)?(?:tender|bid)s?\b|\bNIT\s*(?:no\b|number\b|ref\b|[:.]\s*\d)|\bbid\s+(?:document|no\b|number)|\b(?:pre-?bid|rate\s+contract|e-?auction|auction\s+notice|disposal\s+of\s+(?:old|condemned|scrap))\b|\bre-?tender\b|\bbids?\s+(?:for|due|submission|document)\b|\bempanell?ment\s+of\s+(?:\w+\s+)?(?:contractors|vendors|firms)\b|\bsupply,?\s+installation\b|\brepair\s+works?\b|\b(?:annual\s+maintenance|AMC)\s+(?:contract|service)s?\b|\bcatering\s+services?\b|\blicen[cs]e\s+to\s+operate\b/i],
  ['quotation', /\bquotations?\b|\bNIQ\b|\bnotice\s+inviting\s+quotations?\b|\blimited\s+enquiry\b/i],
  ['procurement', /\bGeM\b|\bgovernment\s+e-?marketplace\b|\be-?procurement\b|\bpurchase\s+of\b|\bprocurement\s+of\b|\bsupply\s+(?:and|&)\s+installation\b/i],
  ['eoi', /\bEOI\b|\bexpressions?\s+of\s+interest\b|\brequest\s+for\s+(?:proposal|quotation)\b|\bRFP\b/i],
  ['schedule', /\b(?:interview|test|exam(?:ination)?|skill\s+test|written\s+test|trade\s+test|presentation|seminar)\s+schedule\b|\bschedule\s+(?:of|for)\s+(?:the\s+)?(?:interview|written|test|exam|skill|trade|presentation|selection)|\b(?:call|admit)\s+(?:letter|card)s?\b|\binterview\s+(?:notice|intimation)\s+(?:for|to)\s+(?:the\s+)?(?:shortlisted|eligible)\b/i],
  // The recruitment process around an advert: applicant lists, cancellations, grievances, test/interview
  // notices, joining and document verification, portal links and query addresses.
  ['process', /\blist\s+of\s+(?:the\s+)?(?:applicants|candidates)\b|\bcancell?ation\s+of\b|\bgrievances?\b|\b(?:notice|notification|information|intimation)\s+(?:regarding|for|about)\s+(?:the\s+)?(?:written\s+test|interview|skill\s+test|trade\s+test|e-?mail|document\s+verification|joining|call\s+for\s+interview|results?)\b|\bpostpone?ment\s+of\b|\bdocument\s+verification\b|\bjoining\s+(?:report|instructions)\b|\blive\s+link\b|\be-?mail[\s-]*id\s+for\s+(?:the\s+)?quer|^\s*schedule\b|\bquestion\s+papers?\b|\bdate\s+of\s+(?:the\s+)?(?:written|skill|trade|computer\s+based)\s+test\b|\bapplications?\s+received\b|\bshort-?listing\s+of\s+(?:the\s+)?candidates\b|\binterview\s+notice\b|\beligibility\s+status\b|\bcancell?ation\s+(?:noi?ti?ce|notification)\b|\bmarks\s+(?:obtained|secured)\b|\b(?:scheme\s+and\s+)?syllabus\s+(?:of|for)\b|^\s*shortlisted\b/i],
  ['result', /^\s*(?:final\s+|revised\s+|provisional\s+)?results?\b|\bresults?\s+(?:of|for)\s+(?:the\s+)?(?:interview|written|test|exam|walk[- ]?in|selection|recruitment)|\b(?:list|names?)\s+of\s+(?:the\s+)?(?:provisionally\s+)?(?:selected|shortlisted|short-listed|eligible|ineligible|qualified|recommended|waitlisted|not\s+shortlisted)\b|\b(?:provisionally\s+)?(?:selected|shortlisted|short-listed|qualified|recommended)\s+candidates?\b|\bmerit\s+list\b|\bselection\s+list\b|\bwait(?:ing)?\s*-?\s*list\b|\banswer\s+keys?\b|\bshort-?listing\s+criteria\b|\b(?:is|has\s+been)\s+(?:appointed|selected)\b/i],
];

// An expression of interest is noise only when it names no position: boards and institutes also call for
// EOIs for postdoc and PhD positions, or for engaging a consultant.
const POSITION = /\b(?:post-?doc|post-?doctoral|ph\.?\s?d|doctoral|fellow(?:ship)?s?|research(?:er)?|faculty|professor|scientist|positions?|posts?\s+of|engagement|consultant|residency|award)\b/i;

/** The kind of announcement a title is ('tender', 'quotation', 'procurement', 'eoi', 'schedule', 'process', 'result'), or null. */
export function noiseKind(title) {
  const t = String(title ?? '');
  for (const [kind, re] of KINDS) if (re.test(t) && !(kind === 'eoi' && POSITION.test(t))) return kind;
  return null;
}
