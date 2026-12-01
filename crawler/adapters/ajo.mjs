// AcademicJobsOnline / MathJobs public JSON feed (same software). The feed's own hint invites
// reuse ("Please let us know if you need any new data fields in the feed").
import { htmlToText } from '../lib/text.mjs';
import { parseDate, todayISO } from '../lib/dates.mjs';
import { postingAliases } from '../lib/aliases.mjs';

// AJO's deadline is soft unless the advert marks it "deadline enforced" (a star with that title on
// the job page and the listing pages; the JSON feed doesn't carry it). An unenforced deadline only
// starts the review: the advert stays open until its listed-until date (close_date_raw). Each job
// page is read once, at first sight, and only when it matters (a deadline before listed-until).
export const ENFORCED_PER_RUN = 150;
// AJO's crawl-delay is 5 s (about 6.5 s a page in practice). Stop reading job pages after this many seconds;
// the rest wait for the next run. The source's watchdog (timeoutMin: 12) sits above it, so the budget,
// not the watchdog, ends the read.
export const ENFORCED_BUDGET_SEC = 600;
const ENFORCED_KEY = 'ajo-enforced:v1:';

/** "deadline enforced" on a job page: true, false, or null when the page has no deadline block. */
export function parseEnforced(html) {
  const i = html.search(/Appl(?:ication)?\s+Deadline\s*:/i);
  if (i < 0) return null;
  const block = html.slice(i, i + 600);
  return /deadline enforced/i.test(block);
}

export async function crawl(source, { http, log, cache, today, fieldsOf }) {
  const limit = source.pageSize ?? 500;
  const items = [];
  let total = Infinity;
  for (let page = 1; (page - 1) * limit < total && page <= 20; page++) {
    const { data } = await http.json(`${source.url}?limit=${limit}&page=${page}`, { conditional: false });
    total = Number(data.total_count ?? 0);
    const results = data.results ?? [];
    if (!results.length) break;
    for (const r of results) {
      const url = r.url;
      const type = typeof r.type === 'string' && r.type.trim() && r.type !== 'BEGIN' ? r.type.trim() : null;
      items.push({
        source: source.id,
        sourceId: `${source.id}:${r.id}`,
        url,
        aliases: [`${source.id}:${r.id}`, ...postingAliases([url])],
        applyUrl: r.apply,
        title: r.name,
        institution: [r.univ, r.unit_name].filter(Boolean).join(', '),
        country: r.country || null,
        city: r.city || null,
        scheme: 'ajo',
        values: type ? [type] : [],
        subject: r.subject || '',
        deadline: parseDate(r.deadline_raw) ?? parseDate(r.close_date_raw),
        listedUntil: parseDate(r.close_date_raw),
        posted: parseDate(r.open_date_raw),
        body: htmlToText([r.description, r.qualifications].filter(Boolean).join('\n')),
      });
    }
  }
  log(`${items.length} of ${total} postings`);
  await readEnforced(items, source, { http, log, cache, today, fieldsOf });
  return items;
}

async function readEnforced(items, source, { http, log, cache, today, fieldsOf }) {
  if (!cache || source.enforced === false) return;
  const day = today ?? todayISO();
  const perRun = source.enforcedPerRun ?? ENFORCED_PER_RUN;
  const budgetMs = (source.enforcedBudgetSec ?? ENFORCED_BUDGET_SEC) * 1000;
  const started = Date.now();
  let fetched = 0;
  let waiting = 0;
  // Backlog order: physics postings first; within each group the soonest upcoming deadline first, then
  // deadlines already past (most recent first: those are the ones now wrongly shown as closed).
  const physics = (it) => Boolean(fieldsOf?.({ subject: it.subject }).includes('physics'));
  const when = (it) => (it.deadline >= day ? `0${it.deadline}` : `1${String(99999999 - Number((it.deadline ?? '').replace(/-/g, '')))}`);
  const queue = items.map((it) => ({ it, p: physics(it) ? 0 : 1, w: when(it) }))
    .sort((a, b) => a.p - b.p || a.w.localeCompare(b.w)).map((x) => x.it);
  for (const it of queue) {
    const soft = it.deadline && it.listedUntil && it.listedUntil > it.deadline && it.listedUntil >= day;
    if (!soft || !it.url) continue;
    const key = ENFORCED_KEY + it.url;
    const known = await cache.get(key);
    if (known) { it.enforced = known.enforced ?? undefined; continue; }
    if (fetched >= perRun || Date.now() - started > budgetMs) { waiting++; continue; }
    try {
      const res = await http.get(it.url, { conditional: false });
      const enforced = parseEnforced(res.body);
      await cache.set(key, { enforced });
      it.enforced = enforced ?? undefined;
      fetched++;
    } catch (e) {
      log(`job page failed ${it.url}: ${e.code || e.message}`);
    }
  }
  if (fetched || waiting) log(`deadline enforced?: ${fetched} job pages read${waiting ? `, ${waiting} waiting for the next run` : ''}`);
  Object.defineProperty(items, 'backlog', { value: { what: 'job pages', waiting, perRun } });
}
