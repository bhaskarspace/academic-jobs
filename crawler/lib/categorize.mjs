// Category assignment. Output is a SET: [{category, confidence}], highest confidence kept per
// category, sorted by confidence then by category order.
const ORDER = ['phd', 'postdoc', 'faculty', 'fellowship', 'other'];
const RANK = { high: 3, medium: 2, low: 1 };

export function makeCategorizer(cfg) {
  // A rule with `text:` fires on the title only when the advert text also matches (a project
  // scientist post that requires a PhD); without text it can't fire.
  const rules = (cfg.rules || []).map((r) => ({ re: new RegExp(r.pattern, 'i'), text: r.text ? new RegExp(r.text, 'i') : null, category: r.category }));
  const structured = cfg.structured || {};
  // Structured values that mean something else in context (INSPIRE VISITOR at an Indian research
  // institute is the postdoc position): either the institution or the text pattern is enough.
  const conditional = (cfg.conditional || []).map((c) => ({
    ...c,
    inst: c.institution ? new RegExp(c.institution, 'i') : null,
    text: c.text ? new RegExp(c.text, 'i') : null,
  }));

  return function categorize({ scheme, values = [], fixed = [], title = '', body = '', institution = '' }) {
    const got = new Map();
    const add = (category, confidence) => {
      const prev = got.get(category);
      if (!prev || RANK[confidence] > RANK[prev]) got.set(category, confidence);
    };
    for (const c of fixed) add(c, 'high');
    const table = structured[scheme] || {};
    for (const v of values) {
      if (v == null) continue;
      const m = table[v] ?? table[String(v).trim()];
      for (const c of [].concat(m ?? [])) add(c, 'high');
    }
    for (const c of conditional) {
      if (c.scheme !== scheme || !values.some((v) => String(v ?? '').trim() === c.value)) continue;
      if ((c.inst && c.inst.test(institution)) || (c.text && c.text.test(`${title}\n${body}`))) add(c.category, c.confidence ?? 'medium');
    }
    for (const r of rules) if (r.re.test(title) && (!r.text || r.text.test(body))) add(r.category, 'medium');
    if (!got.size && body) for (const r of rules) if (!r.text && r.re.test(body)) add(r.category, 'low');
    if (!got.size) add('other', 'low');
    // "other" is only kept when nothing more specific fired.
    if (got.size > 1) got.delete('other');
    return [...got].map(([category, confidence]) => ({ category, confidence }))
      .sort((a, b) => RANK[b.confidence] - RANK[a.confidence] || ORDER.indexOf(a.category) - ORDER.indexOf(b.category));
  };
}

export function makeFieldTagger(cfg) {
  const rules = (cfg.rules || []).map((r) => ({ re: new RegExp(r.pattern, 'i'), tags: r.tags }));
  return function fieldsOf({ arxiv = [], subject = '' }) {
    const out = new Set(arxiv.map((a) => String(a).toLowerCase()));
    for (const part of String(subject || '').split(/[;,]/)) for (const r of rules) if (r.re.test(part)) r.tags.forEach((t) => out.add(t));
    // arXiv sub-tags imply the bucket.
    for (const t of [...out]) {
      if (/^(hep|gr-qc|cond-mat|math-ph|quant-ph|nucl|astro-ph|physics)/.test(t)) out.add('physics');
      if (/^math(\.|$)/.test(t)) out.add('math');
    }
    return [...out].sort();
  };
}
