// Special recruitment drives: posts reserved for particular categories (SC/ST/OBC/EWS/PwBD backlog
// vacancies). The card flags them, because most readers can't apply; they are never filtered out.
// From the title or the list text: medium confidence. From the PDF only: low (the card adds "?").
const RESTRICTED = [
  /\bspecial\s+(?:recruitment\s+)?drive\b/i,
  /\bbacklog\s+(?:reserved\s+)?vacanc(?:y|ies)\b/i,
  /\bonly\s+for\s+(?:the\s+)?(?:candidates\s+)?(?:belonging\s+to\s+)?(?:reserved|SC|ST|OBC|PwBD|PwD)\b/i,
  // "exclusively for candidates belonging to reserved categories". Not the bare "candidates belonging
  // to the reserved category … must attach a certificate", which every advert carries.
  /\b(?:only|exclusively|solely|meant)\s+(?:for|to)\s+(?:the\s+)?(?:candidates\s+|applicants\s+)?(?:belonging\s+to|from)\s+(?:the\s+)?reserved\s+categor(?:y|ies)\b/i,
  /\brecruitment\s+of\s+foreign\s+nationals?\b/i,
];
// Only in a title: "(SC/ST/OBC/EWS)" names the categories the advert is for. In advert text the
// same list appears in every reservation and age-relaxation clause, so it proves nothing there.
const TITLE_ONLY = [
  /\(\s*SC\s*[/,]\s*ST\s*[/,][^)]{0,40}\)/,
  /\b(?:for|of)\s+SC\s*[/,]\s*ST\b/i,   // "Special advertisement for recruitment of SC/ST/OBC/EWS/PD candidates"
];

/** The phrase marking a reserved-category drive, or null. `title: true` also accepts category lists. */
export function restrictedCue(text, { title = false } = {}) {
  if (!text) return null;
  for (const re of title ? [...RESTRICTED, ...TITLE_ONLY] : RESTRICTED) {
    const m = re.exec(text);
    if (m) return m[0].replace(/\s+/g, ' ').trim();
  }
  return null;
}

// Some drives are for foreign nationals instead ("Special Recruitment Drive for Foreign Nationals",
// IIT Bombay): still restricted, but the card should say who may apply.
const FOREIGN = /\b(?:special\s+(?:recruitment\s+)?drive|advertisement|recruitment)\s+(?:\w+\s+){0,3}?for\s+(?:the\s+)?foreign\s+nationals?\b|\bforeign\s+nationals?\s+only\b|\brecruitment\s+of\s+foreign\s+nationals?\b/i;

/** Who a restricted drive is for: 'foreign' or 'reserved'. */
export function restrictedTo(text) {
  return FOREIGN.test(text ?? '') ? 'foreign' : 'reserved';
}
